/**
 * Problem-Sammlung: Einträge aus `docs/probleme/PB-*.md` lesen und prüfen. Reines Modul: kein I/O, unit-testbar.
 *
 * Ein Eintrag beginnt mit einem Kopf zwischen `---` (einfaches YAML-Subset: `schluessel: wert` oder
 * `schluessel:` gefolgt von `  - wert`-Zeilen, Werte roh, ohne Anführungszeichen). Danach folgt freier Text.
 * Das Cockpit liest die Einträge nur, es schreibt nie.
 */

import type { Analysis, AnalysisItem, KnownIssueRef } from './rules.js';

export const ISSUE_STATUS = ['bestätigt', 'entwurf', 'veraltet'] as const;
export const ISSUE_CAUSE = ['bestätigt', 'vermutet'] as const;
export const ISSUE_ENV = ['dev', 'test', 'alle'] as const;
export const ISSUE_CATEGORY = ['Layout', 'Umgebung', 'Rauschen', 'fehlende Baseline', 'Funktion', 'Produktbefund'] as const;

export type IssueStatus = (typeof ISSUE_STATUS)[number];
export type IssueCause = (typeof ISSUE_CAUSE)[number];
export type IssueEnv = (typeof ISSUE_ENV)[number];

export interface KnownIssue {
  id: string;
  title: string;
  status: IssueStatus;
  cause: IssueCause;
  env: IssueEnv;
  category: string;
  /** Regex (Groß-/Kleinschreibung egal) gegen Signatur, Meldung, Detail und fehlerhafte Bildabrufe (`<Pfad> HTTP <Status>`) eines Tests. */
  patterns: string[];
  /** Fragmente des Testtitels (ganze Wörter; eine Testfall-ID nur, wenn sie im Titel steht). */
  tests: string[];
  /** Datum der Bestätigung (TT.MM.JJJJ). */
  confirmed: string;
  /** Datum des letzten Auftretens (TT.MM.JJJJ). */
  lastSeen: string;
  /** Text nach dem Kopf (Beobachtung, Ursache, Umgang, Beleg). */
  body: string;
  /** Abschnitt „Umgang“ aus dem Text (Aufzählung als Rohtext). */
  action: string;
  /** Kurz und in einfacher Sprache: „Was ist das?“ und „Warum?“ (für Manager und Redakteure). */
  what: string;
  why: string;
  /** Schritte aus dem Abschnitt „Umgang“ (eine Aufzählung, mindestens ein Punkt). */
  steps: string[];
}

const DATE = /^\d{2}\.\d{2}\.\d{4}$/;
const ID = /^PB-\d{3,}$/;

/** Liest den Kopf als Schlüssel → Text oder Liste. Wirft bei fehlendem oder kaputtem Kopf. */
function readHeader(text: string): { head: Record<string, string | string[]>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(text.trim());
  if (!m) throw new Error('Kopf zwischen --- fehlt');
  const head: Record<string, string | string[]> = {};
  let listKey: string | undefined;
  for (const raw of m[1].split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const item = /^\s+-\s+(.*)$/.exec(raw);
    if (item) {
      if (!listKey) throw new Error(`Listenpunkt ohne Schlüssel: ${raw.trim()}`);
      (head[listKey] as string[]).push(item[1].trim());
      continue;
    }
    const kv = /^([a-zA-Z_]+):\s*(.*)$/.exec(raw);
    if (!kv) throw new Error(`Zeile im Kopf nicht lesbar: ${raw.trim()}`);
    if (kv[1] in head) throw new Error(`Schlüssel doppelt: ${kv[1]}`);
    if (kv[2] === '') { head[kv[1]] = []; listKey = kv[1]; } else { head[kv[1]] = kv[2].trim(); listKey = undefined; }
  }
  return { head, body: (m[2] ?? '').trim() };
}

function one<T extends string>(head: Record<string, string | string[]>, key: string, allowed?: readonly T[]): T {
  const v = head[key];
  if (typeof v !== 'string' || !v) throw new Error(`Feld fehlt: ${key}`);
  if (allowed && !allowed.includes(v as T)) throw new Error(`Feld ${key}: „${v}“ ist nicht erlaubt (${allowed.join(', ')})`);
  return v as T;
}

