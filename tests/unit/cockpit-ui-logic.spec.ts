import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Logik des neuen Cockpits (cockpit/public/js/logic.js) und Kontrast der
 * Design-Tokens. Läuft ohne AEM und ohne Browser. Das Modul wird dynamisch
 * geladen, weil es reines JavaScript im Frontend-Verzeichnis ist.
 */
const PUBLIC = path.resolve(process.cwd(), 'cockpit/public');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let L: any;

test.beforeAll(async () => {
  L = await import(pathToFileURL(path.join(PUBLIC, 'js/logic.js')).href);
});

test.describe('Cockpit-Logik (logic.js)', { tag: '@unit' }, () => {
  test('Theme: gespeicherte Wahl schlägt die Systemeinstellung', () => {
    expect(L.resolveTheme('dark', false)).toBe('dark');
    expect(L.resolveTheme('light', true)).toBe('light');
  });

  test('Theme: ohne gespeicherte Wahl gilt die Systemeinstellung', () => {
    expect(L.resolveTheme(null, true)).toBe('dark');
    expect(L.resolveTheme(null, false)).toBe('light');
    expect(L.resolveTheme('quatsch', false)).toBe('light');
  });

  test('Testschlüssel: Titel trennt Geschwister mit gleicher Datei und Zeile', () => {
    expect(L.testKey('a.spec.ts', 10, 'X')).not.toBe(L.testKey('a.spec.ts', 10, 'Y'));
  });

  test('Umgebungsfilter: env-Tag schränkt ein, ohne Tag läuft der Test überall', () => {
    const ldap = { tags: ['integration', 'env:test'] };
    const free = { tags: ['level1'] };
    expect(L.isTestAllowed(ldap, { env: 'test' })).toBe(true);
    expect(L.isTestAllowed(ldap, { env: 'dev' })).toBe(false);
    expect(L.isTestAllowed(free, { env: 'dev' })).toBe(true);
    expect(L.isTestAllowed(ldap, undefined)).toBe(true);
  });

  test('Firefox: eigener Auswahl-Schlüssel, Mischen mit anderen Tests wird erkannt', () => {
    const chrome = { file: 'smoke.spec.ts', line: 3, title: 'Seite lädt', projects: ['smoke'] };
    const ff = { ...chrome, projects: ['firefox'] };
    expect(L.isFirefoxEntry(ff)).toBe(true);
    expect(L.isFirefoxEntry(chrome)).toBe(false);
    // Gleiche Datei, Zeile und Titel: nur der Firefox-Eintrag trägt die Endung, beide lassen sich getrennt wählen.
    expect(L.selectionKey(chrome)).toBe('smoke.spec.ts:3:Seite lädt');
    expect(L.selectionKey(ff)).toBe('smoke.spec.ts:3:Seite lädt#firefox');
    expect(L.mixesFirefox([ff])).toBe(false);
    expect(L.mixesFirefox([chrome])).toBe(false);
    expect(L.mixesFirefox([ff, chrome])).toBe(true);
    expect(L.mixesFirefox([])).toBe(false);
  });
  test('Gefilterte Tests erneut starten: Wiederholungen zählen einmal, Login fällt weg', () => {
    const row = (o: object) => ({ file: 'a.spec.ts', line: 5, title: 'A', project: 'chromium', ...o });
    const r = L.rerunRequestFromRows([
      row({}), row({}), row({}), // 3× Wiederholung
      row({ line: 9, title: 'B' }),
      row({ file: 'auth.setup.ts', project: 'setup', line: 1, title: 'Login' }),
      row({ line: undefined, title: 'ohne Zeile' }),
    ]);
    expect(r.tests).toEqual([
      { file: 'a.spec.ts', line: 5, title: 'A' },
      { file: 'a.spec.ts', line: 9, title: 'B' },
    ]);
    expect(r.projects).toEqual(['chromium']);
    expect(r.mixesFirefox).toBe(false);
  });
  test('Gefilterte Tests erneut starten: Firefox allein oder gemischt, leere Eingabe', () => {
    const row = (project: string, line: number) => ({ file: 'a.spec.ts', line, title: `T${line}`, project });
    expect(L.rerunRequestFromRows([row('firefox', 1)])).toMatchObject({ projects: ['firefox'], mixesFirefox: false });
    expect(L.rerunRequestFromRows([row('firefox', 1), row('chromium', 2)]).mixesFirefox).toBe(true);
    expect(L.rerunRequestFromRows([])).toEqual({ tests: [], projects: [], mixesFirefox: false });
  });
  test('Unit-only: nur wenn Tests gewählt sind und alle zum Projekt unit gehören', () => {
    expect(L.isUnitOnly(0, [])).toBe(false);
    expect(L.isUnitOnly(2, ['unit'])).toBe(true);
    expect(L.isUnitOnly(2, ['unit', 'chromium'])).toBe(false);
  });

  test('Suche: findet über Titel, Suite, Kategorie und Tags', () => {
    const t = { title: 'Seite anlegen', tags: ['level1'] };
    const f = { label: 'Seiten-CRUD', file: 'tests/basics/page-crud.spec.ts' };
    const g = { label: 'AEM-Basisfunktionen' };
    expect(L.testMatches(t, f, g, 'anlegen')).toBe(true);
    expect(L.testMatches(t, f, g, 'crud')).toBe(true);
    expect(L.testMatches(t, f, g, 'basisfunktionen')).toBe(true);
    expect(L.testMatches(t, f, g, 'level1')).toBe(true);
    expect(L.testMatches(t, f, g, 'ldap')).toBe(false);
    expect(L.testMatches(t, f, g, '')).toBe(true);
  });

  test('Statusart: instabil ist bestanden mit flaky-Kennzeichen, Timeout zählt als Fehlschlag', () => {
    expect(L.statusKind({ status: 'passed' })).toBe('passed');
    expect(L.statusKind({ status: 'passed', flaky: true })).toBe('flaky');
    expect(L.statusKind({ status: 'timedOut' })).toBe('failed');
    expect(L.statusKind({ status: 'skipped' })).toBe('skipped');
  });

  test('Gruppierung: Fehlschläge zuerst, Gruppen mit Fehlern oben, Reihenfolge stabil', () => {
    const rows = [
      { level: 'level1', title: 'a', status: 'passed' },
      { level: 'smoke', title: 'b', status: 'passed' },
      { level: 'level1', title: 'c', status: 'failed' },
      { level: 'level1', title: 'd', status: 'skipped' },
      { level: 'level1', title: 'e', status: 'passed', flaky: true },
      { level: 'level1', title: 'f', status: 'passed' },
    ];
    const groups = L.groupRows(rows);
    expect(groups.map((g: { label: string }) => g.label)).toEqual(['Basisfunktionen (L1)', 'Smoketest']);
    expect(groups[0].rows.map((r: { title: string }) => r.title)).toEqual(['c', 'e', 'd', 'a', 'f']);
    expect(groups[0].counts).toEqual({ failed: 1, flaky: 1, skipped: 1, passed: 2 });
  });

  test('Kernaussage: Fehlschlag, alles grün, teilweise, abgebrochen, leer', () => {
    expect(L.headline({ passed: 3, failed: 2, skipped: 1 }, 'failed')).toBe('2 von 6 Tests fehlgeschlagen');
    expect(L.headline({ passed: 4, failed: 0, skipped: 0 }, 'passed')).toBe('Alle 4 Tests bestanden');
    expect(L.headline({ passed: 1, failed: 0, skipped: 0 }, 'passed')).toBe('1 Test bestanden');
    expect(L.headline({ passed: 3, failed: 0, skipped: 2 }, 'passed')).toBe('3 von 5 Tests bestanden');
    expect(L.headline({ passed: 0, failed: 0, skipped: 0 }, 'passed')).toBe('Keine Tests ausgeführt');
    expect(L.headline({ passed: 1, failed: 0, skipped: 0 }, 'cancelled')).toBe('Lauf abgebrochen');
  });

  test('Formate: Dauer, Uhr, Größe', () => {
    expect(L.fmtDuration(420)).toBe('420 ms');
    expect(L.fmtDuration(1500)).toBe('1,5 s');
    expect(L.fmtClock(65_000)).toBe('1:05');
    expect(L.fmtSize(0)).toBe('0 B');
    expect(L.fmtSize(2048)).toBe('2,0 KB');
    expect(L.fmtSize(3 * 1024 * 1024)).toBe('3,0 MB');
  });

  test('Lauf-Label: Dateinamen ohne Endung, max. 3, Rest als Zähler', () => {
    const tests = ['a', 'b', 'c', 'd'].map((n) => ({ file: `tests/x/${n}.spec.ts` }));
    expect(L.runSelectionLabel({ originalRequest: { tests } })).toBe('a, b, c (+1)');
    expect(L.runSelectionLabel({ originalRequest: { projects: ['setup', 'unit'] } })).toBe('Alle Tests (unit)');
    expect(L.runSelectionLabel({ selection: 'alt' })).toBe('alt');
    // Testlotse: Dateien plus Projekte (kein „Alle Tests“)
    expect(L.runSelectionLabel({ originalRequest: { files: ['a.spec.ts', 'b.spec.ts'], projects: ['setup', 'chromium'] } })).toBe('a, b');
    expect(L.runAreaLabel({ originalRequest: { files: ['a.spec.ts'] } }, new Map([['a.spec.ts', 'Smoketest']]))).toBe('Smoketest');
  });

  test('Historie: Bereich statt Dateinamen, Kernaussage wie in der Detailansicht', () => {
    const map = new Map([['a.spec.ts', 'Smoketest'], ['b.spec.ts', 'Komponenten (L2)'], ['c.spec.ts', 'Integrationstest']]);
    const tests = (...f: string[]) => ({ originalRequest: { tests: f.map((file) => ({ file })) } });
    expect(L.runAreaLabel(tests('b.spec.ts', 'b.spec.ts'), map)).toBe('Komponenten (L2)');
    expect(L.runAreaLabel(tests('a.spec.ts', 'b.spec.ts'), map)).toBe('Smoketest, Komponenten (L2)');
    expect(L.runAreaLabel(tests('a.spec.ts', 'b.spec.ts', 'c.spec.ts'), map)).toBe('Smoketest, Komponenten (L2) (+1)');
    // Nicht zuordenbar (ältere Läufe, ausgeblendete Kategorien): leer, die Oberfläche nimmt dann die Dateinamen.
    expect(L.runAreaLabel(tests('unit/x.spec.ts'), map)).toBe('');
    expect(L.runAreaLabel({ originalRequest: { projects: ['unit'] } }, map)).toBe('');
    // Firefox-Lauf: Bereich ist „Firefox", nicht die Kategorie, in der die Datei zuerst steht.
    expect(L.runAreaLabel({ originalRequest: { projects: ['setup', 'firefox'], tests: [{ file: 'b.spec.ts' }] } }, map)).toBe('Firefox');
    expect(L.runHeadline({ status: 'passed', summary: { passed: 24, failed: 0, total: 24 } })).toBe('Alle 24 Tests bestanden');
    expect(L.runHeadline({ status: 'failed', summary: { passed: 3, failed: 1, total: 4 } })).toBe('1 von 4 Tests fehlgeschlagen');
    expect(L.runHeadline({ status: 'cancelled' })).toBe('Lauf abgebrochen');
  });

  test('Lauf-Einstellungen: Kurztext', () => {
    expect(L.runSettingsLabel({ headed: false })).toBe('Headless');
    expect(L.runSettingsLabel({ headed: true, slowMo: 1500, repeatEach: 3, smokeGate: true }))
      .toBe('Sichtbar, Langsam, 3×, Smoketest vorab');
    expect(L.runSettingsLabel(undefined)).toBe('');
    // Browser steht vorn, nur wenn er vom Standard abweicht.
    expect(L.runSettingsLabel({ headed: false, browser: 'Firefox' })).toBe('Firefox, Headless');
    expect(L.browserFromProjects(['setup', 'firefox'])).toBe('Firefox');
    expect(L.browserFromProjects(['chromium'])).toBe('');
    expect(L.browserFromProjects(undefined)).toBe('');
  });

  test('Historie: gruppiert nach Monat und Tag, aktueller Monat offen, Reihenfolge bleibt', () => {
    const now = new Date(2026, 10, 19, 12);
    const run = (id: string, d: Date) => ({ id, startedAt: d.toISOString() });
    const groups = L.groupRunsByMonthDay([
      run('1', new Date(2026, 10, 19, 10)),
      run('2', new Date(2026, 10, 19, 9)),
      run('3', new Date(2026, 10, 18, 9)),
      run('4', new Date(2026, 9, 30, 9)),
    ], now);
    expect(groups).toHaveLength(2);
    expect(groups[0].open).toBe(true);
    expect(groups[1].open).toBe(false);
    expect(groups[0].days.map((d: { label: string }) => d.label)).toEqual(['Heute', 'Gestern']);
    expect(groups[0].days[0].runs.map((r: { id: string }) => r.id)).toEqual(['1', '2']);
  });
});

