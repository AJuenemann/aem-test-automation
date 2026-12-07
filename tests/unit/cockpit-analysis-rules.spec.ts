import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { DEFAULT_MAX_DIFF_PIXELS } from '../../fixtures/visual-tolerance.js';
import { buildReportView } from '../../cockpit/report.js';
import {
  analyzeRows, analysisKey, analysisKeyField, parsePixelInfo, parseRules, signatureOf, type ImageStats, type RulesConfig,
} from '../../cockpit/analysis/rules.js';

const rules = (): RulesConfig =>
  parseRules(JSON.parse(readFileSync(new URL('../../cockpit/analysis/rules.json', import.meta.url), 'utf-8')));

/** Ein fehlgeschlagener Test in der Form des JSON-Reporters (Retry: letztes Ergebnis zählt). */
const failing = (title: string, message: string, attachments: { name: string; path: string }[] = [], file = 'components/visual-publish.spec.ts') => ({
  title,
  file,
  tests: [{
    projectName: 'chromium',
    results: [
      { status: 'failed', duration: 100, error: { message: 'erster Versuch' } },
      { status: 'failed', duration: 100, error: { message }, attachments: attachments.map((a) => ({ ...a, contentType: 'image/png' })) },
    ],
  }],
});

const shot = (ratio: string, pixels: number) =>
  `Error: \u001b[2mexpect(\u001b[22mpage\u001b[2m).\u001b[22mtoHaveScreenshot failed\n\n  ${pixels} pixels (ratio ${ratio} of all image pixels) are different.\n\n  Snapshot: x.png`;

const rowsOf = (specs: object[]) => buildReportView({ suites: [{ specs }] }).rows;

const stats = (bands: { top: number; middle: number; bottom: number }): ImageStats => ({ sizeMismatch: false, bands });