function list(head: Record<string, string | string[]>, key: string): string[] {
  const v = head[key];
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new Error(`Feld ${key} muss eine Liste sein`);
  return v.filter(Boolean);
}

/** Prüft und liest einen Eintrag. Wirft mit verständlicher Meldung (ohne Dateiname, den ergänzt der Aufrufer). */
export function parseIssue(text: string): KnownIssue {
  const { head, body } = readHeader(text);
  const id = one(head, 'id');
  if (!ID.test(id)) throw new Error(`Feld id: „${id}“ passt nicht zu PB-001`);
  const confirmed = one(head, 'bestaetigt');
  const lastSeen = one(head, 'zuletzt_gesehen');
  for (const [k, v] of [['bestaetigt', confirmed], ['zuletzt_gesehen', lastSeen]]) {
    if (!DATE.test(v)) throw new Error(`Feld ${k}: „${v}“ ist kein Datum (TT.MM.JJJJ)`);
  }
  const patterns = list(head, 'muster');
  for (const p of patterns) {
    try { new RegExp(p, 'i'); } catch { throw new Error(`Feld muster: ungültige Regex „${p}“`); }
  }
  const tests = list(head, 'tests');
  if (!patterns.length && !tests.length) throw new Error('Mindestens ein muster oder tests nötig');
  const what = section(body, 'Was ist das?');
  const why = section(body, 'Warum?');
  const action = section(body, 'Umgang');
  const steps = bullets(action);
  if (!what) throw new Error('Abschnitt "## Was ist das?" fehlt oder ist leer');
  if (!why) throw new Error('Abschnitt "## Warum?" fehlt oder ist leer');
  if (!steps.length) throw new Error('Abschnitt "## Umgang" braucht eine Aufzählung (Zeilen mit "- ")');
  return {
    id,
    title: one(head, 'titel'),
    status: one(head, 'status', ISSUE_STATUS),
    cause: one(head, 'ursache', ISSUE_CAUSE),
    env: one(head, 'umgebung', ISSUE_ENV),
    category: one(head, 'kategorie', ISSUE_CATEGORY),
    patterns,
    tests,
    confirmed,
    lastSeen,
    body,
    action,
    what,
    why,
    steps,
  };
}

/** Punkte einer Aufzählung (`- Text`); eingerückte Folgezeilen gehören zum Punkt davor. */
export function bullets(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*[-*]\s+(.*)$/.exec(line);
    if (m) out.push(m[1].trim());
    else if (line.trim() && out.length) out[out.length - 1] += ` ${line.trim()}`;
  }
  return out.filter(Boolean);
}

/** Text unter `## <name>` bis zur nächsten `## `-Überschrift. */
function section(body: string, name: string): string {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim().toLowerCase() === `## ${name}`.toLowerCase());
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##\s/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
}

const MATCH_TEXT_MAX = 4000;
const ACTION_MAX = 600;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Fragment (Testfall-ID oder Titelteil) als ganzes Wort im Text, ohne Groß-/Kleinschreibung (`OVL-6` trifft nicht `OVL-60`). */
const hasFragment = (text: string, fragment: string) => new RegExp(`(?<![\\w])${escapeRe(fragment)}(?![\\w])`, 'i').test(text);

/** Gilt der Eintrag für diesen Test? Alle genannten Bedingungen müssen passen: Muster UND Testfall UND Umgebung. */
function matches(issue: KnownIssue, item: AnalysisItem, env: string | undefined): boolean {
  if (issue.status !== 'bestätigt') return false;
  // Ohne bekannte Umgebung (alte Läufe) zählen nur Einträge für alle.
  if (issue.env !== 'alle' && issue.env !== env) return false;
  const requests = (item.failedRequests ?? []).map((r) => `${r.path} HTTP ${r.status}`);
  const text = [item.signature, item.errorSummary, item.errorDetail, ...requests].filter(Boolean).join('\n').slice(0, MATCH_TEXT_MAX);
  if (issue.patterns.length && !issue.patterns.some((p) => new RegExp(p, 'i').test(text))) return false;
  const name = `${item.title} ${item.titleEn ?? ''}`;
  if (issue.tests.length && !issue.tests.some((t) => hasFragment(name, t))) return false;
  return true;
}

