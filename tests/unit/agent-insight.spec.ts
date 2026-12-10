import { test, expect } from '@playwright/test';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { comparePages, diffPages } from '../../cockpit/analysis/probe.js';
import { compareRuns, metricHistory } from '../../cockpit/analysis/insight.js';
import { RepoInfoError, baselineInfo, blockEnd, readSource, sourcePathOf } from '../../cockpit/analysis/repo-info.js';
import type { PreviousRun } from '../../cockpit/analysis/evidence.js';
import type { ReportRow } from '../../cockpit/report.js';
import { createToolkit, SUITE_ROOT } from '../../cockpit/agent/tools.js';

const row = (title: string, status: ReportRow['status'], extra: Partial<ReportRow> = {}): ReportRow => ({
  title, file: 'components/visual-publish.spec.ts', project: 'chromium', suite: 'Visuell', level: 'level2', status,
  durationMs: 1000, retryCount: 0, flaky: false, attachments: [], ...extra,
});
const px = (n: number) => `Error: expect(page).toHaveScreenshot(expected)\n\n  ${n} pixels (ratio 0.01 of all image pixels) are different.`;
const run = (id: string, startedAt: string, rows: ReportRow[]): PreviousRun => ({ runId: id, startedAt, rows });

test.describe('Testlotse: Seitenvergleich', { tag: '@unit' }, () => {
  test('diffPages: gleiche Seiten sind identisch; ein Zufallscode im versteckten Feld wird als token erkannt', () => {
    const a = '<form><input type="hidden" name="_charset_" value="utf-8"><input type="hidden" name="csrf" value="a1b2c3d4e5f6g7h8i9j0"><p>Hallo</p></form>';
    expect(diffPages(a, a).identical).toBe(true);
    const b = a.replace('a1b2c3d4e5f6g7h8i9j0', 'z9y8x7w6v5u4t3s2r1q0');
    const d = diffPages(a, b);
    expect(d.identical).toBe(false);
    expect(d.changes).toHaveLength(1);
    expect(d.changes[0]).toMatchObject({ kind: 'token', element: 'csrf' });
    expect(d.hiddenFields.find((f) => f.name === 'csrf')?.changed).toBe(true);
    expect(d.hiddenFields.find((f) => f.name === '_charset_')?.changed).toBe(false);
  });

  test('diffPages: Zeitangabe, Text, hinzugefügt und entfernt; Reihenfolge ist egal', () => {
    expect(diffPages('<i data-ts="1765360000000"></i>', '<i data-ts="1765360099999"></i>').changes[0].kind).toBe('timestamp');
    expect(diffPages('<p>Eins</p><p>Zwei</p>', '<p>Zwei</p><p>Eins</p>').identical).toBe(true);
    const d = diffPages('<p>Alt</p>', '<p>Neu</p><p>Mehr</p>');
    expect(d.byKind).toEqual({ text: 1, added: 1 });
  });

  test('comparePages: zwei Abrufe, Status ungleich 200 gibt keinen Vergleich', async () => {
    let n = 0;
    const ok = async () => new Response(`<input type="hidden" name="t" value="${n++ ? 'bbbbbbbbbbbbbbbb1' : 'aaaaaaaaaaaaaaaa1'}">`, { status: 200, headers: { 'content-type': 'text/html' } });
    const res = await comparePages('https://publish.example.com', '/x.html', ok as unknown as typeof fetch, 0);
    expect(res.diff?.changes[0].kind).toBe('token');
    const redirect = async () => new Response('', { status: 302, headers: { location: '/y.html' } });
    const r2 = await comparePages('https://publish.example.com', '/x.html', redirect as unknown as typeof fetch, 0);
    expect(r2.diff).toBeUndefined();
    expect(r2.note).toContain('/y.html');
    await expect(comparePages('https://publish.example.com', '//evil.example.com', ok as unknown as typeof fetch, 0)).rejects.toThrow();
  });
});

