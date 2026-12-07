import { test, expect } from '@playwright/test';
import { MAX_DETAIL, MAX_EVIDENCE_TESTS, buildEvidence, testHistory, type PreviousRun } from '../../cockpit/analysis/evidence.js';
import { analysisKey, type Analysis, type AnalysisItem } from '../../cockpit/analysis/rules.js';
import type { ReportRow } from '../../cockpit/report.js';
import { createToolkit, type CockpitClient } from '../../cockpit/agent/tools.js';

const row = (title: string, status: ReportRow['status'], extra: Partial<ReportRow> = {}): ReportRow => ({
  title, file: 'a.spec.ts', project: 'chromium', suite: 'S', level: 'level2', status, durationMs: 1, retryCount: 0, flaky: false, attachments: [], ...extra,
});
const KEY = analysisKey(row('Teaser', 'failed'));
const run = (id: string, day: number, rows: ReportRow[]): PreviousRun => ({ runId: id, startedAt: `2026-12-0${day}T08:00:00.000Z`, rows });

test.describe('Intensiv-Analyse: Belege und Verlauf', { tag: '@unit', annotation: { type: '_describe-en', description: 'Intensive analysis: evidence and history' } }, () => {
  test('Verlauf (testHistory): neu rot, immer rot, wiederkehrend, instabil, ohne frühere Läufe', () => {
    const green = (id: string, d: number) => run(id, d, [row('Teaser', 'passed')]);
    const red = (id: string, d: number) => run(id, d, [row('Teaser', 'failed')]);
    const flaky = (id: string, d: number) => run(id, d, [row('Teaser', 'passed', { flaky: true, retryCount: 1 })]);

    expect(testHistory(KEY, [])).toEqual({ verdict: 'noHistory', ran: 0, failed: 0, flaky: 0 });
    // Neueste zuerst: letzter grüner Lauf ist der neueste grüne.
    expect(testHistory(KEY, [green('g2', 3), green('g1', 2)])).toEqual({
      verdict: 'new', ran: 2, failed: 0, flaky: 0, lastPassed: { runId: 'g2', startedAt: '2026-12-03T08:00:00.000Z' },
    });
    expect(testHistory(KEY, [red('r2', 3), red('r1', 2)])).toMatchObject({ verdict: 'always', ran: 2, failed: 2 });
    expect(testHistory(KEY, [red('r2', 3), green('g1', 2)])).toMatchObject({ verdict: 'recurring', failed: 1, lastPassed: { runId: 'g1' } });
    expect(testHistory(KEY, [flaky('f2', 3), green('g1', 2)])).toMatchObject({ verdict: 'flaky', flaky: 1, failed: 0 });
    // Läufe, in denen der Test fehlt, wurde übersprungen oder abgebrochen, zählen nicht.
    const other = run('o', 4, [row('Anderer', 'failed')]);
    const skipped = run('s', 3, [row('Teaser', 'skipped')]);
    expect(testHistory(KEY, [other, skipped, green('g1', 2)])).toMatchObject({ verdict: 'new', ran: 1 });
  });

  test('Belege (buildEvidence): alle fehlgeschlagenen Tests mit voller Meldung, Bildabrufen und Verlauf, begrenzt', () => {
    const item = (n: number): AnalysisItem => ({
      key: analysisKey(row(`Test ${n}`, 'failed')), title: `Test ${n}`, file: 'a.spec.ts', project: 'chromium', suite: 'S', classId: 'layout', ruleIndex: 0,
      visual: true, snapshot: 'teaser.png', evidence: { pixels: 1234, ratio: 0.0123 }, signature: 's', attachments: {},
      image: { sizeMismatch: false, diffRatio: 0.01234567, bbox: { x: 1, y: 2, width: 3, height: 4 }, bands: { top: 0.1, middle: 0.2, bottom: 0.7 } },
      errorSummary: 'kurz', failedRequests: Array.from({ length: 40 }, (_, i) => ({ path: `/img/${i}.jpg`, status: 400 })),
    });
    const items = Array.from({ length: MAX_EVIDENCE_TESTS + 3 }, (_, i) => item(i));
    const analysis: Analysis = { failed: items.length, groups: [{ classId: 'layout', items }] };
    const rows = [row('Test 0', 'failed', { errorDetail: `\u001b[31m${'x'.repeat(MAX_DETAIL + 500)}\u001b[0m`, retryCount: 2 })];
    const out = buildEvidence({ runId: 'r', startedAt: 's', environment: 'DEV', rows, analysis, previous: [run('p', 2, [row('Test 0', 'passed')])] });
    expect(out).toMatchObject({ failedTotal: 43, shown: 40, moreTests: 3, historyRuns: 1, environment: 'DEV' });
    const first = out.tests[0] as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(first.errorDetail.length).toBeLessThanOrEqual(MAX_DETAIL + 2);
    expect(first.errorDetail).not.toContain('\u001b');
    expect(first.failedImageRequests).toHaveLength(30);
    expect(first.retries).toBe(2);
    expect(first.image).toMatchObject({ diffRatio: 0.0123, differenceBox: { width: 3 }, shareByBand: { bottom: 0.7 } });
    expect(first.history).toMatchObject({ verdict: 'new', ran: 1 });
    expect(JSON.stringify(out)).not.toContain('attachments');
  });

  test('Werkzeug get_run_evidence: nur lesend, ruft den Endpunkt auf, meldet den gelesenen Lauf', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const gets: string[] = [];
    const reads: unknown[] = [];
    const client: CockpitClient = {
      get: async (p) => { gets.push(p); return { runId: id, failedTotal: 1, tests: [] }; },
      post: async () => { throw new Error('kein Schreiben'); },
    };
    const kit = createToolkit({ client, onRunRead: async (r) => { reads.push(r); } });
    const tool = kit.tools.find((t) => t.name === 'get_run_evidence')!;
    expect(tool.write).toBe(false);
    const out = await kit.call('get_run_evidence', { runId: id });
    expect(out).toContain('"failedTotal": 1');
    expect(gets).toEqual([`/api/run/${id}/evidence`]);
    expect(reads).toEqual([{ kind: 'analysis', runId: id }]);
    await expect(kit.call('get_run_evidence', { runId: '../x' })).rejects.toThrow(/Ungültige Lauf-ID/);
    await expect(kit.call('get_run_evidence', { runId: id, extra: 1 })).rejects.toThrow();
  });
});