/** Liest die Variablen eines Theme-Blocks aus tokens.css. */
function readTokens(selector: string): Record<string, string> {
  const css = readFileSync(path.join(PUBLIC, 'tokens.css'), 'utf8');
  const start = css.indexOf(selector);
  const block = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) out[m[1]] = m[2];
  return out;
}

test.describe('Design-Tokens: Kontrast (WCAG AA)', { tag: '@unit' }, () => {
  // [Vordergrund, Hintergrund, Mindestwert]. 4.5 für Text, 3 für UI-Elemente.
  const pairs: Array<[string, string, number]> = [
    ['text', 'bg', 4.5],
    ['text', 'surface', 4.5],
    ['text-muted', 'surface', 4.5],
    ['text-muted', 'bg', 4.5],
    ['text-muted', 'surface-sunken', 4.5],
    ['on-accent', 'accent', 4.5],
    ['on-accent', 'accent-hover', 4.5],
    ['accent-ink', 'surface', 4.5],
    ['accent-ink', 'accent-soft', 4.5],
    ['link', 'surface', 4.5],
    ['pass', 'pass-bg', 4.5],
    ['fail', 'fail-bg', 4.5],
    ['flaky', 'flaky-bg', 4.5],
    ['skip', 'skip-bg', 4.5],
    ['pass', 'surface', 4.5],
    ['fail', 'surface', 4.5],
    ['code-text', 'code-bg', 4.5],
    ['text-muted', 'surface-2', 4.5],
    ['accent-ink', 'surface-2', 4.5],
    ['pass', 'surface-2', 4.5],
    ['flaky', 'surface-2', 4.5],
    ['link', 'surface-2', 4.5],
    ['mark-text', 'mark-bg', 4.5],
    ['mark-border', 'surface', 3],
    ['mark-bg', 'surface', 1.2],
    ['focus', 'surface', 3],
    ['focus', 'bg', 3],
  ];
  for (const [theme, selector] of [['hell', ':root[data-theme="light"]'], ['dunkel', ':root[data-theme="dark"]']] as const) {
    test(`Theme ${theme}: Textpaare erreichen den Mindestkontrast`, () => {
      const t = readTokens(theme === 'hell' ? ':root,\n:root[data-theme="light"]' : selector);
      const failures: string[] = [];
      for (const [fg, bg, min] of pairs) {
        expect(t[fg], `Token --${fg} fehlt`).toBeTruthy();
        expect(t[bg], `Token --${bg} fehlt`).toBeTruthy();
        const ratio = L.contrastRatio(t[fg], t[bg]);
        expect(Number.isFinite(ratio), `--${fg} auf --${bg}: Farbwert nicht lesbar`).toBe(true); // NaN würde den Vergleich unten still bestehen lassen
        if (ratio < min) failures.push(`--${fg} auf --${bg}: ${ratio.toFixed(2)} (min. ${min})`);
      }
      expect(failures, failures.join('\n')).toEqual([]);
    });
  }
});

