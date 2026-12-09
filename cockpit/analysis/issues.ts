/**
 * Problem-Sammlung: Eintrag aus einem strukturierten Entwurf bauen, prüfen und in `docs/probleme` schreiben.
 *
 * Geschrieben wird nur auf Klick des Nutzers (Endpunkt `POST /api/issues`), nie durch den Agenten. Der Entwurf kommt als
 * Struktur: Der Server baut Dateiname und Text selbst (Pfad nie aus der Eingabe), vergibt die ID, prüft mit `parseIssue` und
 * `findSecrets`, sucht Duplikate und schreibt erst den Eintrag, dann die Zeile in `INDEX.md` (bei Fehler Rückbau).
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ISSUE_CATEGORY, ISSUE_CAUSE, ISSUE_ENV, ISSUE_STATUS, findPersonHints, findSecrets, parseIssue, type KnownIssue } from './known-issues.js';
import { loadKnownIssues } from './run.js';

export class IssueError extends Error {
  constructor(readonly code: string, message: string, readonly params: Record<string, string | number> = {}) {
    super(message);
  }
}

export interface IssueDraft {
  /** Nur bei einer Änderung: ID des bestehenden Eintrags. Fehlt sie, entsteht ein neuer Eintrag. */
  id?: string;
  title: string;
  status: KnownIssue['status'];
  cause: KnownIssue['cause'];
  env: KnownIssue['env'];
  category: string;
  patterns: string[];
  tests: string[];
  /** TT.MM.JJJJ, Standard: heute. */
  lastSeen?: string;
  /** Kurz und in einfacher Sprache für Manager und Redakteure: „Was ist das?“ und „Warum?“. */
  what: string;
  why: string;
  /** Schritte (Umgang), jeder Punkt eine Zeile. */
  steps: string[];
  observation: string;
  causeText: string;
  evidence: string;
}

export interface IssuePreview {
  mode: 'new' | 'update';
  id: string;
  file: string;
  /** Fertiger Dateitext. */
  text: string;
  /** Bisheriger Text bei einer Änderung. */
  before?: string;
  /** IDs bestehender Einträge mit gleichem Titel oder gleichem Muster (bei neuen Einträgen). */
  duplicates: string[];
}

const DATE = /^\d{2}\.\d{2}\.\d{4}$/;
const ID = /^PB-\d{3,}$/;
const MAX = { title: 160, pattern: 200, section: 4000, short: 800, step: 600, steps: 8, items: 10 };

const bad = (message: string, params: Record<string, string | number> = {}) => new IssueError('issues.invalid', message, params);

function oneLine(v: unknown, field: string, max: number): string {
  if (typeof v !== 'string' || !v.trim()) throw bad(`Feld ${field} fehlt.`, { field });
  const s = v.trim();
  if (/[\r\n]/.test(s)) throw bad(`Feld ${field} darf keinen Zeilenumbruch enthalten.`, { field });
  if (s.length > max) throw bad(`Feld ${field} ist zu lang (höchstens ${max} Zeichen).`, { field, max });
  return s;
}

function block(v: unknown, field: string, max: number = MAX.section): string {
  if (typeof v !== 'string' || !v.trim()) throw bad(`Feld ${field} fehlt.`, { field });
  const s = v.trim().replace(/\r\n/g, '\n');
  if (s.length > max) throw bad(`Feld ${field} ist zu lang (höchstens ${max} Zeichen).`, { field, max });
  // Eine Überschrift der zweiten Ebene würde die Abschnitte des Eintrags durcheinanderbringen.
  if (/^##\s/m.test(s)) throw bad(`Feld ${field} darf keine Überschrift „## “ enthalten.`, { field });
  return s;
}

function list(v: unknown, field: string, max: number): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw bad(`Feld ${field} muss eine Liste sein.`, { field });
  if (v.length > MAX.items) throw bad(`Feld ${field} hat zu viele Einträge (höchstens ${MAX.items}).`, { field, max: MAX.items });
  return v.map((x, i) => oneLine(x, `${field}[${i + 1}]`, max));
}

