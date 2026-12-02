import { test, expect } from '@playwright/test';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { buildReportView } from '../../cockpit/report.js';
import { analyzeRun, loadRules } from '../../cockpit/analysis/run.js';
import { buildPrompt } from '../../cockpit/analysis/prompt.js';
import { addFailure, isImageRequest, pathOf, trackFailedImages, type FailedRequest } from '../../fixtures/failed-requests.js';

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
    const many: FailedRequest[] = [];
    for (let i = 0; i < 50; i++) addFailure(many, `https://h/${i}.png`, 400);
    expect(many).toHaveLength(30);
  });

  test('Analyse liest die Datei am fehlgeschlagenen Test; der Prompt nennt Pfade, Status und Hinweis', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'cockpit-failed-'));
    try {
      const file = path.join(dir, 'failed-requests.json');
      writeFileSync(file, JSON.stringify([{ path: '/content/dam/x.img.640.jpg', status: 400 }, { path: 5 }, 'kaputt']));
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
