/**
 * Lesender Blick des Testlotsen in das Projekt: Quelltext eines Tests und Stand einer Baseline.
 * Eng gefasst: nur Testdateien, Fixtures und die Playwright-Config (nie `.env`, Referenzen oder Läufe), nur lesen, keine Shell
 * (`git` mit Argumentliste). Der Server reicht Wurzelordner und Git-Aufruf herein, damit alles in Tests ersetzbar ist.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

export class RepoInfoError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

/** Erlaubte Quelldateien (relativ zur Wurzel): Tests (ohne Unit-Tests und Snapshots), Fixtures und die Config. */
const SOURCE_OK = /^(?:tests\/(?!unit\/|__snapshots__\/)[\w\-./]+\.ts|fixtures\/[\w\-]+\.ts|playwright\.config\.ts)$/;
const MAX_FILE_BYTES = 400 * 1024;
const MAX_LINES = 200;
const MAX_BLOCK = 150;

/** Dateiname wie im Testkatalog (relativ zu `tests/`) oder mit Ordner; liefert den geprüften Pfad relativ zur Wurzel. */
export function sourcePathOf(file: string): string {
  const f = file.replace(/\\/g, '/').replace(/^\.\//, '');
  if (f.includes('..') || f.includes('\0')) throw new RepoInfoError('source.invalid', 'Ungültiger Dateiname.');
  const rel = /^(tests|fixtures)\//.test(f) || f === 'playwright.config.ts' ? f : `tests/${f}`;
  if (!SOURCE_OK.test(rel)) throw new RepoInfoError('source.invalid', 'Nur Testdateien (ohne Unit-Tests), Dateien in fixtures/ und playwright.config.ts dürfen gelesen werden.');
  return rel;
}

/** Zeilenbereich eines Tests: ab `start` (1-basiert) bis die Klammern der `test(...)`-Anweisung schließen, höchstens `MAX_BLOCK`. */
export function blockEnd(lines: string[], start: number): number {
  let depth = 0;
  let seen = false;
  for (let i = start - 1; i < Math.min(lines.length, start - 1 + MAX_BLOCK); i++) {
    for (const ch of lines[i].replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '')) {
      if (ch === '(') { depth++; seen = true; } else if (ch === ')') depth--;
    }
    if (seen && depth <= 0) return i + 1;
  }
  return Math.min(lines.length, start - 1 + MAX_BLOCK);
}

export interface SourceResult {
  file: string;
  totalLines: number;
  from: number;
  to: number;
  /** Der gelesene Bereich endet vor dem Ende des Tests bzw. der Datei (Obergrenze). */
  truncated: boolean;
  code: string;
}

/**
 * Liest Quelltext. Mit `line` (Zeile der `test(...)`-Definition aus dem Katalog) den ganzen Test samt Kommentar darüber,
 * sonst `from` bis `to` (höchstens 200 Zeilen, Standard ab Zeile 1).
 */
export async function readSource(root: string, file: string, o: { line?: number; from?: number; to?: number } = {}): Promise<SourceResult> {
  const rel = sourcePathOf(file);
  const abs = path.join(root, rel);
  let real: string;
  try { real = await fs.realpath(abs); } catch { throw new RepoInfoError('source.notFound', `Die Datei ${rel} gibt es nicht.`); }
  const rootReal = await fs.realpath(root);
  if (!real.startsWith(rootReal + path.sep)) throw new RepoInfoError('source.invalid', 'Die Datei liegt außerhalb des Projekts.');
  const stat = await fs.stat(real);
  if (stat.size > MAX_FILE_BYTES) throw new RepoInfoError('source.tooLarge', 'Die Datei ist zu groß.');
  const lines = (await fs.readFile(real, 'utf-8')).split('\n');
  let from = 1;
  let to = Math.min(lines.length, MAX_LINES);
  let truncated = lines.length > to;
  if (o.line !== undefined && Number.isInteger(o.line) && o.line >= 1 && o.line <= lines.length) {
    from = o.line;
    // Kommentare direkt über dem Test gehören dazu (höchstens 8 Zeilen).
    while (from > 1 && o.line - from < 8 && /^\s*(\/\/|\/?\*)/.test(lines[from - 2])) from--;
    to = blockEnd(lines, o.line);
    truncated = to - o.line + 1 >= MAX_BLOCK && to < lines.length;
  } else if (o.from !== undefined || o.to !== undefined) {
    from = Math.max(1, Math.floor(o.from ?? 1));
    to = Math.min(lines.length, Math.floor(o.to ?? from + MAX_LINES - 1), from + MAX_LINES - 1);
    truncated = to < Math.min(lines.length, Math.floor(o.to ?? lines.length));
  }
  if (from > lines.length) throw new RepoInfoError('source.range', `Die Datei hat nur ${lines.length} Zeilen.`);
  const width = String(to).length;
  const code = lines.slice(from - 1, to).map((l, i) => `${String(from + i).padStart(width)}  ${l}`).join('\n');
  return { file: rel, totalLines: lines.length, from, to, truncated, code };
}