/** Schritte: 1 bis 8 einzeilige Punkte, ein führendes „- “ wird entfernt. */
function steps(v: unknown): string[] {
  if (!Array.isArray(v) || !v.length) throw bad('Feld steps braucht mindestens einen Schritt (Liste).', { field: 'steps' });
  if (v.length > MAX.steps) throw bad(`Feld steps hat zu viele Schritte (höchstens ${MAX.steps}).`, { field: 'steps', max: MAX.steps });
  return v.map((x, i) => oneLine(typeof x === 'string' ? x.replace(/^\s*[-*]\s+/, '') : x, `steps[${i + 1}]`, MAX.step));
}

/** Prüft die Form eines Entwurfs (Typen, Längen, Zeilenumbrüche). Die inhaltliche Prüfung macht danach `parseIssue`. */
export function normalizeDraft(raw: unknown): IssueDraft {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('Der Entwurf fehlt.');
  const r = raw as Record<string, unknown>;
  const known = new Set(['id', 'title', 'status', 'cause', 'env', 'category', 'patterns', 'tests', 'lastSeen', 'what', 'why', 'steps', 'observation', 'causeText', 'evidence']);
  for (const k of Object.keys(r)) if (!known.has(k)) throw bad(`Unbekanntes Feld: ${k}.`, { field: k });
  const pick = <T extends string>(v: unknown, field: string, allowed: readonly T[]): T => {
    if (typeof v !== 'string' || !allowed.includes(v as T)) throw bad(`Feld ${field}: erlaubt sind ${allowed.join(', ')}.`, { field });
    return v as T;
  };
  const title = oneLine(r.title, 'title', MAX.title);
  if (title.includes('|')) throw bad('Feld title darf kein „|“ enthalten (Tabelle im Index).', { field: 'title' });
  let id: string | undefined;
  if (r.id !== undefined) {
    if (typeof r.id !== 'string' || !ID.test(r.id)) throw bad('Feld id passt nicht zu PB-001.', { field: 'id' });
    id = r.id;
  }
  let lastSeen: string | undefined;
  if (r.lastSeen !== undefined) {
    if (typeof r.lastSeen !== 'string' || !DATE.test(r.lastSeen)) throw bad('Feld lastSeen ist kein Datum (TT.MM.JJJJ).', { field: 'lastSeen' });
    lastSeen = r.lastSeen;
  }
  return {
    ...(id ? { id } : {}),
    title,
    status: pick(r.status, 'status', ISSUE_STATUS),
    cause: pick(r.cause, 'cause', ISSUE_CAUSE),
    env: pick(r.env, 'env', ISSUE_ENV),
    category: pick(r.category, 'category', ISSUE_CATEGORY),
    patterns: list(r.patterns, 'patterns', MAX.pattern),
    tests: list(r.tests, 'tests', MAX.pattern),
    ...(lastSeen ? { lastSeen } : {}),
    what: block(r.what, 'what', MAX.short),
    why: block(r.why, 'why', MAX.short),
    steps: steps(r.steps),
    observation: block(r.observation, 'observation'),
    causeText: block(r.causeText, 'causeText'),
    evidence: block(r.evidence, 'evidence'),
  };
}

export const dateText = (d: Date): string => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
};

/** Dateiname aus ID und Titel: nur `[a-z0-9-]`, nie aus Rohtext des Nutzers übernommen. */
export function fileNameFor(id: string, title: string): string {
  const slug = title.toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'eintrag';
  return `${id}-${slug}.md`;
}

/** Baut den Dateitext. `bestaetigt` ist das Datum der Bestätigung (heute). */
export function buildIssueText(d: IssueDraft, id: string, today: string): string {
  const head = [
    '---', `id: ${id}`, `titel: ${d.title}`, `status: ${d.status}`, `ursache: ${d.cause}`, `umgebung: ${d.env}`, `kategorie: ${d.category}`,
    ...(d.patterns.length ? ['muster:', ...d.patterns.map((p) => `  - ${p}`)] : []),
    ...(d.tests.length ? ['tests:', ...d.tests.map((t) => `  - ${t}`)] : []),
    `bestaetigt: ${today}`, `zuletzt_gesehen: ${d.lastSeen ?? today}`, '---', '',
  ];
  return `${head.join('\n')}\n# ${id} ${d.title}\n\n## Was ist das?\n${d.what}\n\n## Warum?\n${d.why}\n\n## Umgang\n${d.steps.map((s) => `- ${s}`).join('\n')}\n\n## Beobachtung\n${d.observation}\n\n## Ursache\n${d.causeText}\n\n## Beleg\n${d.evidence}\n`;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9äöüß]+/g, '');

