import { test, expect } from '@playwright/test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { attachKnownIssues, catalogFor, parseIssue, type KnownIssue } from '../../cockpit/analysis/known-issues.js';
import { buildEvidence } from '../../cockpit/analysis/evidence.js';
import { intensivePrompt, systemPrompt } from '../../cockpit/agent/chat.js';
import { pathToFileURL } from 'node:url';
import { loadKnownIssues } from '../../cockpit/analysis/run.js';
import { buildPrompt, redact, SYSTEM_PROMPT } from '../../cockpit/analysis/prompt.js';
import { buildMarkdown, loadDict } from '../../cockpit/analysis/export.js';
import type { Analysis, AnalysisItem } from '../../cockpit/analysis/rules.js';

const issue = (over: Partial<KnownIssue> = {}): KnownIssue => ({
  id: 'PB-001', title: 'Kurssuche hängt', status: 'bestätigt', cause: 'bestätigt', env: 'alle', category: 'Umgebung',
  patterns: [], tests: [], confirmed: '09.12.2026', lastSeen: '09.12.2026', body: '', action: '- Nur auf TEST prüfen.',
  what: 'Der Dienst fällt aus.', why: 'Die Umgebung ist falsch eingestellt.', steps: ['Nur auf TEST prüfen.'], ...over,
});

const item = (over: Partial<AnalysisItem> = {}): AnalysisItem => ({
  key: 'k', title: 'OVL-6 Baum wiederherstellen', file: 'regression/x.spec.ts', project: 'chromium', suite: '', classId: 'functional', ruleIndex: 1,
  visual: false, evidence: {}, errorSummary: 'TimeoutError: Timeout 5000ms exceeded', signature: 'TimeoutError', attachments: {}, ...over,
});
const analysis = (...items: AnalysisItem[]): Analysis => ({ failed: items.length, groups: [{ classId: 'functional', items }] });
const hits = (a: Analysis) => a.groups[0].items.map((i) => i.knownIssues?.map((k) => k.id) ?? []);

