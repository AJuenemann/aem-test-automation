import { test, expect } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseIssue, findSecrets, findPersonHints } from '../../cockpit/analysis/known-issues.js';

const DIR = path.resolve('docs/probleme');

const BODY = '## Was ist das?\nKurz.\n\n## Warum?\nDarum.\n\n## Umgang\n- Erst das.\n- Dann das.\n\n## Beobachtung\nB.\n\n## Ursache\nU.\n\n## Beleg\nL.';
const head = (over: Record<string, string> = {}, extra = '', body = BODY) => {
  const f: Record<string, string> = {
    id: 'PB-001', titel: 'Beispiel', status: 'bestätigt', ursache: 'vermutet', umgebung: 'dev', kategorie: 'Funktion',
    bestaetigt: '09.12.2026', zuletzt_gesehen: '09.12.2026', ...over,
  };
  const lines = Object.entries(f).filter(([, v]) => v !== '').map(([k, v]) => `${k}: ${v}`);
  return `---\n${lines.join('\n')}\nmuster:\n  - Timeout \\d+ms\n  - HTTP 500\ntests:\n  - OVL-6\n${extra}---\n\n${body}`;
};

test.describe('Problem-Sammlung: Format', { tag: '@unit' }, () => {
  test('ein gültiger Eintrag wird gelesen', () => {
    const i = parseIssue(head());
    expect(i).toMatchObject({ id: 'PB-001', status: 'bestätigt', env: 'dev', patterns: ['Timeout \\d+ms', 'HTTP 500'], tests: ['OVL-6'], what: 'Kurz.', why: 'Darum.', steps: ['Erst das.', 'Dann das.'] });
  });

  for (const [name, text, msg] of [
    ['ohne Kopf', 'nur Text', /Kopf/],
    ['Status unbekannt', head({ status: 'offen' }), /status/],
    ['Umgebung unbekannt', head({ umgebung: 'prod' }), /umgebung/],
    ['ID falsch', head({ id: 'X1' }), /id/],
    ['Datum falsch', head({ bestaetigt: '2026-12-09' }), /Datum/],
    ['Titel fehlt', head({ titel: '' }), /titel/],
    ['ungültige Regex', head({}, '').replace('Timeout \\d+ms', '(offen'), /Regex/],
    ['Was ist das? fehlt', head({}, '', BODY.replace('## Was ist das?\nKurz.\n\n', '')), /Was ist das/],
    ['Warum? leer', head({}, '', BODY.replace('Darum.', '')), /Warum/],
    ['Umgang ohne Aufzählung', head({}, '', BODY.replace('- Erst das.\n- Dann das.', 'Erst das, dann das.')), /Aufzählung/],
  ] as [string, string, RegExp][]) {
    test(`Fehler: ${name}`, () => expect(() => parseIssue(text)).toThrow(msg));
  }

  test('Hinweise auf konkrete Personen oder Dienstleister werden erkannt, Rollen und neutrale Quellen nicht', () => {
    expect(findPersonHints('Laut JET und dem Kollegen, mit Andreas Jünemann')).toEqual(['JET', 'Kollegen', 'Andreas', 'Jünemann']);
    expect(findPersonHints('Der Nutzer entscheidet, Anwender sehen den Hinweis')).toEqual([]);
    expect(findPersonHints('Laut Defect-Ticket, Auskunft aus dem Betrieb, Lauf 299d7116 und Fraunhofer-Code')).toEqual([]);
  });

  test('Geheimnisse werden erkannt', () => {
    expect(findSecrets('Authorization: Bearer abcdefgh12345')).toContain('Bearer-Token');
    expect(findSecrets('password=geheim')).toContain('Passwort');
    expect(findSecrets('/Users/jemand/proj')).toContain('Home-Pfad');
    expect(findSecrets('HTTP 500 auf /bin/wcm/enterprisesearch/query')).toEqual([]);
  });
});

test.describe('Problem-Sammlung: Bestand in docs/probleme', { tag: '@unit' }, () => {
  const files = readdirSync(DIR).filter((f) => /^PB-.*\.md$/.test(f));
  const index = readFileSync(path.join(DIR, 'INDEX.md'), 'utf-8');

  test('jeder Eintrag ist gültig, die ID passt zum Dateinamen, ohne Geheimnisse', () => {
    for (const f of files) {
      const text = readFileSync(path.join(DIR, f), 'utf-8');
      let issue;
      try { issue = parseIssue(text); } catch (e) { throw new Error(`${f}: ${(e as Error).message}`); }
      expect(f.startsWith(`${issue.id}-`), `${f}: ID ${issue.id} passt nicht zum Dateinamen`).toBe(true);
      expect(findSecrets(text), `${f}: Geheimnis im Eintrag`).toEqual([]);
      expect(findPersonHints(text), `${f}: Hinweis auf Personen oder Teams, bitte neutral formulieren`).toEqual([]);
    }
  });

  test('IDs sind eindeutig', () => {
    const ids = files.map((f) => /^(PB-\d+)-/.exec(f)?.[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('INDEX.md listet genau die vorhandenen Einträge', () => {
    const listed = [...index.matchAll(/\]\((PB-[^)]+\.md)\)/g)].map((m) => m[1]).sort();
    expect(listed).toEqual([...files].sort());
  });

  test('Zeile im Index stimmt mit Titel, Status und Umgebung des Eintrags überein', () => {
    for (const f of files) {
      const i = parseIssue(readFileSync(path.join(DIR, f), 'utf-8'));
      const row = index.split('\n').find((l) => l.includes(`(${f})`)) ?? '';
      expect(row, f).toContain(i.title);
      expect(row, f).toContain(i.status);
      expect(row, f).toContain(i.env);
    }
  });
});