/** Bestehende Einträge mit gleichem Titel oder einem gleichen Muster. */
export function findDuplicates(d: IssueDraft, issues: KnownIssue[]): string[] {
  const mine = new Set(d.patterns.map((p) => p.toLowerCase()));
  return issues
    .filter((i) => i.id !== d.id && (norm(i.title) === norm(d.title) || i.patterns.some((p) => mine.has(p.toLowerCase()))))
    .map((i) => i.id);
}

async function entryFiles(dir: string): Promise<string[]> {
  try { return (await fs.readdir(dir)).filter((n) => /^PB-\d{3,}-.*\.md$/.test(n)); } catch { return []; }
}

/** Nächste freie ID nach den Dateinamen (auch kaputte Einträge zählen). */
export function nextId(files: string[]): string {
  const max = Math.max(0, ...files.map((f) => Number(/^PB-(\d+)-/.exec(f)?.[1] ?? 0)));
  return `PB-${String(max + 1).padStart(3, '0')}`;
}

async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  try {
    await fs.writeFile(tmp, text, { mode: 0o644 });
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw new IssueError('issues.writeFailed', `Die Datei konnte nicht geschrieben werden: ${(err as Error).message}`, { message: (err as Error).message });
  }
}

const INDEX_HEAD = '# Problem-Sammlung AEM-Testsuite\n\n| ID | Titel | Kategorie | Umgebung | Status |\n| -- | ----- | --------- | -------- | ------ |\n';

/** Ersetzt die Zeile des Eintrags im Index oder hängt sie an. */
export function indexWith(index: string, d: IssueDraft, id: string, file: string): string {
  const row = `| [${id}](${file}) | ${d.title} | ${d.category} | ${d.env} | ${d.status} |`;
  const lines = (index || INDEX_HEAD).replace(/\n+$/, '').split('\n');
  const at = lines.findIndex((l) => l.includes(`[${id}](`));
  if (at >= 0) lines[at] = row; else lines.push(row);
  return `${lines.join('\n')}\n`;
}

let chain: Promise<unknown> = Promise.resolve();
/** Ein Schreibvorgang nach dem anderen: zwei Bestätigungen vergeben nie dieselbe ID. */
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
};

interface Plan extends IssuePreview { draft: IssueDraft; index: string }

async function plan(dir: string, raw: unknown, now: Date): Promise<Plan> {
  const draft = normalizeDraft(raw);
  const files = await entryFiles(dir);
  const issues = await loadKnownIssues(dir);
  const today = dateText(now);
  let id: string;
  let file: string;
  let before: string | undefined;
  if (draft.id) {
    const found = files.find((f) => f.startsWith(`${draft.id}-`));
    if (!found) throw new IssueError('issues.notFound', `Der Eintrag ${draft.id} existiert nicht.`, { id: draft.id });
    id = draft.id; file = found;
    before = await fs.readFile(path.join(dir, file), 'utf-8');
  } else {
    id = nextId(files);
    file = fileNameFor(id, draft.title);
  }
  const text = buildIssueText(draft, id, today);
  try { parseIssue(text); } catch (err) { throw bad((err as Error).message); }
  const secrets = findSecrets(text);
  if (secrets.length) throw new IssueError('issues.secret', `Der Eintrag enthält Zugangsdaten oder Pfade mit Benutzernamen (${secrets.join(', ')}).`, { kinds: secrets.join(', ') });
  const hints = findPersonHints(text);
  if (hints.length) {
    throw new IssueError('issues.invalid', `Der Eintrag nennt konkrete Personen oder Dienstleister (${hints.join(', ')}). Bitte neutral formulieren, zum Beispiel "laut Defect-Ticket", "Auskunft aus dem Betrieb" oder "Lauf <ID>".`, { hints: hints.join(', ') });
  }
  const duplicates = draft.id ? [] : findDuplicates(draft, issues);
  let index = '';
  try { index = await fs.readFile(path.join(dir, 'INDEX.md'), 'utf-8'); } catch { /* fehlt: wird angelegt */ }
  return { mode: draft.id ? 'update' : 'new', id, file, text, ...(before !== undefined ? { before } : {}), duplicates, draft, index };
}