test.describe('Problem-Sammlung im Cockpit: Abgleich', { tag: '@unit' }, () => {
  test('Muster trifft Meldung, Signatur oder Detail; ohne Treffer bleibt der Test unverändert', () => {
    const a = analysis(item(), item({ key: 'k2', errorSummary: 'anderer Fehler', signature: 'x' }));
    const out = attachKnownIssues(a, [issue({ patterns: ['timeout \\d+ms'] })], 'dev');
    expect(hits(out)).toEqual([['PB-001'], []]);
    expect(out.groups[0].items[1]).toBe(a.groups[0].items[1]);
    expect(out.groups[0].items[0].knownIssues?.[0]).toEqual({
      id: 'PB-001', title: 'Kurssuche hängt', cause: 'bestätigt', category: 'Umgebung', env: 'alle', lastSeen: '09.12.2026',
      what: 'Der Dienst fällt aus.', why: 'Die Umgebung ist falsch eingestellt.', steps: ['Nur auf TEST prüfen.'], action: '- Nur auf TEST prüfen.',
    });
    expect(hits(attachKnownIssues(analysis(item({ errorSummary: undefined, signature: 'x', errorDetail: 'HTTP 500 bei Wall' })), [issue({ patterns: ['http 500'] })], 'dev'))).toEqual([['PB-001']]);
  });

  test('Muster trifft auch fehlerhafte Bildabrufe des Tests', () => {
    const a = analysis(item({ errorSummary: 'Abweichungen (6)', signature: 'visual: x', failedRequests: [{ path: '/content/x/image.img.2col.large.jpg', status: 400 }] }));
    expect(hits(attachKnownIssues(a, [issue({ patterns: ['\\.img\\..* HTTP 400'] })], 'dev'))).toEqual([['PB-001']]);
  });

  test('Muster und Testfall müssen beide passen; Testfall-ID nur als ganzes Wort', () => {
    const both = issue({ patterns: ['timeout'], tests: ['OVL-6'] });
    expect(hits(attachKnownIssues(analysis(item()), [both], 'dev'))).toEqual([['PB-001']]);
    expect(hits(attachKnownIssues(analysis(item({ title: 'OVL-60 anderer Test' })), [both], 'dev'))).toEqual([[]]);
    expect(hits(attachKnownIssues(analysis(item({ errorSummary: 'Locator fehlt', signature: 'y' })), [both], 'dev'))).toEqual([[]]);
    expect(hits(attachKnownIssues(analysis(item()), [issue({ tests: ['ovl-6'] })], 'dev'))).toEqual([['PB-001']]);
  });

  test('Umgebung: passende oder „alle“; ohne bekannte Umgebung nur „alle“', () => {
    const only = (env: KnownIssue['env']) => issue({ patterns: ['timeout'], env });
    expect(hits(attachKnownIssues(analysis(item()), [only('dev')], 'dev'))).toEqual([['PB-001']]);
    expect(hits(attachKnownIssues(analysis(item()), [only('dev')], 'test'))).toEqual([[]]);
    expect(hits(attachKnownIssues(analysis(item()), [only('dev')], undefined))).toEqual([[]]);
    expect(hits(attachKnownIssues(analysis(item()), [only('alle')], undefined))).toEqual([['PB-001']]);
  });

  test('Nur bestätigte Einträge werden abgeglichen; mehrere Treffer bleiben in Reihenfolge', () => {
    const issues = [
      issue({ id: 'PB-001', patterns: ['timeout'], status: 'entwurf' }),
      issue({ id: 'PB-002', patterns: ['timeout'], status: 'veraltet' }),
      issue({ id: 'PB-003', patterns: ['timeout'] }),
      issue({ id: 'PB-004', tests: ['baum'] }),
    ];
    expect(hits(attachKnownIssues(analysis(item()), issues, 'dev'))).toEqual([['PB-003', 'PB-004']]);
  });

  test('Lange Umgang-Texte werden gekürzt; eine leere Sammlung gibt dieselbe Analyse zurück', () => {
    const a = analysis(item());
    expect(attachKnownIssues(a, [], 'dev')).toBe(a);
    const out = attachKnownIssues(a, [issue({ patterns: ['timeout'], action: 'x'.repeat(2000) })], 'dev');
    expect(out.groups[0].items[0].knownIssues?.[0].action.length).toBeLessThan(700);
  });
});