test.describe('Cockpit: regelbasierte Fehleranalyse', { tag: '@unit' }, () => {
  test('Pixelzahl und Anteil werden aus der Playwright-Meldung gelesen', () => {
    expect(parsePixelInfo(shot('0.20', 974189))).toEqual({ pixels: 974189, ratio: 0.2 });
    expect(parsePixelInfo('1 pixel (ratio 0.01 of all image pixels) is different')).toEqual({ pixels: 1, ratio: 0.01 });
    expect(parsePixelInfo('Timeout 5000ms exceeded')).toBeUndefined();
  });

  test('Echte Läufe: teaser (0.20) und tradefair (0.07) sind Layout-Abweichungen ohne Bildkennzahlen', () => {
    const rows = rowsOf([
      failing('Teaser entspricht Baseline', shot('0.20', 974189)),
      failing('Messe entspricht Baseline', shot('0.07', 158980)),
    ]);
    const a = analyzeRows(rows, rules());
    expect(a.failed).toBe(2);
    expect(a.groups.map((g) => g.classId)).toEqual(['layout']);
    expect(a.groups[0].items.map((i) => i.evidence.ratio)).toEqual([0.2, 0.07]);
    expect(a.groups[0].items[0].evidence.tolerancePixels).toBe(DEFAULT_MAX_DIFF_PIXELS);
    // gleiche Quelle (Datei) = gemeinsame Ursache
    expect(a.groups[0].sharedSignature).toEqual({ signature: 'visual: components/visual-publish.spec.ts', count: 2 });
  });

  test('Schlüssel für die Ergebnisansicht: nur Fehlschläge, derselbe wie in der Analyse', () => {
    const rows = rowsOf([
      failing('Teaser entspricht Baseline', shot('0.20', 974189)),
      { title: 'ok', file: 'a.spec.ts', tests: [{ projectName: 'chromium', results: [{ status: 'passed', duration: 1 }] }] },
    ]);
    const a = analyzeRows(rows, rules());
    expect(analysisKeyField(rows[0])).toEqual({ analysisKey: a.groups[0].items[0].key });
    expect(analysisKeyField(rows[1])).toEqual({});
  });

  test('Retry: pro Test zählt nur das letzte Ergebnis, ein Test erscheint einmal', () => {
    const a = analyzeRows(rowsOf([failing('Teaser entspricht Baseline', shot('0.20', 10))]), rules());
    expect(a.failed).toBe(1);
  });

  test('Bestandene und übersprungene Tests fehlen in der Analyse', () => {
    const rows = rowsOf([
      { title: 'ok', file: 'a.spec.ts', tests: [{ projectName: 'chromium', results: [{ status: 'passed', duration: 1 }] }] },
      { title: 'skip', file: 'a.spec.ts', tests: [{ projectName: 'chromium', results: [{ status: 'skipped', duration: 0 }] }] },
    ]);
    expect(analyzeRows(rows, rules())).toEqual({ failed: 0, groups: [] });
  });

  test('Pixelanteil unter der Toleranz ist Rauschen', () => {
    const a = analyzeRows(rowsOf([failing('Seite entspricht Baseline', shot('0.01', 140))]), rules());
    expect(a.groups[0].classId).toBe('noise');
  });

  test('Abweichung nur oben und unten ist Header-/Footer-Änderung, sonst Layout', () => {
    const rows = rowsOf([failing('A entspricht Baseline', shot('0.05', 5000)), failing('B entspricht Baseline', shot('0.05', 5000))]);
    const byKey = new Map<string, ImageStats>([
      [analysisKey(rows[0]), stats({ top: 0.6, middle: 0.05, bottom: 0.35 })],
      [analysisKey(rows[1]), stats({ top: 0.1, middle: 0.8, bottom: 0.1 })],
    ]);
    const a = analyzeRows(rows, rules(), byKey);
    expect(a.groups.map((g) => [g.classId, g.items.map((i) => i.title)])).toEqual([
      ['layout', ['B entspricht Baseline']],
      ['headerFooter', ['A entspricht Baseline']],
    ]);
  });

  test('Bei Größenabweichung der Bilder greift Header/Footer nie', () => {
    const rows = rowsOf([failing('A entspricht Baseline', shot('0.05', 5000))]);
    const byKey = new Map<string, ImageStats>([[analysisKey(rows[0]), { sizeMismatch: true, bands: { top: 1, middle: 0, bottom: 0 } }]]);
    expect(analyzeRows(rows, rules(), byKey).groups[0].classId).toBe('layout');
  });

  test('Playwright-Meldung zu abweichender Bildgröße ist eine Größenänderung', () => {
    const msg = 'Error: expect(page).toHaveScreenshot(expected) failed\n\n  Expected an image 1280px by 3000px, received 1280px by 3200px.';
    expect(analyzeRows(rowsOf([failing('A entspricht Baseline', msg)]), rules()).groups[0].classId).toBe('sizeChange');
  });

  test('Fehlende Baseline und Netzwerkfehler werden erkannt', () => {
    const rows = rowsOf([
      failing('Neu', "Error: A snapshot doesn't exist at /x/neu.png, writing actual.\n pixels (ratio 0.5 of all image pixels) are different"),
      failing('Netz', 'page.goto: net::ERR_CONNECTION_TIMED_OUT at https://aem.example/', [], 'smoke.spec.ts'),
      failing('Zeit', 'page.goto: Timeout 30000ms exceeded.', [], 'smoke.spec.ts'),
    ]);
    const a = analyzeRows(rows, rules());
    expect(a.groups.map((g) => [g.classId, g.items.length])).toEqual([['baselineMissing', 1], ['environment', 2]]);
  });

  test('Toleranz der Bildvergleiche und Rauschgrenze der Analyse sind dieselbe Zahl', () => {
    // Sonst nennt die Analyse etwas „Rauschen“, das der Test längst rot meldet (oder umgekehrt).
    expect(rules().rules.find((r) => r.class === 'noise')?.maxPixels).toBe(DEFAULT_MAX_DIFF_PIXELS);
  });

  test('Alles andere ist ein Funktionsfehler, gleiche Meldung bildet eine gemeinsame Ursache', () => {
    const rows = rowsOf([
      failing('A', 'TimeoutError: locator.click: Timeout 5000ms exceeded.\nCall log: button[icon=more]', [], 'basics/a.spec.ts'),
      failing('B', 'TimeoutError: locator.click: Timeout 9000ms exceeded.\nCall log: button[icon=add]', [], 'basics/b.spec.ts'),
    ]);
    const g = analyzeRows(rows, rules()).groups[0];
    expect(g.classId).toBe('functional');
    expect(g.sharedSignature?.count).toBe(2);
  });

  test('Fehlerdetail: die volle Meldung eines Funktionsfehlers bleibt erhalten (gekürzt), ein Bildvergleich trägt keins', () => {
    const detail = `Abweichungen (2).\n+ "/content/x: Wall-Dienst antwortet mit HTTP 500, vorher 200"\n${'z'.repeat(5000)}`;
    const items = analyzeRows(rowsOf([failing('Wall', detail, [], 'regression/wall.spec.ts'), failing('Teaser entspricht Baseline', shot('0.2', 1))]), rules()).groups.flatMap((g) => g.items);
    const wall = items.find((i) => i.title === 'Wall')!;
    expect(wall.errorDetail).toContain('HTTP 500, vorher 200');
    expect(wall.errorDetail!.length).toBe(2000);
    expect(items.find((i) => i.title.startsWith('Teaser'))?.errorDetail).toBeUndefined();
  });

  test('Anhänge werden nach Rolle zugeordnet', () => {
    const rows = rowsOf([failing('Teaser entspricht Baseline', shot('0.2', 1), [
      { name: 'teaser-expected.png', path: '/b/teaser.png' },
      { name: 'teaser-actual.png', path: '/r/teaser-actual.png' },
      { name: 'teaser-diff.png', path: '/r/teaser-diff.png' },
      { name: 'trace', path: '/r/trace.zip' },
    ])]);
    const item = analyzeRows(rows, rules()).groups[0].items[0];
    expect(item.attachments).toEqual({ expected: '/b/teaser.png', actual: '/r/teaser-actual.png', diff: '/r/teaser-diff.png', trace: '/r/trace.zip' });
    expect(item.snapshot).toBe('teaser.png');
  });

  test('Signatur ignoriert Zahlen und Pfade, auch Pfade mit Leerzeichen', () => {
    expect(signatureOf('Error: Timeout 5000ms at /a/b/c.ts:12')).toBe(signatureOf('Error: Timeout 9ms at /x/y.ts:99'));
    const a = signatureOf("A snapshot doesn't exist at /Users/x/My Docs/AEM 6.5 LTS/a.png, writing actual.");
    expect(a).toBe(signatureOf("A snapshot doesn't exist at /Users/y/Other Dir/b.png, writing actual."));
    expect(a).toBe("A snapshot doesn't exist at <pfad>, writing actual.");
  });

  test('rules.json: Fehlerhafte Regeln werden verständlich gemeldet', () => {
    const base = { stripFraction: 0.2, stripShare: 0.9 };
    expect(() => parseRules({ ...base, rules: [] })).toThrow(/leer/);
    expect(() => parseRules({ ...base, rules: [{ class: 'gibtEsNicht' }] })).toThrow(/unbekannte Klasse/);
    expect(() => parseRules({ ...base, rules: [{ class: 'noise', errorPattern: '(' }] })).toThrow(/errorPattern/);
    expect(() => parseRules({ ...base, rules: [{ class: 'noise', bandsOnly: ['links'] }] })).toThrow(/bandsOnly/);
    expect(() => parseRules({ stripFraction: 2, stripShare: 0.9, rules: [{ class: 'noise' }] })).toThrow(/stripFraction/);
  });
});