test.describe('Cockpit-Logik: Fehleranalyse', { tag: '@unit' }, () => {
  const ID = '11111111-1111-4111-8111-111111111111';

  test('Route: Lauf-ID aus dem Hash, andere Hashes ergeben nichts', () => {
    expect(L.analysisHash(ID)).toBe(`#/ergebnisse/analyse/${ID}`);
    expect(L.analysisRunFromHash(`#/ergebnisse/analyse/${ID}`)).toBe(ID);
    expect(L.analysisRunFromHash(`#/ergebnisse/analyse/${ID}/`)).toBe(ID);
    expect(L.analysisRunFromHash(`#/ergebnisse/analyse/${ID.toUpperCase()}`)).toBe(ID);
    for (const h of ['', `#/ergebnisse/analyse/${ID}?popup=1`, '#/ergebnisse', '#/ergebnisse/analyse/', '#/ergebnisse/analyse/abc', `#/werkzeuge/analyse/${ID}`, `#/ergebnisse/analyse/${ID}/x`]) {
      expect(L.analysisRunFromHash(h), h).toBe('');
    }
  });

  test('Einzelner Bildvergleich (eigenes Fenster): Hash mit Lauf-ID und Test-Schlüssel, auch mit Sonderzeichen', () => {
    const key = 'components/visual-publish.spec.ts|Gerenderte Seite "Teaser (inkl. Stage)" entspricht Baseline|chromium|';
    const hash = L.compareHash(ID, key);
    expect(hash.startsWith(`#/ergebnisse/vergleich/${ID}?item=`)).toBe(true);
    expect(hash).not.toMatch(/[ "|]/); // kodiert, kein Leerzeichen und keine Anführungszeichen im Hash
    expect(L.compareFromHash(hash)).toEqual({ runId: ID, itemKey: key });
    expect(L.compareFromHash(L.compareHash(ID.toUpperCase(), 'a|b'))).toEqual({ runId: ID, itemKey: 'a|b' });
    for (const h of ['', '#/ergebnisse', `#/ergebnisse/vergleich/${ID}`, `#/ergebnisse/vergleich/${ID}?item=`, `#/ergebnisse/analyse/${ID}`, '#/ergebnisse/vergleich/x?item=a', `#/ergebnisse/vergleich/${ID}?item=%E0%A4%A`]) {
      expect(L.compareFromHash(h), h).toBeNull();
    }
  });

  test('Prozent: ein Nachkommastelle unter 10 %, sonst ganz; sehr kleine Werte als „<0,1 %“', () => {
    expect(L.fmtPercent(0.2).replace(/\s/g, ' ')).toBe('20 %');
    expect(L.fmtPercent(0.065).replace(/\s/g, ' ')).toBe('6,5 %');
    expect(L.fmtPercent(0.02).replace(/\s/g, ' ')).toBe('2 %');
    expect(L.fmtPercent(0.0001).replace(/\s/g, ' ')).toBe('<0,1 %');
    expect(L.fmtPercent(0).replace(/\s/g, ' ')).toBe('0 %');
  });

  test('Lage: größter Streifen, leer ohne Abweichung', () => {
    expect(L.dominantBand({ top: 0.1, middle: 0.8, bottom: 0.1 })).toEqual({ band: 'middle', share: 0.8 });
    expect(L.dominantBand({ top: 0, middle: 0, bottom: 0 })).toBeNull();
    expect(L.dominantBand(undefined)).toBeNull();
  });

  test('Bildvergleich: Darstellungen hängen von den vorhandenen Bildern ab', () => {
    expect(L.compareModes({ expected: 'e', actual: 'a', diff: 'd' })).toEqual(['side', 'slider', 'fade', 'diff', 'expected', 'actual']);
    expect(L.compareModes({ actual: 'a' })).toEqual(['actual']);
    expect(L.compareModes({ expected: 'e', diff: 'd' })).toEqual(['diff', 'expected']);
    expect(L.compareModes({})).toEqual([]);
  });

  test('Zusammenfassung: zählt Fehlschläge, Gruppen und Bildvergleiche, größte Gruppe, gemeinsame Quelle', () => {
    const item = (visual: boolean) => ({ title: 't', key: 'k', visual });
    const s = L.analysisSummary({
      failed: 5,
      groups: [
        { classId: 'functional', items: [item(false)] },
        { classId: 'layout', items: [item(true), item(true), item(true)], sharedSignature: { signature: 'visual: a.spec.ts', count: 3 } },
        { classId: 'noise', items: [item(true)] },
        { classId: 'leer', items: [] },
      ],
    });
    expect(s).toEqual({
      failed: 5,
      groups: [{ classId: 'functional', count: 1 }, { classId: 'layout', count: 3 }, { classId: 'noise', count: 1 }],
      visual: 4,
      top: { classId: 'layout', count: 3 },
      shared: { n: 3, source: 'a.spec.ts', visual: true },
    });
    expect(L.analysisSummary({ failed: 1, groups: [{ classId: 'functional', items: [item(false)], sharedSignature: { signature: 'TimeoutError', count: 2 } }] }).shared)
      .toEqual({ n: 2, source: 'TimeoutError', visual: false });
    expect(L.analysisSummary(undefined)).toEqual({ failed: 0, groups: [], visual: 0, top: null, shared: null });
  });

  test('Auto-Sprung: nur bei Fehlschlag, live in Ergebnissen gestartet, ohne Blocker, Schalter an', () => {
    const ok = { status: 'failed', failed: 2, hash: '#/ergebnisse', navigated: true, blocker: null, enabled: true };
    expect(L.shouldAutoOpenAnalysis(ok)).toBe(true);
    for (const patch of [
      { enabled: false }, { navigated: false }, { blocker: 'Umgebung nicht erreichbar' }, { status: 'cancelled' }, { status: 'passed' },
      { failed: 0 }, { hash: '#/testlauf' }, { hash: `#/ergebnisse/lauf/${ID}` },
    ]) expect(L.shouldAutoOpenAnalysis({ ...ok, ...patch })).toBe(false);
  });

  test('Schalter Auto-Sprung: Standard an, nur „off“ schaltet ab', () => {
    expect(L.parseAutoAnalysis(null)).toBe(true);
    expect(L.parseAutoAnalysis('on')).toBe(true);
    expect(L.parseAutoAnalysis('Unsinn')).toBe(true);
    expect(L.parseAutoAnalysis('off')).toBe(false);
  });

  test('Sendetaste im Testlotsen: nur „enter“ und „button“ gelten, sonst nicht gewählt', () => {
    expect(L.parseChatSend('enter')).toBe('enter');
    expect(L.parseChatSend('button')).toBe('button');
    expect(L.parseChatSend(null)).toBeNull();
    expect(L.parseChatSend('Unsinn')).toBeNull();
  });

  test('Gemeinsame Quelle: technisches Präfix entfällt', () => {
    expect(L.sharedSource('visual: components/a.spec.ts')).toBe('components/a.spec.ts');
    expect(L.sharedSource('TimeoutError')).toBe('TimeoutError');
  });
});

test.describe('Cockpit-Logik: Markdown der KI-Antwort', { tag: '@unit' }, () => {
  test('Überschriften, Absätze, fett, kursiv und Code', () => {
    const html = L.renderMarkdown('## Titel\n\n**Gesamteinschätzung**\nZweite Zeile mit `code` und *kursiv*.\n\nNeuer Absatz');
    expect(html).toBe('<h4>Titel</h4><p><strong>Gesamteinschätzung</strong><br>Zweite Zeile mit <code>code</code> und <em>kursiv</em>.</p><p>Neuer Absatz</p>');
  });

  test('Listen: verschachtelt, nummeriert, Folgezeilen und Wechsel der Listenart', () => {
    const html = L.renderMarkdown('- layout (4 Tests)\n  - Ursache: **mittel**\n  - Prüfen\n    weiter unten\n- functional\n\n1. eins\n2. zwei');
    expect(html).toBe(
      '<ul><li>layout (4 Tests)<ul><li>Ursache: <strong>mittel</strong></li><li>Prüfen<br>weiter unten</li></ul></li><li>functional</li></ul>' +
      '<ol><li>eins</li><li>zwei</li></ol>');
  });

  test('Sicherheit: HTML, Skripte und Links aus der Antwort werden nie ausgeführt', () => {
    const html = L.renderMarkdown('<img src=x onerror=alert(1)> <script>alert(2)</script>\n- [klick](javascript:alert(3)) **<b>x</b>**\n# <i>h</i>');
    expect(html).not.toMatch(/<(img|script|a|b|i)[\s>]/);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('[klick](javascript:alert(3))'); // bleibt Text
  });

  test('Sonderfälle: einzelner Backtick, Sterne in Zahlen, Trennlinie, leere Eingabe', () => {
    expect(L.renderMarkdown('ein ` Backtick und 2*3*4')).toBe('<p>ein ` Backtick und 2*3*4</p>');
    expect(L.renderMarkdown('a\n\n---\n\nb')).toBe('<p>a</p><hr><p>b</p>');
    expect(L.renderMarkdown('')).toBe('');
    expect(L.renderMarkdown(null)).toBe('');
  });
});

test.describe('Cockpit-Logik: Zoom des Bildvergleichs', { tag: '@unit' }, () => {
  test('Stufen: größer und kleiner, an den Enden Halt, Werte zwischen den Stufen', () => {
    expect(L.ZOOM_STEPS).toEqual([25, 50, 75, 100, 150, 200, 300, 400]);
    expect(L.stepZoom(100, 1)).toBe(150);
    expect(L.stepZoom(100, -1)).toBe(75);
    expect(L.stepZoom(400, 1)).toBe(400);
    expect(L.stepZoom(25, -1)).toBe(25);
    expect(L.stepZoom(120, 1)).toBe(150);
    expect(L.stepZoom(120, -1)).toBe(100);
    expect(L.stepZoom(999, -1)).toBe(300);
  });
});

test.describe('Cockpit-Logik: Einstellungen (Sprache, Standardwerte)', { tag: '@unit' }, () => {
  test('Feste Sprache nur für de und en', () => {
    expect(L.fixedLang('de')).toBe('de');
    expect(L.fixedLang('en')).toBe('en');
    for (const v of ['system', '', null, 'fr', undefined]) expect(L.fixedLang(v)).toBeNull();
  });

  test('Standardwerte: Prüfung mit Rückfall auf sichere Werte', () => {
    expect(L.parseRunDefaults(null)).toEqual(L.DEFAULT_RUN_DEFAULTS);
    expect(L.parseRunDefaults({ use: 'fixed', mode: 'headed', slowMo: 1500, repeatEach: 3, smokeGate: true }))
      .toEqual({ use: 'fixed', mode: 'headed', slowMo: 1500, repeatEach: 3, smokeGate: true });
    expect(L.parseRunDefaults({ use: 'x', mode: 'x', slowMo: 999, repeatEach: 0, smokeGate: 'ja' })).toEqual(L.DEFAULT_RUN_DEFAULTS);
    expect(L.parseRunDefaults({ repeatEach: 21 }).repeatEach).toBe(1);
    expect(L.parseRunDefaults({ repeatEach: '2.7' }).repeatEach).toBe(2);
  });

  test('Standardwerte anwenden: nur bei „fixed“, Baselines-Optionen immer aus, Tempo nur bei „Sichtbar“', () => {
    const fresh = () => ({ mode: 'headed', slowMo: 3000, options: { grep: 'x', repeatEach: 5, updateSnapshots: true, smokeGate: true, baselineOther: true } });
    const a = fresh();
    expect(L.applyRunDefaults(a, L.parseRunDefaults({ use: 'last' }))).toBe(false);
    expect(a).toEqual(fresh());
    const b = fresh();
    expect(L.applyRunDefaults(b, L.parseRunDefaults({ use: 'fixed', mode: 'headless', slowMo: 1500, repeatEach: 2 }))).toBe(true);
    expect(b).toEqual({ mode: 'headless', slowMo: 0, options: { grep: 'x', repeatEach: 2, updateSnapshots: false, smokeGate: false, baselineOther: false } });
    const c = fresh();
    L.applyRunDefaults(c, L.parseRunDefaults({ use: 'fixed', mode: 'headed', slowMo: 500, smokeGate: true }));
    expect([c.mode, c.slowMo, c.options.smokeGate]).toEqual(['headed', 500, true]);
  });
});

test.describe('Cockpit-Logik: Speichern der Standardwerte nur bei Änderungen', { tag: '@unit' }, () => {
  test('Gleiche Werte sind unverändert, jede einzelne Abweichung zählt, ungültige Eingaben gelten als Standard', () => {
    const saved = { use: 'fixed', mode: 'headed', slowMo: 500, repeatEach: 2, smokeGate: true };
    expect(L.runDefaultsChanged(saved, { ...saved })).toBe(false);
    for (const change of [{ use: 'last' }, { mode: 'headless' }, { slowMo: 1500 }, { repeatEach: 3 }, { smokeGate: false }]) {
      expect(L.runDefaultsChanged(saved, { ...saved, ...change }), JSON.stringify(change)).toBe(true);
    }
    // Nichts gespeichert = Standard; ein Formular mit Standardwerten ist unverändert.
    expect(L.runDefaultsChanged(null, L.DEFAULT_RUN_DEFAULTS)).toBe(false);
    // 0 Wiederholungen werden zu 1: kein Unterschied zum Standard.
    expect(L.runDefaultsChanged(null, { ...L.DEFAULT_RUN_DEFAULTS, repeatEach: 0 })).toBe(false);
  });
});

test.describe('Neustart-Plan (rerunPlan, rerunHint)', { tag: '@unit' }, () => {
  const ENVS = [
    { id: 'dev', label: 'DEV (Entwicklung)', env: 'dev', baseUrl: 'https://dev.example' },
    { id: 'test', label: 'TEST (primär)', env: 'test', baseUrl: 'https://test.example' },
  ];
  const T1 = { file: 'a.spec.ts', line: 1, title: 'A' };
  const T2 = { file: 'a.spec.ts', line: 2, title: 'B' };
  const SET = (o = {}) => ({ headed: false, slowMo: 0, repeatEach: 1, workers: 1, smokeGate: false, updateSnapshots: false, ...o });
  const run = (o: Record<string, unknown> = {}) => ({
    id: 'r', environment: ENVS[0].label, environmentId: 'dev', settings: SET(), originalRequest: { tests: [T1], projects: ['chromium'] }, ...o,
  });

  test('einheitlich: Umgebung und Einstellungen des Originals, updateSnapshots immer false', () => {
    const p = L.rerunPlan([run({ settings: SET({ headed: true, slowMo: 500, smokeGate: true, updateSnapshots: true, baselineFrom: 'test' }) })], ENVS);
    expect(p.blocked).toBeNull();
    expect(p.request).toMatchObject({
      environment: ENVS[0], headed: true, slowMo: 500, smokeGate: true, baselineFrom: 'test', workers: 1, updateSnapshots: false,
    });
  });
  test('Zusammenführen: Tests ohne Duplikate, Projekte vereint, grep nur bei genau einem', () => {
    const a = run({ originalRequest: { tests: [T1], projects: ['chromium'], grep: 'x' } });
    const b = run({ originalRequest: { tests: [T1, T2], projects: ['smoke'] } });
    expect(L.rerunPlan([a, b], ENVS).request).toMatchObject({ tests: [T1, T2], projects: ['chromium', 'smoke'], grep: 'x' });
    const c = run({ originalRequest: { tests: [T2], grep: 'y' } });
    expect(L.rerunPlan([a, c], ENVS).request.grep).toBeUndefined();
  });
  test('uneinheitlich (Umgebung, Modus, Tempo, Smoketest, baselineFrom): mixedProfile ohne Anforderung', () => {
    const variants = [
      run({ environment: ENVS[1].label, environmentId: 'test' }),
      run({ settings: SET({ headed: true }) }),
      run({ settings: SET({ headed: true, slowMo: 500 }) }),
      run({ settings: SET({ smokeGate: true }) }),
      run({ settings: SET({ baselineFrom: 'test' }) }),
    ];
    for (const v of variants) {
      const p = L.rerunPlan([run(), v], ENVS);
      expect(p.blocked).toBe('mixedProfile');
      expect(p.request).toBeUndefined();
    }
  });
  test('baselineFrom: fehlt, leer oder gleich der eigenen Umgebung gilt als „keins" (ein Profil)', () => {
    const p = L.rerunPlan([run(), run({ settings: SET({ baselineFrom: 'dev' }) }), run({ settings: SET({ baselineFrom: '' }) })], ENVS);
    expect(p.blocked).toBeNull();
    expect(p.request.baselineFrom).toBeUndefined();
  });
  test('ohne Einstellungen: einzeln und mehrfach noSettings, gemischt mixedSettings, nie eine Anforderung', () => {
    const n = () => run({ settings: undefined });
    expect(L.rerunPlan([n()], ENVS)).toMatchObject({ blocked: 'noSettings', noSettings: 1 });
    expect(L.rerunPlan([n(), n()], ENVS)).toMatchObject({ blocked: 'noSettings', noSettings: 2 });
    expect(L.rerunPlan([n(), run()], ENVS).blocked).toBe('mixedSettings');
    for (const rs of [[n()], [n(), n()], [n(), run()]]) expect(L.rerunPlan(rs, ENVS).request).toBeUndefined();
  });
  test('Umgebung: Kennung vor Label, sonst Label, sonst übersprungen (nie eine andere Umgebung)', () => {
    expect(L.rerunPlan([run({ environmentId: 'test', environment: 'egal' })], ENVS).request.environment.id).toBe('test');
    expect(L.rerunPlan([run({ environmentId: undefined, environment: ENVS[1].label })], ENVS).request.environment.id).toBe('test');
    const gone = L.rerunPlan([run({ environmentId: 'weg', environment: 'Weg' })], ENVS);
    expect(gone).toMatchObject({ skippedNoEnv: 1, runnable: [] });
    expect(gone.request).toBeUndefined();
    // Ohne Umgebungsliste (noch nicht geladen) startet nie etwas.
    expect(L.rerunPlan([run()], []).request).toBeUndefined();
  });
  test('ohne Testauswahl: übersprungen und nicht gezählt', () => {
    const p = L.rerunPlan([run({ originalRequest: {} }), run()], ENVS);
    expect(p).toMatchObject({ skippedNoSelection: 1 });
    expect(p.runnable).toHaveLength(1);
    expect(p.request).toMatchObject({ updateSnapshots: false });
  });
  test('Hinweise: Reihenfolge Sperrgrund, ohne Umgebung, ohne Testauswahl', () => {
    const p = L.rerunPlan([run({ settings: undefined }), run({ environmentId: 'weg', environment: 'Weg' }), run({ originalRequest: {} })], ENVS);
    expect(L.rerunHint(p).map((h: { key: string }) => h.key)).toEqual(['history.rerun.noSettings', 'history.rerun.noEnv', 'history.rerun.skipped']);
    expect(L.rerunHint(L.rerunPlan([run()], ENVS))).toEqual([]);
    expect(L.rerunHint({ blocked: 'mixedProfile' })[0].key).toBe('history.rerun.mixedProfile');
  });
  test('Eigenschaft: Zufallsläufe folgen genau den Regeln, Ergebnis hängt nur von Läufen und Umgebungen ab', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let i = 0; i < 300; i++) {
      const runs = Array.from({ length: 1 + rnd(4) }, () => run({
        environmentId: ['dev', 'test', 'weg'][rnd(3)],
        environment: 'Weg',
        settings: rnd(4) === 0 ? undefined : SET({ headed: !!rnd(2), slowMo: [0, 500][rnd(2)], smokeGate: !!rnd(2), updateSnapshots: !!rnd(2), baselineFrom: ['', 'test', 'dev'][rnd(3)] }),
        originalRequest: rnd(5) === 0 ? {} : { tests: [T1] },
      }));
      const p = L.rerunPlan(runs, ENVS);
      const R = runs.filter((r) => (r.originalRequest as { tests?: unknown[] }).tests && ENVS.some((e) => e.id === r.environmentId));
      expect(p.runnable).toHaveLength(R.length);
      const noS = R.filter((r) => !r.settings).length;
      if (noS) expect(p.blocked).toBe(noS < R.length ? 'mixedSettings' : 'noSettings');
      if (p.blocked) expect(p.request).toBeUndefined();
      if (p.request) {
        expect(p.request.updateSnapshots).toBe(false);
        expect(p.request.environment.id).toBe(R[0].environmentId);
        expect(p.request.headed).toBe(!!(R[0].settings as { headed: boolean }).headed);
      }
      if (!p.blocked && R.length) expect(p.request).toMatchObject({ updateSnapshots: false });
      expect(L.rerunPlan(runs, ENVS)).toEqual(p);
    }
  });
});

