import { test, expect } from '@playwright/test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildIssueText, dateText, extractProposals, fileNameFor, findDuplicates, indexWith, nextId, normalizeDraft, type IssueDraft } from '../../cockpit/analysis/issues.js';
import { findSecrets, parseIssue, type KnownIssue } from '../../cockpit/analysis/known-issues.js';

const draft = (over: Record<string, unknown> = {}) => ({
  title: 'Wall: Fehler 500', status: 'bestätigt', cause: 'bestätigt', env: 'dev', category: 'Produktbefund',
  patterns: ['wall.*500'], tests: ['Social Media Wall'], what: 'Was.', why: 'Warum.', steps: ['Schritt eins.', 'Schritt zwei.'],
  observation: 'Beobachtung.', causeText: 'Ursache.', evidence: 'Beleg.', ...over,
});

test.describe('Problem-Sammlung schreiben: Entwurf und Text', { tag: '@unit' }, () => {
  test('Der gebaute Text besteht parseIssue und enthält die Abschnitte; heute ist das Bestätigungsdatum', () => {
    const d = normalizeDraft(draft({ lastSeen: '08.12.2026' }));
    const text = buildIssueText(d, 'PB-012', '09.12.2026');
    const i = parseIssue(text);
    expect(i).toMatchObject({ id: 'PB-012', title: 'Wall: Fehler 500', env: 'dev', confirmed: '09.12.2026', lastSeen: '08.12.2026', patterns: ['wall.*500'], tests: ['Social Media Wall'], what: 'Was.', why: 'Warum.', steps: ['Schritt eins.', 'Schritt zwei.'] });
    expect(text.indexOf('## Was ist das?')).toBeLessThan(text.indexOf('## Warum?'));
    expect(text.indexOf('## Umgang')).toBeLessThan(text.indexOf('## Beobachtung'));
    expect(text).toContain('# PB-012 Wall: Fehler 500');
    expect(findSecrets(text)).toEqual([]);
  });

  for (const [name, over, msg] of [
    ['Status unbekannt', { status: 'offen' }, /status/],
    ['Kategorie unbekannt', { category: 'Sonstiges' }, /category/],
    ['Zeilenumbruch im Titel (würde den Kopf verändern)', { title: 'a\nstatus: veraltet' }, /Zeilenumbruch/],
    ['Zeilenumbruch im Muster', { patterns: ['a\nb'] }, /Zeilenumbruch/],
    ['Pipe im Titel (bricht den Index)', { title: 'a | b' }, /\|/],
    ['Überschrift im Abschnitt (bricht die Gliederung)', { why: 'x\n## Beleg\ny' }, /Überschrift/],
    ['Schritte fehlen', { steps: [] }, /steps/],
    ['zu viele Schritte', { steps: Array.from({ length: 9 }, (_, k) => `s${k}`) }, /zu viele/],
    ['Schritt mit Zeilenumbruch', { steps: ['a\nb'] }, /Zeilenumbruch/],
    ['Was ist das? fehlt', { what: '' }, /what/],
    ['zu viele Muster', { patterns: Array.from({ length: 11 }, (_, k) => `p${k}`) }, /zu viele/],
    ['Datum falsch', { lastSeen: '2026-12-09' }, /Datum/],
    ['ID falsch', { id: 'X1' }, /id/],
    ['unbekanntes Feld', { pfad: '../../x' }, /Unbekannt/],
    ['Abschnitt fehlt', { evidence: '' }, /evidence/],
  ] as [string, Record<string, unknown>, RegExp][]) {
    test(`Ablehnung: ${name}`, () => expect(() => normalizeDraft(draft(over))).toThrow(msg));
  }

  test('Der Server lehnt Einträge mit Hinweisen auf konkrete Personen oder Dienstleister ab', async () => {
    const { previewIssue } = await import('../../cockpit/analysis/issues.js');
    const dir = mkdtempSync(path.join(tmpdir(), 'probleme-person-'));
    try {
      await expect(previewIssue(dir, draft({ evidence: 'Auskunft von JET, mitgeteilt vom Kollegen' }))).rejects.toMatchObject({ code: 'issues.invalid', message: expect.stringContaining('JET, Kollegen') });
      expect((await previewIssue(dir, draft({ evidence: 'Defect-Ticket, Lauf 299d7116, vom Nutzer bestätigt' }))).mode).toBe('new');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('Dateiname nur aus ID und Titel, nie aus Rohtext (Umlaute, Pfadzeichen, Länge)', () => {
    expect(fileNameFor('PB-012', 'Wall: Fehler 500')).toBe('PB-012-wall-fehler-500.md');
    expect(fileNameFor('PB-012', 'Größe über ../../etc/passwd')).toBe('PB-012-groesse-ueber-etc-passwd.md');
    expect(fileNameFor('PB-012', '***')).toBe('PB-012-eintrag.md');
    expect(fileNameFor('PB-012', 'x'.repeat(100))).toMatch(/^PB-012-x{40}\.md$/);
  });

  test('Nächste ID folgt dem höchsten Dateinamen, Datum wird TT.MM.JJJJ', () => {
    expect(nextId([])).toBe('PB-001');
    expect(nextId(['PB-001-a.md', 'PB-009-b.md', 'PB-003-c.md'])).toBe('PB-010');
    expect(dateText(new Date(2026, 11, 9))).toBe('09.12.2026');
  });

  test('Duplikate: gleicher Titel oder gleiches Muster, der Eintrag selbst zählt nicht', () => {
    const existing = [{ id: 'PB-001', title: 'Wall: Fehler 500!', patterns: ['Andere'] }, { id: 'PB-002', title: 'Etwas', patterns: ['WALL.*500'] }, { id: 'PB-003', title: 'Nichts', patterns: [] }] as KnownIssue[];
    const d = normalizeDraft(draft()) as IssueDraft;
    expect(findDuplicates(d, existing)).toEqual(['PB-001', 'PB-002']);
    expect(findDuplicates({ ...d, id: 'PB-001' }, existing)).toEqual(['PB-002']);
  });

  test('Index: Zeile ersetzen statt doppeln, anhängen, fehlenden Index anlegen', () => {
    const d = normalizeDraft(draft()) as IssueDraft;
    const base = '# Index\n\n| ID | Titel |\n| -- | -- |\n| [PB-001](PB-001-a.md) | Alt | Funktion | alle | bestätigt |\n';
    const added = indexWith(base, d, 'PB-002', 'PB-002-wall.md');
    expect(added.split('\n').filter((l) => l.startsWith('| [PB-')).length).toBe(2);
    expect(added).toContain('| [PB-002](PB-002-wall.md) | Wall: Fehler 500 | Produktbefund | dev | bestätigt |');
    const replaced = indexWith(added, { ...d, status: 'veraltet' }, 'PB-002', 'PB-002-wall.md');
    expect(replaced.split('\n').filter((l) => l.includes('[PB-002]'))).toEqual(['| [PB-002](PB-002-wall.md) | Wall: Fehler 500 | Produktbefund | dev | veraltet |']);
    expect(indexWith('', d, 'PB-001', 'PB-001-wall.md')).toMatch(/^# Problem-Sammlung[\s\S]*\| \[PB-001\]\(PB-001-wall\.md\)/);
    expect(added.endsWith('\n')).toBe(true);
  });
});

test.describe('Problem-Sammlung: Vorschläge der Einzel-KI', { tag: '@unit' }, () => {
  const block = (o: Record<string, unknown>) => `<issue-proposal>${JSON.stringify(o)}</issue-proposal>`;
  const fresh = (over: Record<string, unknown> = {}) => ({ title: 'Neuer Fall', env: 'dev', category: 'Umgebung', patterns: ['neu \\d+'], what: 'w', why: 'y', steps: ['s'], observation: 'o', causeText: 'c', evidence: 'e', ...over });
  const withDir = async (fn: (dir: string) => Promise<void>) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'probleme-extract-'));
    writeFileSync(path.join(dir, 'PB-001-alt.md'), buildIssueText(normalizeDraft({ ...draft(), title: 'Alter Fall', patterns: ['alt \\d+'] }), 'PB-001', '09.12.2026'));
    try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
  };

  test('Gültiger Block: aus dem Text entfernt, Entwurf immer „entwurf“ und „vermutet“, auch wenn die KI etwas anderes verlangt', async () => {
    await withDir(async (dir) => {
      const out = await extractProposals(`Antwort.\n\n${block(fresh({ status: 'bestätigt', cause: 'bestätigt' }))}`, dir);
      expect(out.text).toBe('Antwort.');
      expect(out.proposals).toHaveLength(1);
      expect(out.proposals[0].draft).toMatchObject({ status: 'entwurf', cause: 'vermutet', title: 'Neuer Fall' });
      expect(out.proposals[0].preview).toMatchObject({ mode: 'new', id: 'PB-002' });
    });
  });

  test('Abgelehnt werden: Änderung mit id, ungültige Felder, Geheimnisse, ähnlicher Bestand, kaputtes JSON, zu große Blöcke; der Block verschwindet trotzdem aus dem Text', async () => {
    await withDir(async (dir) => {
      const text = ['Text A', block(fresh({ id: 'PB-001' })), block(fresh({ category: 'x' })), block(fresh({ evidence: 'Bearer abcdefgh12345' })),
        block(fresh({ title: 'Alter Fall' })), block(fresh({ patterns: ['ALT \\d+'] })), '<issue-proposal>{kaputt</issue-proposal>', 'Text B'].join('\n');
      const out = await extractProposals(text, dir, new Date(), 10);
      expect(out.proposals).toEqual([]);
      expect(out.text).toBe('Text A\n\n\nText B'.replace(/\n{3,}/g, '\n\n'));
      const big = await extractProposals(block(fresh({ observation: 'x'.repeat(13_000) })), dir);
      expect(big.proposals).toEqual([]);
    });
  });

  test('Nicht geschlossener Block wird samt Rest entfernt; mehr als drei Blöcke werden nicht geprüft', async () => {
    await withDir(async (dir) => {
      const open = await extractProposals(`Antwort.\n<issue-proposal>{"title": "x"`, dir);
      expect(open).toMatchObject({ text: 'Antwort.', proposals: [] });
      const many = await extractProposals([1, 2, 3, 4, 5].map((n) => block(fresh({ title: `Fall ${n}`, patterns: [`p${n}`] }))).join('\n'), dir);
      expect(many.proposals).toHaveLength(3);
    });
  });
});