// --- Baselines ---------------------------------------------------------------------------------------------

export type GitRunner = (args: string[]) => Promise<string>;

export interface BaselineFile {
  path: string;
  browser: 'chromium' | 'firefox';
  sizeBytes: number;
  /** Bildgröße in Pixeln (aus dem PNG-Kopf). */
  width?: number;
  height?: number;
  /** Letzte Änderung im Git-Verlauf. */
  lastCommit?: { date: string; subject: string };
  /** Erste Aufnahme der Datei im Git-Verlauf (Datum) und die ersten Sicherungs-Tags, die sie enthalten. */
  firstCommit?: { date: string };
  commits?: number;
  tags?: string[];
  /** Die Datei weicht vom letzten Commit ab (lokal geändert, neu oder gelöscht). */
  uncommittedChange: boolean;
}

async function walk(dir: string, out: string[] = []): Promise<string[]> {
  let entries: import('node:fs').Dirent[];
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else if (e.isFile() && e.name.toLowerCase().endsWith('.png')) out.push(p);
  }
  return out;
}

/** Breite und Höhe aus dem PNG-Kopf (Bytes 16 bis 23). */
async function pngSize(file: string): Promise<{ width: number; height: number } | undefined> {
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(24);
    await fh.read(buf, 0, 24, 0);
    return buf.toString('latin1', 1, 4) === 'PNG' ? { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) } : undefined;
  } finally { await fh.close(); }
}

/** Zustand der Baselines einer Umgebung, deren Dateiname `name` enthält (höchstens 12 Treffer). */
export async function baselineInfo(root: string, environment: 'dev' | 'test', name: string, git: GitRunner): Promise<{ environment: string; matches: number; files: BaselineFile[] }> {
  const needle = name.trim().toLowerCase();
  if (!needle || !/^[\w\-. ]+$/.test(needle)) throw new RepoInfoError('baseline.invalid', 'Der Name darf nur Buchstaben, Ziffern, Leerzeichen und - _ . enthalten.');
  const base = path.join(root, 'tests', '__snapshots__', environment);
  const found = (await walk(base)).filter((f) => path.basename(f).toLowerCase().includes(needle)).sort();
  const files: BaselineFile[] = [];
  for (const abs of found.slice(0, 12)) {
    const rel = path.relative(root, abs).split(path.sep).join('/');
    const stat = await fs.stat(abs);
    const size = await pngSize(abs).catch(() => undefined);
    const safe = async (args: string[]) => (await git(args).catch(() => '')).trim();
    const last = (await safe(['log', '-n', '1', '--format=%cI%x09%s', '--', rel])).split('\t');
    const added = (await safe(['log', '--diff-filter=A', '--format=%H%x09%cI', '--', rel])).split('\n').filter(Boolean).pop()?.split('\t');
    const count = Number(await safe(['rev-list', '--count', 'HEAD', '--', rel]));
    const tags = added?.[0] ? (await safe(['tag', '--contains', added[0], '--sort=creatordate'])).split('\n').filter(Boolean).slice(0, 3) : [];
    const status = await safe(['status', '--porcelain', '--', rel]);
    files.push({
      path: rel,
      browser: rel.includes(`/${environment}/firefox/`) ? 'firefox' : 'chromium',
      sizeBytes: stat.size,
      ...(size ?? {}),
      ...(last[0] ? { lastCommit: { date: last[0], subject: (last[1] ?? '').slice(0, 160) } } : {}),
      ...(added?.[1] ? { firstCommit: { date: added[1] } } : {}),
      ...(Number.isFinite(count) && count > 0 ? { commits: count } : {}),
      ...(tags.length ? { tags } : {}),
      uncommittedChange: status.length > 0,
    });
  }
  return { environment, matches: found.length, files };
}
