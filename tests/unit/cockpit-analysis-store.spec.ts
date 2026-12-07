import { test, expect } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SAVED_FILE, appendSaved, countIntensive, readSaved, type SavedAi } from '../../cockpit/analysis/store.js';
import { buildMarkdown, exportFileName, loadDict } from '../../cockpit/analysis/export.js';
import { redact } from '../../cockpit/analysis/prompt.js';
import type { Analysis, AnalysisItem } from '../../cockpit/analysis/rules.js';

const entry = (over: Partial<Omit<SavedAi, 'id'>> = {}): Omit<SavedAi, 'id'> => ({
  createdAt: '2026-12-02T10:00:00.000Z', lang: 'de', provider: 'cli', preset: 'kiro-cli', service: 'Kiro CLI', model: '', images: 0,
  failed: 2, groups: { layout: 2 }, text: '## Einschätzung\n\n- **Layout**: echt', ...over,
});

test.describe('Cockpit: Speicherung der KI-Auswertungen am Lauf', { tag: '@unit' }, () => {
  let dir = '';
  test.beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'cockpit-store-'));
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ id: 'x', startedAt: '2026-12-01T10:00:00.000Z', status: 'failed', environment: 'DEV (Entwicklung)' }));
  });
  test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('Neueste zuerst, dauerhaft in analysis-ai.json, meta.json bekommt die Kurzfassung', async () => {
    expect(await readSaved(dir)).toEqual([]);
    const a = await appendSaved(dir, entry({ createdAt: '2026-12-02T10:00:00.000Z', text: 'erste' }));
    const b = await appendSaved(dir, entry({ createdAt: '2026-12-02T11:00:00.000Z', model: 'm1', service: 'Anthropic', text: 'zweite' }));
    expect(a.entry.id).not.toBe(b.entry.id);
    expect((await readSaved(dir)).map((e) => e.text)).toEqual(['zweite', 'erste']);
    const meta = JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf-8'));
    expect(meta.analysis).toEqual({ ai: 2, intensive: 0, lastAt: '2026-12-02T11:00:00.000Z', service: 'Anthropic', model: 'm1' });
    expect(meta.environment).toBe('DEV (Entwicklung)'); // übrige Felder bleiben
    expect(readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  test('Intensiv-Analysen: Markierung bleibt gespeichert, meta.json zählt sie getrennt (Historie)', async () => {
    await appendSaved(dir, entry({ text: 'normal' }));
    await appendSaved(dir, entry({ text: 'tief', mode: 'intensive', images: 6 }));
    await appendSaved(dir, entry({ text: 'tief 2', mode: 'intensive' }));
    const all = await readSaved(dir);
    expect(all.map((e) => e.mode)).toEqual(['intensive', 'intensive', undefined]);
    expect(all[1].images).toBe(6);
    expect(countIntensive(all)).toBe(2);
    expect(JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf-8')).analysis).toMatchObject({ ai: 3, intensive: 2 });
  });

  test('Defekte Datei ergibt eine leere Liste und wird beim nächsten Speichern ersetzt', async () => {
    writeFileSync(path.join(dir, SAVED_FILE), '{kaputt');
    expect(await readSaved(dir)).toEqual([]);
    await appendSaved(dir, entry());
    expect(await readSaved(dir)).toHaveLength(1);
  });

  test('Begrenzt auf 50 Einträge, die ältesten fallen heraus', async () => {
    for (let i = 0; i < 52; i++) await appendSaved(dir, entry({ text: `t${i}` }));
    const all = await readSaved(dir);
    expect(all).toHaveLength(50);
    expect(all[0].text).toBe('t51');
    expect(all.at(-1)!.text).toBe('t2');
  });

  test('Ohne meta.json wird trotzdem gespeichert', async () => {
    rmSync(path.join(dir, 'meta.json'));
    await appendSaved(dir, entry());
    expect(existsSync(path.join(dir, SAVED_FILE))).toBe(true);
    expect(existsSync(path.join(dir, 'meta.json'))).toBe(false);
  });
});

const item = (over: Partial<AnalysisItem> = {}): AnalysisItem => ({
  key: 'k', title: 'Seite "Teaser" | Baseline', file: 'components/visual-publish.spec.ts', project: 'chromium', suite: '',
  classId: 'layout', ruleIndex: 5, visual: true, snapshot: 'teaser.png', evidence: { pixels: 974189, ratio: 0.2, tolerancePixels: 300 },
  image: { sizeMismatch: false, bands: { top: 0.22, middle: 0.76, bottom: 0.02 } }, signature: 'visual: components/visual-publish.spec.ts', attachments: {}, ...over,
});
const analysis: Analysis = {
  failed: 3,
  groups: [
    { classId: 'layout', items: [item(), item({ title: 'Messe', snapshot: 'tradefair.png', evidence: { ratio: 0.07, pixels: 158980 } })], sharedSignature: { signature: 'visual: components/visual-publish.spec.ts', count: 2 } },
    { classId: 'functional', items: [item({ title: 'Kurssuche', visual: false, snapshot: undefined, file: 'regression/course.spec.ts', evidence: {}, image: undefined, errorSummary: 'TimeoutError: locator.click\nin /Users/anna/proj/x.ts' })] },
  ],
};

test.describe('Cockpit: Markdown-Bericht', { tag: '@unit' }, () => {
  const base = {
    runId: '11111111-1111-4111-8111-111111111111', environment: 'DEV (Entwicklung)', startedAt: '2026-12-01T17:25:00.000Z',
    summary: { total: 12, passed: 1, failed: 11 }, analysis, now: new Date('2026-12-02T12:00:00.000Z'),
  };
  const saved: SavedAi[] = [{ id: 'a', ...entry({ images: 2, model: 'modell-x', text: '# Titel\n## Unter\n- Punkt' }) }];

  test('Deutsch: Kopf, Gruppen mit Tabelle, KI-Auswertung samt Metadaten, Überschriften der KI eine Ebene tiefer', async () => {
    const md = buildMarkdown({ ...base, saved, lang: 'de', dict: await loadDict('de') });
    expect(md).toContain('# Fehleranalyse');
    expect(md).toContain('- Lauf: `11111111-1111-4111-8111-111111111111`');
    expect(md).toContain('- Ergebnis: 11 von 12 Tests fehlgeschlagen');
    expect(md).toContain('## Regelbasierte Auswertung (Details)');
    expect(md).toContain('### Layout-Abweichung (2 Tests)');
    expect(md).toContain('**Empfehlung:**');
    expect(md).toContain('| Test | Datei | Befund |');
    expect(md).toContain('| Seite "Teaser" \\| Baseline | `components/visual-publish.spec.ts · teaser.png` | 20 % (974.189 Pixel) · Überwiegend in der Mitte (76 %) |');
    expect(md).toContain('| Kurssuche | `regression/course.spec.ts` | TimeoutError: locator.click in /Users/anna/proj/x.ts |');
    expect(md).toContain('## KI-Auswertung (neueste)');
    expect(md).toMatch(/^_.*Kiro CLI · modell-x · 2 Bilder gesendet_$/m);
    expect(md).toContain('\n## Titel\n### Unter\n- Punkt'); // KI-Überschriften rutschen unter die Berichtsgliederung
  });

  test('Betroffene Tests im Bericht: Namen im KI-Text verlinkt (nur ganze Wörter, nicht in Code), Liste mit Links und Hinweis', async () => {
    const withKeys: Analysis = { ...analysis, groups: analysis.groups.map((g) => ({ ...g, items: g.items.map((it, n) => ({ ...it, key: `k${n}${g.classId}`, attachments: it.visual ? { expected: 'e', actual: 'a' } : {} })) })) };
    const text = 'Der Test „Kurssuche“ hängt. Seite „Teaser“ | Baseline weicht ab. Die Kurssuchen sonst nicht. `Kurssuche`';
    const s: SavedAi[] = [{ id: 'x', ...entry({ text }) }];
    const md = buildMarkdown({ ...base, analysis: withKeys, saved: s, lang: 'de', dict: await loadDict('de'), baseUrl: 'http://cockpit.localhost:4321/' });
    const run = base.runId;
    expect(md).toContain(`„[Kurssuche](http://cockpit.localhost:4321/#/ergebnisse/analyse/${run}?test=k0functional)“ hängt`);
    expect(md).toContain('Die Kurssuchen sonst nicht. `Kurssuche`');
    expect(md).toContain('**Betroffene Tests (3)**');
    expect(md).toContain(`- [Seite "Teaser" | Baseline](http://cockpit.localhost:4321/#/ergebnisse/analyse/${run}?test=k0layout) · [Bildvergleich](http://cockpit.localhost:4321/#/ergebnisse/vergleich/${run}?item=k0layout)`);
    expect(md).toContain(`- [Kurssuche](http://cockpit.localhost:4321/#/ergebnisse/analyse/${run}?test=k0functional)\n`);
    expect(md).toContain('_Die Links öffnen den Test im Cockpit. Sie funktionieren nur auf dem Rechner, auf dem das Cockpit läuft._');
    // Ohne Adresse (z. B. alte Aufrufer): weder Links noch Liste.
    expect(buildMarkdown({ ...base, analysis: withKeys, saved: s, lang: 'de', dict: await loadDict('de') })).not.toContain('Betroffene Tests');
  });

  test('Intensiv-Analyse: im Bericht gekennzeichnet, in DE und EN', async () => {
    const deep: SavedAi[] = [{ id: 'd', ...entry({ images: 6, mode: 'intensive', service: 'Assistent (Kiro CLI)', text: 'Befund' }) }];
    expect(buildMarkdown({ ...base, saved: deep, lang: 'de', dict: await loadDict('de') })).toMatch(/^_Intensiv-Analyse · .*Assistent \(Kiro CLI\)/m);
    expect(buildMarkdown({ ...base, saved: deep, lang: 'en', dict: await loadDict('en') })).toMatch(/^_Intensive analysis · /m);
    expect(buildMarkdown({ ...base, saved, lang: 'de', dict: await loadDict('de') })).not.toContain('Intensiv-Analyse');
  });

  test('Nur die neueste KI-Auswertung, und sie steht vor der regelbasierten Auswertung', async () => {
    const older: SavedAi = { id: 'b', ...entry({ createdAt: '2026-12-02T10:00:00.000Z', model: 'alt-modell', text: 'Alter Text ohne Screenshots' }) };
    const newest: SavedAi = { id: 'a', ...entry({ createdAt: '2026-12-02T17:00:00.000Z', model: 'neu-modell', text: '## Das Wichtigste\nNeuer Text' }) };
    const md = buildMarkdown({ ...base, saved: [newest, older], lang: 'de', dict: await loadDict('de') });
    expect(md).toContain('neu-modell');
    expect(md).toContain('Neuer Text');
    expect(md).not.toContain('alt-modell');
    expect(md).not.toContain('Alter Text');
    expect(md.indexOf('## KI-Auswertung (neueste)')).toBeLessThan(md.indexOf('## Regelbasierte Auswertung (Details)'));
    expect(md.indexOf('## KI-Auswertung (neueste)')).toBeGreaterThan(md.indexOf('- Bericht erstellt'));
    expect(md).toContain('\n### Das Wichtigste\nNeuer Text'); // eine Ebene tiefer
  });

  test('Englisch und ohne KI-Auswertung', async () => {
    const md = buildMarkdown({ ...base, saved: [], lang: 'en', dict: await loadDict('en') });
    expect(md).toContain('# Failure analysis');
    expect(md).toContain('- Result: 11 of 12 tests failed');
    expect(md).toContain('### Layout difference (2 tests)');
    expect(md).toContain('No AI evaluation is saved for this run.');
  });

  test('Ohne Fehler steht der Hinweis statt Gruppen; Schwärzung wirkt auf den ganzen Bericht', async () => {
    const none = buildMarkdown({ ...base, analysis: { failed: 0, groups: [] }, saved: [], lang: 'de', dict: await loadDict('de') });
    expect(none).toContain('In diesem Lauf ist kein Test fehlgeschlagen.');
    const md = buildMarkdown({ ...base, saved, lang: 'de', dict: await loadDict('de'), redact: (t) => redact(t, {}) });
    expect(md).not.toContain('/Users/anna');
    expect(md).toContain('/Users/<user>/proj/x.ts');
  });

  test('Dateiname: Umgebung, Zeitpunkt des Laufs und Kurz-ID, nur sichere Zeichen', () => {
    const name = exportFileName('DEV (Entwicklung)', '2026-12-01T17:25:00', '11111111-1111-4111-8111-111111111111', 'de');
    expect(name).toBe('fehleranalyse_dev_20261201-1725_11111111.md');
    expect(exportFileName('TEST (primär)', '2026-12-01T17:25:00', 'abcdef12-0000-4000-8000-000000000000', 'en')).toBe('failure-analysis_test_20261201-1725_abcdef12.md');
    expect(exportFileName('../../etc/x"y', 'kaputt', 'abcdef12-0000-4000-8000-000000000000', 'de')).toMatch(/^fehleranalyse_[a-z0-9-]+_unbekannt_abcdef12\.md$/);
  });
});
