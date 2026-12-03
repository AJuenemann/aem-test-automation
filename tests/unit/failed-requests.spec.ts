import { test, expect } from '@playwright/test';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { buildReportView } from '../../cockpit/report.js';
import { analyzeRun, loadRules } from '../../cockpit/analysis/run.js';
import { buildPrompt } from '../../cockpit/analysis/prompt.js';
import { addFailure, blockingFailures, withoutSuperseded, isImageRequest, pathOf, trackFailedImages, type FailedRequest } from '../../fixtures/failed-requests.js';
import { KNOWN_IMAGE_FAILURES } from '../../fixtures/known-image-failures.js';

/** Minimale Page: nur die Ereignisse `response` und `requestfailed`. */
const fakePage = () => {
  const page = new EventEmitter();
  const request = (url: string, resourceType: string) => ({ url: () => url, resourceType: () => resourceType });
  return {
    page: page as unknown as Page,
    response: (url: string, resourceType: string, status: number) => page.emit('response', { status: () => status, request: () => request(url, resourceType) }),
    failed: (url: string, resourceType: string) => page.emit('requestfailed', request(url, resourceType)),
  };
};

test.describe('Fehlerhafte Bildabrufe (Fixture und Analyse)', { tag: '@unit' }, () => {
  test('Pfad ohne Host und Abfrage; Bildabruf am Ressourcentyp oder am Pfad erkannt', () => {
    expect(pathOf('https://admin:pw@host.example/content/dam/a.img.640.medium.jpg?token=geheim#x')).toBe('/content/dam/a.img.640.medium.jpg');
    expect(pathOf('kein url')).toBe('');
    expect(isImageRequest('image', 'https://h/x')).toBe(true);
    expect(isImageRequest('fetch', 'https://h/content/dam/a.img.320.low.jpg')).toBe(true);
    expect(isImageRequest('fetch', 'https://h/a/b.png?x=1')).toBe(true);
    expect(isImageRequest('script', 'https://h/a.js')).toBe(false);
    expect(isImageRequest('document', 'https://h/seite.html')).toBe(false);
  });

  test('Sammler: nur Bilder mit Status ab 400 oder gescheitert, ohne Doppelte, höchstens 30', () => {
    const { page, response, failed } = fakePage();
    const t = trackFailedImages(page);
    response('https://h/a.img.640.jpg?x=1', 'image', 400);
    response('https://h/a.img.640.jpg?x=2', 'image', 400); // gleicher Pfad und Status: einmal
    response('https://h/a.img.640.jpg', 'image', 404); // anderer Status: eigener Eintrag
    response('https://h/ok.png', 'image', 200);
    response('https://h/skript.js', 'script', 500);
    failed('https://h/b.png', 'image');
    failed('https://h/c.js', 'script');
    expect(t.entries()).toEqual([
      { path: '/a.img.640.jpg', status: 400 },
      { path: '/a.img.640.jpg', status: 404 },
      { path: '/b.png', status: 0 },
    ]);
    // Abbruch und danach derselbe Pfad mit 200 (Script tauscht die Adresse aus): zählt nicht. Ein 400 bleibt.
    const swap = fakePage();
    const s = trackFailedImages(swap.page);
    swap.failed('https://h/form/captcha.captcha.png?id=123', 'image');
    swap.response('https://h/form/captcha.captcha.png?id=54428', 'image', 200);
    swap.failed('https://h/form/weg.png?id=1', 'image');
    swap.response('https://h/x.img.jpg?a=1', 'image', 400);
    swap.response('https://h/x.img.jpg?a=2', 'image', 200);
    expect(s.entries()).toEqual([{ path: '/form/weg.png', status: 0 }, { path: '/x.img.jpg', status: 400 }]);
    expect(withoutSuperseded([{ path: '/a', status: 0 }, { path: '/a', status: 404 }], new Set(['/a']))).toEqual([{ path: '/a', status: 404 }]);
    const many: FailedRequest[] = [];
    for (let i = 0; i < 50; i++) addFailure(many, `https://h/${i}.png`, 400);
    expect(many).toHaveLength(30);
  });

  test('Fremde Server sind gekennzeichnet und zählen nicht; bekannte Fälle auch nicht; sonst blockiert jeder Fehler', () => {
    const list: FailedRequest[] = [];
    addFailure(list, 'https://aem-publish1-test.ws.fraunhofer.de/content/a.img.2col.large.jpg?x=1', 400, 'aem-publish1-test.ws.fraunhofer.de');
    addFailure(list, 'https://i.ytimg.com/vi/abc/sddefault.jpg', 404, 'aem-publish1-test.ws.fraunhofer.de');
    addFailure(list, 'https://aem-publish1-test.ws.fraunhofer.de/content/b.png', 0, 'aem-publish1-test.ws.fraunhofer.de');
    expect(list).toEqual([
      { path: '/content/a.img.2col.large.jpg', status: 400 },
      { path: '/vi/abc/sddefault.jpg', status: 404, external: true },
      { path: '/content/b.png', status: 0 },
    ]);
    expect(blockingFailures(list, '/content/zv/de', []).map((f) => f.path)).toEqual(['/content/a.img.2col.large.jpg', '/content/b.png']);
    // Bekannte Fälle: nach Pfad, Seite und Status eingrenzbar
    const known = [{ pathPattern: '^/content/b\\.png$', page: '/content/zv', status: 0, reason: 'Test' }];
    expect(blockingFailures(list, '/content/zv/de', known).map((f) => f.path)).toEqual(['/content/a.img.2col.large.jpg']);
    expect(blockingFailures(list, '/content/anders', known).map((f) => f.path)).toEqual(['/content/a.img.2col.large.jpg', '/content/b.png']);
    expect(blockingFailures(list, '/content/zv/de', [{ ...known[0], status: 404 }]).map((f) => f.path)).toEqual(['/content/a.img.2col.large.jpg', '/content/b.png']);
    // Ohne Host (ältere Aufrufe) gilt alles als eigener Server
    const plain: FailedRequest[] = [];
    addFailure(plain, 'https://irgendwo.example/x.png', 400);
    expect(plain).toEqual([{ path: '/x.png', status: 400 }]);
    // Vorher-Stand TEST 03.12.2026: kein bekannter Fehler (Bild-Referenz ist leer)
    expect(KNOWN_IMAGE_FAILURES).toEqual([]);
  });

  test('Analyse liest die Datei am fehlgeschlagenen Test; der Prompt nennt Pfade, Status und Hinweis', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'cockpit-failed-'));
    try {
      const file = path.join(dir, 'failed-requests.json');
      writeFileSync(file, JSON.stringify([{ path: '/content/dam/x.img.640.jpg', status: 400 }, { path: '/vi/x/sddefault.jpg', status: 404, external: true }, { path: 5 }, 'kaputt']));
      const spec = (title: string, attachments: object[]) => ({
        title,
        file: 'components/visual-publish.spec.ts',
        tests: [{ projectName: 'chromium', results: [{ status: 'failed', duration: 1, error: { message: 'Timeout 5000ms exceeded' }, attachments }] }],
      });
      const view = buildReportView({ suites: [{ specs: [
        spec('Mit Datei', [{ name: 'failed-requests.json', path: file, contentType: 'application/json' }]),
        spec('Ohne Datei', []),
        spec('Defekte Datei', [{ name: 'failed-requests.json', path: path.join(dir, 'fehlt.json'), contentType: 'application/json' }]),
      ] }] });
      const rules = await loadRules(path.resolve(process.cwd(), 'cockpit/analysis/rules.json'));
      const analysis = await analyzeRun(view, rules, (abs) => abs);
      const items = analysis.groups.flatMap((g) => g.items);
      expect(items.find((i) => i.title === 'Mit Datei')?.failedRequests).toEqual([{ path: '/content/dam/x.img.640.jpg', status: 400 }]);
      expect(items.find((i) => i.title === 'Ohne Datei')?.failedRequests).toBeUndefined();
      expect(items.find((i) => i.title === 'Defekte Datei')?.failedRequests).toBeUndefined();

      const prompt = buildPrompt(analysis, { lang: 'de', redact: (t) => t });
      expect(prompt).toContain('"failedImageRequests"');
      expect(prompt).toContain('/content/dam/x.img.640.jpg');
      expect(prompt).toContain('"status": 400');
      expect(prompt).toContain('strong evidence for missing images');
      // Ohne Fehlschläge fehlt der Hinweis.
      const none = await analyzeRun(buildReportView({ suites: [{ specs: [spec('Ohne Datei', [])] }] }), rules, (abs) => abs);
      expect(buildPrompt(none, { lang: 'de', redact: (t) => t })).not.toContain('strong evidence');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