test.describe('Testlotse: Messverlauf und Laufvergleich', { tag: '@unit' }, () => {
  const r1 = run('r1', '2026-12-10T07:58:00Z', [row('Verweis', 'failed', { errorDetail: px(13761), errorSummary: 'Abweichungen' }), row('Social Media Wall', 'passed')]);
  const r2 = run('r2', '2026-12-10T09:12:00Z', [row('Verweis', 'failed', { errorDetail: px(13761), errorSummary: 'Abweichungen' }), row('Social Media Wall', 'passed', { flaky: true, errorDetail: px(1796), errorSummary: 'Abweichungen' })]);
  const r3 = run('r3', '2026-12-10T09:25:00Z', [row('Verweis', 'passed'), row('Social Media Wall', 'passed')]);

  test('metricHistory: dieselbe Pixelzahl in jedem Fehlschlag wird erkannt, erster Fehlschlag und letzter grüner Lauf stehen da', () => {
    const h = metricHistory('verweis', [r3, r2, r1]);
    expect(h.matched).toBe(1);
    const s = h.series[0];
    expect(s.points.map((p) => p.state)).toEqual(['passed', 'failed', 'failed']);
    expect(s.summary).toMatchObject({ runs: 3, failed: 2, distinctPixels: [13761], samePixelsEveryTime: true, firstSeen: '2026-12-10T07:58:00Z', lastPassed: '2026-12-10T09:25:00Z' });
    expect(metricHistory('Social', [r3, r2, r1]).series[0].summary).toMatchObject({ flaky: 1, distinctPixels: [1796], samePixelsEveryTime: false });
    expect(metricHistory('gibtsnicht', [r1]).matched).toBe(0);
  });

  test('compareRuns: neu rot, wieder grün, weiter rot mit gleicher Ursache, instabil, nur in einem Lauf', () => {
    const extra = run('r4', '2026-12-10T10:00:00Z', [row('Verweis', 'failed', { errorDetail: px(500), errorSummary: 'Abweichungen' }), row('Neu', 'passed')]);
    const c = compareRuns(r1, extra);
    expect(c.stillFailed.items[0]).toMatchObject({ title: 'Verweis', pixelsFrom: 13761, pixelsTo: 500, sameCause: true });
    expect(c.onlyInTo.items).toEqual(['Neu']);
    expect(c.onlyInFrom.items).toEqual(['Social Media Wall']);
    const d = compareRuns(r1, r3);
    expect(d.fixed.count).toBe(1);
    expect(compareRuns(r3, r2).newlyFailed.count).toBe(1);
    expect(compareRuns(r3, r2).becameFlaky.count).toBe(1);
  });
});

test.describe('Testlotse: Quelltext und Baselines', { tag: '@unit' }, () => {
  test('sourcePathOf: nur Tests, Fixtures und Config; nie .env, Unit-Tests, Läufe oder ..', () => {
    expect(sourcePathOf('smoke.spec.ts')).toBe('tests/smoke.spec.ts');
    expect(sourcePathOf('fixtures/visual-tolerance.ts')).toBe('fixtures/visual-tolerance.ts');
    expect(sourcePathOf('playwright.config.ts')).toBe('playwright.config.ts');
    for (const bad of ['.env', '../.env', 'tests/../.env', 'tests/unit/x.spec.ts', 'unit/x.spec.ts', 'tests/__snapshots__/a.ts', 'fixtures/references/dev/x.json', '/etc/passwd']) {
      expect(() => sourcePathOf(bad), bad).toThrow(RepoInfoError);
    }
  });

  test('blockEnd findet das Ende einer test(...)-Anweisung', () => {
    const lines = ["test('a (b)', async ({ page }) => {", '  await x(1);', '});', 'test("nächster", () => {});'];
    expect(blockEnd(lines, 1)).toBe(3);
  });

  test('readSource: liest den Test zu einer Zeile samt Zeilennummern und lehnt Fremdes ab', async () => {
    const r = await readSource(SUITE_ROOT, 'smoke.spec.ts', { from: 1, to: 5 });
    expect(r.file).toBe('tests/smoke.spec.ts');
    expect(r.to).toBe(5);
    expect(r.code.split('\n')).toHaveLength(5);
    await expect(readSource(SUITE_ROOT, '.env')).rejects.toThrow(RepoInfoError);
    await expect(readSource(SUITE_ROOT, 'gibt-es-nicht.spec.ts')).rejects.toMatchObject({ code: 'source.notFound' });
  });

  test('baselineInfo: Größe aus dem PNG-Kopf, Git-Angaben über einen Läufer ohne Shell, kein Name mit Sonderzeichen', async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), 'baseline-'));
    try {
      const dir = path.join(root, 'tests', '__snapshots__', 'dev', 'components', 'visual.spec.ts');
      await fs.mkdir(dir, { recursive: true });
      const png = Buffer.alloc(33);
      Buffer.from([0x89, 0x50, 0x4e, 0x47]).copy(png, 0);
      png.writeUInt32BE(1280, 16);
      png.writeUInt32BE(2048, 20);
      await fs.writeFile(path.join(dir, 'teaser.png'), png);
      const calls: string[][] = [];
      const git = async (args: string[]) => {
        calls.push(args);
        if (args[0] === 'log' && args.includes('--diff-filter=A')) return 'abc123\t2026-11-26T10:00:00+01:00\n';
        if (args[0] === 'log') return '2026-12-08T09:00:00+01:00\tBaselines aus TEST\n';
        if (args[0] === 'rev-list') return '3\n';
        if (args[0] === 'tag') return 'vorher-stand-dev-20261126\n';
        return '';
      };
      const info = await baselineInfo(root, 'dev', 'teaser', git);
      expect(info.matches).toBe(1);
      expect(info.files[0]).toMatchObject({
        browser: 'chromium', width: 1280, height: 2048, commits: 3, tags: ['vorher-stand-dev-20261126'], uncommittedChange: false,
        lastCommit: { date: '2026-12-08T09:00:00+01:00', subject: 'Baselines aus TEST' },
      });
      expect(calls.every((c) => ['log', 'rev-list', 'tag', 'status'].includes(c[0]))).toBe(true);
      await expect(baselineInfo(root, 'dev', '../x', git)).rejects.toThrow(RepoInfoError);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
});