test.describe('Cockpit: gemeinsame Darstellung der KI-Auswertung (evaluations.js)', { tag: '@unit' }, () => {
  const tests = [{ title: 'kurssuche: treffer', classId: 'functional', href: '#/ergebnisse/analyse/x?test=c' }];

  test('Antwort: Testnamen werden verlinkt, Markdown wird maskiert; Klasse je Ort wählbar', async () => {
    const E = await import(pathToFileURL(path.join(PUBLIC, 'js/evaluations.js')).href);
    const html = E.answerHtml('Der Test kurssuche: treffer hängt. <script>x</script>', tests);
    expect(html).toContain('<div class="ai-answer md">');
    expect(html).toContain('<a class="link test-link" href="#/ergebnisse/analyse/x?test=c">kurssuche: treffer</a>');
    expect(html).not.toContain('<script>');
    expect(E.answerHtml('x', [], 'md')).toBe('<div class="md"><p>x</p></div>');
  });

  test('Betroffene Tests: Liste mit Ursachenname, leer ohne Tests, Rest verweist auf die Fehleranalyse', async () => {
    const E = await import(pathToFileURL(path.join(PUBLIC, 'js/evaluations.js')).href);
    expect(E.affectedHtml([])).toBe('');
    const one = E.affectedHtml(tests, { moreHref: '#/x' });
    expect(one).toContain('Betroffene Tests (1)');
    expect(one).toContain('Funktionsfehler');
    const many = E.affectedHtml(Array.from({ length: 3 }, (_, i) => ({ ...tests[0], title: `t${i}` })), { moreHref: '#/x', max: 1 });
    expect(many).toContain('<a class="link" href="#/x">… und 2 weitere in der Fehleranalyse</a>');
  });
});