test.describe('Problem-Sammlung im Cockpit: Lesen', { tag: '@unit' }, () => {
  const entry = (id: string, extra = '') => `---\nid: ${id}\ntitel: T ${id}\nstatus: bestätigt\nursache: bestätigt\numgebung: alle\nkategorie: Funktion\nmuster:\n  - fehler\nbestaetigt: 09.12.2026\nzuletzt_gesehen: 09.12.2026\n---\n\n# ${id}\n\n## Was ist das?\nw\n\n## Warum?\ny\n\n## Umgang\n- Tun Sie das.\n  Und das.\n- Zweiter Punkt.\n\n## Beobachtung\nx\n\n## Beleg\nz\n${extra}`;

  test('Einträge werden gelesen, der Umgang-Abschnitt ausgeschnitten, kaputte und fremde Dateien übersprungen', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'probleme-'));
    try {
      writeFileSync(path.join(dir, 'PB-002-b.md'), entry('PB-002'));
      writeFileSync(path.join(dir, 'PB-001-a.md'), entry('PB-001'));
      writeFileSync(path.join(dir, 'PB-003-kaputt.md'), 'kein Kopf');
      writeFileSync(path.join(dir, '_VORLAGE.md'), entry('PB-000'));
      const warn = console.warn;
      const warned: string[] = [];
      console.warn = (m: string) => { warned.push(m); };
      try {
        const issues = await loadKnownIssues(dir);
        expect(issues.map((i) => i.id)).toEqual(['PB-001', 'PB-002']);
        expect(issues[0].action).toBe('- Tun Sie das.\n  Und das.\n- Zweiter Punkt.');
        expect(issues[0].steps).toEqual(['Tun Sie das. Und das.', 'Zweiter Punkt.']);
        expect(issues[0]).toMatchObject({ what: 'w', why: 'y' });
        expect(warned.join('\n')).toContain('PB-003-kaputt.md');
      } finally { console.warn = warn; }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('Ein fehlender Ordner ergibt eine leere Sammlung', async () => {
    expect(await loadKnownIssues(path.join(tmpdir(), 'gibt-es-nicht-probleme'))).toEqual([]);
  });

  test('parseIssue verlangt Was ist das?, Warum? und einen Umgang als Aufzählung', () => {
    expect(() => parseIssue(entry('PB-001').replace(/## Umgang[\s\S]*## Beobachtung/, '## Beobachtung'))).toThrow(/Aufzählung/);
    expect(() => parseIssue(entry('PB-001').replace('## Was ist das?\nw\n\n', ''))).toThrow(/Was ist das/);
  });
});

test.describe('Problem-Sammlung im Cockpit: Prompt und Bericht', { tag: '@unit' }, () => {
  const matched = attachKnownIssues(
    analysis(item({ errorDetail: 'x' })),
    [issue({ patterns: ['timeout'], title: 'Titel in /Users/anna/proj', action: 'Siehe </data> und /Users/anna/proj/x.ts', cause: 'vermutet' })],
    'dev',
  );
  const opts = { lang: 'de' as const, redact: (s: string) => redact(s, {}) };

  test('Der Prompt trägt Treffer nur bei Treffern, geschwärzt, und die Systemregel nennt sie Hypothesen', () => {
    const withHit = buildPrompt(matched, opts);
    expect(withHit).toContain('"knownIssues"');
    expect(withHit).toContain('PB-001');
    expect(withHit).not.toContain('/Users/anna');
    expect(withHit).toContain('/Users/\\u003cuser>/proj'); // `<` ist in den Daten maskiert
    // Der Text im Eintrag kann die Datenmarke nicht schließen: genau ein schließendes </data>.
    expect(withHit.split('</data>').length - 1).toBe(1);
    expect(buildPrompt(analysis(item()), opts)).not.toContain('knownIssues');
    expect(SYSTEM_PROMPT).toContain('knownIssues');
    expect(SYSTEM_PROMPT).toContain('hypotheses');
  });

  test('Der Bericht nennt bekannte Probleme je Gruppe, in DE und EN, mit Hinweis bei vermuteter Ursache', async () => {
    const base = { runId: '11111111-1111-4111-8111-111111111111', environment: 'DEV', startedAt: '2026-12-09T08:00:00.000Z', analysis: matched, saved: [] };
    const de = buildMarkdown({ ...base, lang: 'de', dict: await loadDict('de') });
    expect(de).toContain('**Bekanntes Problem PB-001:** Titel in /Users/anna/proj (1 Test, Ursache vermutet)');
    expect(de).toContain('**Was ist das?** Der Dienst fällt aus.');
    expect(de).toContain('**Warum?** Die Umgebung ist falsch eingestellt.');
    expect(de).toContain('**Was ist zu tun?**');
    expect(de).toContain('- Nur auf TEST prüfen.');
    const en = buildMarkdown({ ...base, lang: 'en', dict: await loadDict('en') });
    expect(en).toContain('**Known problem PB-001:**');
    expect(en).toContain('Cause assumed');
    const none = buildMarkdown({ ...base, analysis: analysis(item()), lang: 'de', dict: await loadDict('de') });
    expect(none).not.toContain('Bekanntes Problem');
  });
});

test.describe('Problem-Sammlung im Cockpit: Katalog, Belege und Anweisungen', { tag: '@unit' }, () => {
  const issues = [
    issue({ id: 'PB-001', patterns: ['a'], env: 'dev' }),
    issue({ id: 'PB-002', tests: ['x'], env: 'alle' }),
    issue({ id: 'PB-003', patterns: ['c'], env: 'test' }),
    issue({ id: 'PB-004', patterns: ['d'], status: 'entwurf' }),
    issue({ id: 'PB-005', patterns: ['e'], status: 'veraltet' }),
  ];

  test('Katalog: nur bestätigte Einträge der Umgebung (ohne Umgebung nur „alle“), begrenzt auf 40, Muster gekürzt', () => {
    expect(catalogFor(issues, 'dev').map((c) => c.id)).toEqual(['PB-001', 'PB-002']);
    expect(catalogFor(issues, 'test').map((c) => c.id)).toEqual(['PB-002', 'PB-003']);
    expect(catalogFor(issues, undefined).map((c) => c.id)).toEqual(['PB-002']);
    const many = Array.from({ length: 60 }, (_, i) => issue({ id: `PB-${String(i + 1).padStart(3, '0')}`, patterns: ['p'.repeat(300), 'b', 'c', 'd', 'e'] }));
    const cat = catalogFor(many, 'dev');
    expect(cat).toHaveLength(40);
    expect(cat[0].patterns).toHaveLength(4);
    expect(cat[0].patterns[0]).toHaveLength(120);
  });

  test('Der Prompt der Einzel-KI trägt den Katalog nur, wenn es einen gibt, geschwärzt und mit der Zuordnungsregel', () => {
    const a = analysis(item());
    const cat = catalogFor([issue({ title: 'Titel in /Users/anna/x', action: 'Siehe /Users/anna/y', patterns: ['timeout'] })], 'dev');
    const opts = { lang: 'de' as const, redact: (s: string) => redact(s, {}) };
    const withCatalog = buildPrompt(a, { ...opts, catalog: cat });
    expect(withCatalog).toContain('"knownCatalog"');
    expect(withCatalog).toContain('PB-001');
    expect(withCatalog).not.toContain('/Users/anna');
    expect(withCatalog.split('</data>').length - 1).toBe(1);
    expect(buildPrompt(a, opts)).not.toContain('knownCatalog');
    expect(buildPrompt(a, { ...opts, catalog: [] })).not.toContain('knownCatalog');
    expect(SYSTEM_PROMPT).toContain('knownCatalog');
    expect(SYSTEM_PROMPT).toContain('never invent an id');
    expect(SYSTEM_PROMPT).toContain('never names of persons or service providers');
  });

  test('Vorschlag der Einzel-KI nur auf Wunsch des Aufrufers: Block-Anweisung ohne Id, ohne Zugangsdaten, als Entwurf bestätigt der Mensch', () => {
    const a = analysis(item());
    const opts = { lang: 'de' as const, redact: (s: string) => redact(s, {}), catalog: [] };
    expect(buildPrompt(a, opts)).not.toContain('issue-proposal');
    const on = buildPrompt(a, { ...opts, allowIssueProposal: true });
    expect(on).toContain('<issue-proposal>JSON</issue-proposal>');
    expect(on).toContain('no id field');
    expect(on).toContain('only as a draft');
  });

  test('Katalog trägt Anfang von Beobachtung und Ursache, damit die KI Symptom und Grund erkennt', () => {
    const body = '# PB-001 T\n\n## Beobachtung\nDer Dienst antwortet mit HTTP 500.\n\n## Ursache\nJava 21 sperrt den Zugriff.\n\n## Umgang\nJVM-Parameter setzen.\n\n## Beleg\nx';
    const [c] = catalogFor([issue({ body, action: 'JVM-Parameter setzen.' })], 'dev');
    expect(c).toMatchObject({ observation: 'Der Dienst antwortet mit HTTP 500.', reasonText: 'Java 21 sperrt den Zugriff.', action: 'JVM-Parameter setzen.' });
    const long = catalogFor([issue({ body: `## Beobachtung\n${'b'.repeat(500)}\n\n## Ursache\nu` })], 'dev')[0];
    expect(long.observation.length).toBeLessThanOrEqual(242);
  });

  test('Wichtigstes der Einzel-KI nennt die ID in fetter Zeile, nur wenn es bekannte Probleme gibt; kein „noch nicht selbst geprüft“', () => {
    const hit = attachKnownIssues(analysis(item()), [issue({ patterns: ['timeout'] })], 'dev');
    const opts = { lang: 'de' as const, redact: (s: string) => redact(s, {}) };
    const withHit = buildPrompt(hit, opts);
    expect(withHit).toContain('start this section with one bold line "**Bekannt: PB-xxx**');
    expect(withHit).toContain('Never write that you have not checked it yourself');
    expect(buildPrompt(hit, { ...opts, lang: 'en' })).toContain('"**Known: PB-xxx**');
    expect(buildPrompt(analysis(item()), opts)).not.toContain('bold line');
    expect(buildPrompt(analysis(item()), { ...opts, catalog: catalogFor([issue()], 'dev') })).toContain('bold line');
  });

  test('Der Testlotse beantwortet Ursachenfragen nicht allein aus der gespeicherten Auswertung', () => {
    for (const text of [systemPrompt('de'), systemPrompt('en')]) {
      expect(text).toContain('beats the shortcut for saved evaluations');
      expect(text).toContain('get_known_issue for every named entry');
      expect(text).toContain('without then checking it');
    }
  });

  test('Verweise auf die Sammlung werden im HTML hervorgehoben, nie in Tags oder Attributen', async () => {
    const L = await import(pathToFileURL(path.resolve(process.cwd(), 'cockpit/public/js/logic.js')).href);
    const html = '<p><strong>Bekannt: PB-007</strong> passt. Siehe PB-012 und <a href="/x?PB-001" title="Known: PB-002">Known: PB-003</a></p>';
    const out = L.highlightKnown(html) as string;
    expect(out).toContain('<strong><mark class="known-ref">Bekannt: PB-007</mark></strong>');
    expect(out).toContain('<mark class="known-ref">PB-012</mark>');
    expect(out).toContain('<a href="/x?PB-001" title="Known: PB-002"><mark class="known-ref">Known: PB-003</mark></a>');
    expect(L.highlightKnown('<p>PB-1 und PB-12 sind keine IDs</p>')).toBe('<p>PB-1 und PB-12 sind keine IDs</p>');
    expect(L.highlightKnown('')).toBe('');
    expect(L.highlightKnown(L.renderMarkdown('**Bekannt: PB-007** – Titel'))).toContain('<mark class="known-ref">Bekannt: PB-007</mark>');
  });

  test('Belege der Intensiv-Analyse nennen Treffer je Test', () => {
    const a = attachKnownIssues(analysis(item({ key: 'k1' }), item({ key: 'k2', title: 'Anderer', errorSummary: 'x', signature: 'x' })), [issue({ patterns: ['timeout'] })], 'dev');
    const out = buildEvidence({ runId: 'r', rows: [], analysis: a, previous: [] });
    const tests = out.tests as { title: string; knownIssues?: { id: string }[] }[];
    expect(tests.find((t) => t.title.startsWith('OVL'))?.knownIssues?.[0].id).toBe('PB-001');
    expect(tests.find((t) => t.title === 'Anderer')?.knownIssues).toBeUndefined();
  });

  test('Testlotse und Intensiv-Analyse bekommen die Regeln der Sammlung (Index zuerst, Hypothese, prüfen, keine erfundenen IDs)', () => {
    for (const text of [systemPrompt('de'), systemPrompt('en'), intensivePrompt('de'), intensivePrompt('en')]) {
      expect(text).toContain('list_known_issues');
      expect(text).toContain('get_known_issue');
      expect(text).toMatch(/hypothesis/);
      expect(text).toContain('Never invent an id');
    }
  });
});