/** Vorschau für die Karte im Chat: schreibt nichts. */
export async function previewIssue(dir: string, raw: unknown, now = new Date()): Promise<IssuePreview> {
  const p = await plan(dir, raw, now);
  return { mode: p.mode, id: p.id, file: p.file, text: p.text, ...(p.before !== undefined ? { before: p.before } : {}), duplicates: p.duplicates };
}

/** Schreibt den Eintrag und die Zeile im Index. Neue Einträge mit Duplikat werden abgelehnt (stattdessen Änderung mit `id`). */
export function saveIssue(dir: string, raw: unknown, now = new Date()): Promise<{ id: string; file: string; mode: 'new' | 'update' }> {
  return serial(async () => {
    const p = await plan(dir, raw, now);
    if (p.mode === 'new' && p.duplicates.length) {
      throw new IssueError('issues.duplicate', `Es gibt schon einen ähnlichen Eintrag: ${p.duplicates.join(', ')}. Bitte diesen ändern.`, { ids: p.duplicates.join(', ') });
    }
    await fs.mkdir(dir, { recursive: true });
    const target = path.join(dir, p.file);
    await writeAtomic(target, p.text);
    try {
      await writeAtomic(path.join(dir, 'INDEX.md'), indexWith(p.index, p.draft, p.id, p.file));
    } catch (err) {
      // Zurück in den Stand davor: Eintrag entfernen oder alten Text wiederherstellen.
      if (p.before === undefined) await fs.rm(target, { force: true }); else await writeAtomic(target, p.before);
      throw err;
    }
    return { id: p.id, file: p.file, mode: p.mode };
  });
}

/** Eintrag ohne Anhänge, für Listen und Werkzeuge. */
export function summary(i: KnownIssue) {
  return { id: i.id, title: i.title, status: i.status, cause: i.cause, env: i.env, category: i.category, patterns: i.patterns, tests: i.tests, confirmed: i.confirmed, lastSeen: i.lastSeen };
}

const BLOCK = /<issue-proposal>([\s\S]*?)<\/issue-proposal>/gi;
const MAX_BLOCK = 12_000;

export interface ExtractedProposal { id: string; draft: IssueDraft; preview: IssuePreview }

/**
 * Entwürfe aus der Antwort der Einzel-KI: Zwischen `<issue-proposal>` und `</issue-proposal>` steht JSON. Die Blöcke werden aus dem
 * Text entfernt (auch kaputte oder nicht geschlossene). Jeder gültige Entwurf wird geprüft wie sonst auch. Eine Einzel-Auswertung ohne
 * Nachprüfung ist nie bestätigt: Status und Ursache setzt der Server (`entwurf`, `vermutet`). Nur neue Einträge, nie Änderungen
 * (sonst könnte ein bestätigter Eintrag herabgestuft werden); ähnliche Einträge im Bestand verhindern den Vorschlag.
 */
export async function extractProposals(text: string, dir: string, now = new Date(), max = 3): Promise<{ text: string; proposals: ExtractedProposal[] }> {
  const blocks = [...text.matchAll(BLOCK)].map((m) => m[1]);
  const cleaned = text.replace(BLOCK, '').replace(/<issue-proposal>[\s\S]*$/i, '').replace(/\n{3,}/g, '\n\n').trim();
  const proposals: ExtractedProposal[] = [];
  for (const raw of blocks.slice(0, max)) {
    if (raw.length > MAX_BLOCK) continue;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || 'id' in parsed) continue;
      const draft = normalizeDraft({ ...parsed, status: 'entwurf', cause: 'vermutet' });
      const preview = await previewIssue(dir, draft, now);
      if (preview.duplicates.length) continue;
      proposals.push({ id: randomUUID(), draft, preview });
    } catch { /* ungültig: kein Vorschlag */ }
  }
  return { text: cleaned, proposals };
}