test.describe('Testlotse: neue Werkzeuge im Register', { tag: '@unit' }, () => {
  test('Werkzeuge rufen nur ihren Endpunkt auf, lehnen unbekannte Felder ab; compare_runs meldet beide Läufe als gelesen', async () => {
    const calls: string[] = [];
    const reads: string[] = [];
    const client = {
      get: async (p: string) => { calls.push(`GET ${p}`); return {}; },
      post: async (p: string, b?: unknown) => { calls.push(`POST ${p} ${JSON.stringify(b)}`); return {}; },
    };
    const kit = createToolkit({ client, onRunRead: async (r) => { reads.push(r.runId); } });
    const A = '11111111-1111-4111-8111-111111111111';
    const B = '22222222-2222-4222-8222-222222222222';
    await kit.call('compare_page', { environment: 'dev', path: '/de.html' });
    await kit.call('get_metric_history', { test: 'Verweis', environment: 'dev', limit: 5 });
    await kit.call('compare_runs', { from: A, to: B });
    await kit.call('get_test_source', { file: 'smoke.spec.ts', line: 12 });
    await kit.call('get_baseline_info', { environment: 'test', name: 'teaser' });
    expect(calls).toEqual([
      'POST /api/probe/compare {"environment":"dev","path":"/de.html"}',
      'GET /api/metric-history?test=Verweis&environment=dev&limit=5',
      `GET /api/compare-runs?from=${A}&to=${B}`,
      'GET /api/test-source?file=smoke.spec.ts&line=12',
      'GET /api/baseline-info?environment=test&name=teaser',
    ]);
    expect(reads).toEqual([A, B]);
    await expect(kit.call('compare_page', { environment: 'prod', path: '/a' })).rejects.toThrow(/Ungültige Eingabe/);
    await expect(kit.call('get_test_source', { file: 'a.ts', command: 'rm' })).rejects.toThrow(/Ungültige Eingabe/);
  });
});

test.describe('Testlotse: Bildvergleich im Gespräch', { tag: '@unit' }, () => {
  const client = { get: async () => ({}), post: async () => ({}) };
  const A = '11111111-1111-4111-8111-111111111111';

  test('show_image_comparison gibt es nur mit Rückruf (Assistent); ruft ihn mit Lauf und Test auf und sagt, was zu tun ist', async () => {
    expect(createToolkit({ client }).tools.map((t) => t.name)).not.toContain('show_image_comparison');
    const seen: unknown[] = [];
    const kit = createToolkit({ client, showComparison: async (runId, test) => { seen.push([runId, test]); return { shown: runId === A ? 1 : 0 }; } });
    expect(kit.tools.map((t) => t.name)).toContain('show_image_comparison');
    expect(await kit.call('show_image_comparison', { runId: A, test: 'Verweis' })).toContain('Karte mit den Bildern steht unter deiner Antwort');
    expect(await kit.call('show_image_comparison', { runId: '22222222-2222-4222-8222-222222222222' })).toContain('keinen Bildvergleich');
    expect(seen).toEqual([[A, 'Verweis'], ['22222222-2222-4222-8222-222222222222', undefined]]);
    await expect(kit.call('show_image_comparison', { runId: A, path: '/etc' })).rejects.toThrow(/Ungültige Eingabe/);
  });
});