/** Kompakter Eintrag der Sammlung für den Prompt der Einzel-KI (ohne Fließtext). */
export interface CatalogEntry {
  id: string;
  title: string;
  category: string;
  cause: string;
  patterns: string[];
  tests: string[];
  /** Anfang der Abschnitte „Beobachtung“ und „Ursache“, damit die KI Symptom und Grund erkennt. */
  observation: string;
  reasonText: string;
  action: string;
}

const CATALOG_MAX = 40;
const clipText = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)} …` : s);

/** Bestätigte Einträge für diese Umgebung (ohne Umgebung nur „alle“), höchstens 40, gekürzt. */
export function catalogFor(issues: KnownIssue[], env: string | undefined): CatalogEntry[] {
  return issues
    .filter((i) => i.status === 'bestätigt' && (i.env === 'alle' || i.env === env))
    .slice(0, CATALOG_MAX)
    .map((i) => ({
      id: i.id, title: i.title, category: i.category, cause: i.cause,
      patterns: i.patterns.slice(0, 4).map((p) => p.slice(0, 120)),
      tests: i.tests.slice(0, 4).map((t) => t.slice(0, 120)),
      observation: clipText(section(i.body, 'Beobachtung'), 240),
      reasonText: clipText(section(i.body, 'Ursache'), 240),
      action: clipText(i.action, 240),
    }));
}

/** Ergänzt jeden Test um passende bekannte Probleme (`knownIssues`). Ändert nichts, wenn nichts passt. */
export function attachKnownIssues(analysis: Analysis, issues: KnownIssue[], env: string | undefined): Analysis {
  if (!issues.length) return analysis;
  return {
    ...analysis,
    groups: analysis.groups.map((g) => ({
      ...g,
      items: g.items.map((item) => {
        const hits: KnownIssueRef[] = issues.filter((i) => matches(i, item, env)).map((i) => ({
          id: i.id, title: i.title, cause: i.cause, category: i.category, env: i.env, lastSeen: i.lastSeen,
          what: i.what, why: i.why, steps: i.steps,
          action: i.action.length > ACTION_MAX ? `${i.action.slice(0, ACTION_MAX)} …` : i.action,
        }));
        return hits.length ? { ...item, knownIssues: hits } : item;
      }),
    })),
  };
}

/** Treffer für offensichtliche Geheimnisse in einem Text (Zugangsdaten gehören nie in einen Eintrag). */
export function findSecrets(text: string): string[] {
  const rules: [string, RegExp][] = [
    ['Bearer-Token', /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/],
    ['Passwort', /\b(password|passwort|passwd|pwd)\s*[:=]\s*\S+/i],
    ['API-Schlüssel', /\b(api[_-]?key|secret|token)\s*[:=]\s*[A-Za-z0-9._~+/=-]{8,}/i],
    ['Zugangsdaten in Adresse', /https?:\/\/[^\s/@:]+:[^\s/@]+@/],
    ['Home-Pfad', /\/Users\/[^/\s<]+/],
  ];
  return rules.filter(([, re]) => re.test(text)).map(([name]) => name);
}

/**
 * Hinweise auf konkrete Personen oder Dienstleister (Namen, „Kollege“, JET). Rollenbegriffe wie „Nutzer“ oder „Anwender“ sind erlaubt.
 * Einträge nennen Quellen neutral („Defect-Ticket“, „Lauf …“, „Auskunft aus dem Betrieb“), damit die Sammlung nicht an Personen hängt.
 * Die Liste ist fest: Ein neuer Name wird nicht erkannt und muss hier ergänzt werden. Liefert die gefundenen Wörter.
 */
export function findPersonHints(text: string): string[] {
  const found = text.match(/\b(JET|Andreas|Jünemann|Kolleg\w*)\b/gi) ?? [];
  return [...new Set(found.map((w) => w.trim()))];
}
