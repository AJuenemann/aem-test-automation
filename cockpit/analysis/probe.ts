/**
 * Lesender Abruf einer Publish-Seite oder eines Dienstes für den Assistenten ("Prüfen gegen den Ist-Stand").
 *
 * Eng gefasst, damit daraus kein Werkzeug für fremde Ziele wird (SSRF): nur GET, nur die Publish-Adresse einer eigenen Umgebung
 * (aus `environments.json`, nie vom Agenten), nur ein Pfad (keine Adresse, kein Host, kein `..`), keine Weiterleitung, keine
 * Anmeldedaten, Zeitlimit, begrenzte Antwortgröße. Zurück geht nur eine kurze Zusammenfassung (Status, Größe, Titel, Fehlerzeilen,
 * Textauszug). Der Text ist Daten aus einem Webserver, nie Anweisungen.
 */

export class ProbeError extends Error {
  constructor(readonly code: string, message: string, readonly params: Record<string, string | number> = {}) {
    super(message);
  }
}

const MAX_PATH = 300;
const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 20_000;
const EXCERPT = 1500;
/** Zeichen, die in Pfad und Abfrage erlaubt sind. Kein `#`, kein `@`, kein `\`, keine Leerzeichen, keine Steuerzeichen. */
const ALLOWED = /^[A-Za-z0-9/_\-.:~%?=&,;+]+$/;

/** Prüft den Pfad. Wirft mit klarer Meldung; liefert den Pfad (mit Abfrage) unverändert zurück. */
export function validateProbePath(path: unknown): string {
  if (typeof path !== 'string' || !path) throw new ProbeError('probe.invalid', 'Der Pfad fehlt.');
  if (path.length > MAX_PATH) throw new ProbeError('probe.invalid', `Der Pfad ist zu lang (höchstens ${MAX_PATH} Zeichen).`, { max: MAX_PATH });
  if (!path.startsWith('/') || path.startsWith('//')) throw new ProbeError('probe.invalid', 'Der Pfad muss mit einem einzelnen "/" beginnen (keine Adresse).');
  if (!ALLOWED.test(path)) throw new ProbeError('probe.invalid', 'Der Pfad enthält unerlaubte Zeichen (erlaubt: Buchstaben, Ziffern und / _ - . : ~ % ? = & , ; +).');
  const [p] = path.split('?');
  if (p.split('/').some((s) => s === '..' || s === '.') || /%2e|%2f|%5c|%00/i.test(path)) {
    throw new ProbeError('probe.invalid', 'Der Pfad darf keine "." oder ".."-Abschnitte und keine kodierten Pfadzeichen enthalten.');
  }
  return path;
}

export interface ProbeResult {
  status: number;
  /** Ziel einer Weiterleitung (nur Pfad), sie wird nicht verfolgt. */
  redirectTo?: string;
  contentType?: string;
  /** Gelesene Bytes (höchstens 64 KB). */
  bytes: number;
  /** Die Antwort war größer als gelesen. */
  truncated: boolean;
  title?: string;
  headings?: string[];
  /** Java-Fehlerzeilen wie "Caused by: …", "Exception: …" oder "java.lang.XyzException …" (höchstens 6). */
  errorLines?: string[];
  excerpt?: string;
  durationMs: number;
}

const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&nbsp;': ' ' };
const unescapeHtml = (s: string) => s.replace(/&(?:lt|gt|amp|quot|nbsp|#39|#x27);/g, (m) => ENTITIES[m] ?? m);
const oneLine = (s: string, n: number) => s.replace(/\s+/g, ' ').trim().slice(0, n);

/** Kurzfassung des Textes einer Antwort. HTML wird zu Text, Skripte und Stile entfallen. */
export function summarizeBody(contentType: string | undefined, text: string): Pick<ProbeResult, 'title' | 'headings' | 'errorLines' | 'excerpt'> {
  const html = /html/i.test(contentType ?? '') || /^\s*<(!doctype|html)/i.test(text);
  const title = html ? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1] : undefined;
  const headings = html ? [...text.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].slice(0, 5).map((m) => oneLine(unescapeHtml(m[1].replace(/<[^>]+>/g, ' ')), 160)).filter(Boolean) : [];
  const plain = html
    ? unescapeHtml(text
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\/(p|div|li|tr|h[1-6]|pre|section|article)>|<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' '))
    : text;
  const lines = plain.split(/\r?\n/).map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
  const errorLines = lines.filter((l) => /^(Caused by:|Exception:)|^([a-z][\w$]*\.)+[A-Z]\w*(Exception|Error)\b/.test(l)).slice(0, 6).map((l) => l.slice(0, 300));
  return {
    ...(title ? { title: oneLine(unescapeHtml(title), 160) } : {}),
    ...(headings.length ? { headings } : {}),
    ...(errorLines.length ? { errorLines } : {}),
    excerpt: lines.join('\n').slice(0, EXCERPT),
  };
}

type Fetch = typeof fetch;

interface Fetched {
  status: number;
  redirectTo?: string;
  contentType?: string;
  bytes: number;
  truncated: boolean;
  text: string;
  durationMs: number;
}

/**
 * Ein GET auf `<base><path>`. `base` kommt aus der Umgebungskonfiguration (https, ohne Zugangsdaten). Keine Weiterleitung,
 * keine Cookies, keine Anmeldung, Zeitlimit, höchstens `maxBytes` gelesen.
 */
async function fetchPage(base: string, path: string, doFetch: Fetch, maxBytes: number): Promise<Fetched> {
  const safe = validateProbePath(path);
  const root = new URL(base);
  if (root.username || root.password) throw new ProbeError('probe.invalid', 'Die Adresse der Umgebung enthält Zugangsdaten.');
  const url = new URL(safe, root);
  // Der Pfad darf den Host nie ändern (zweite Sicherung neben der Pfadprüfung).
  if (url.origin !== root.origin) throw new ProbeError('probe.invalid', 'Der Pfad führt aus der Umgebung hinaus.');
  const started = Date.now();
  let res: Response;
  try {
    res = await doFetch(url, {
      method: 'GET', redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: 'text/html,application/json,text/plain;q=0.9,*/*;q=0.5', 'user-agent': 'aem-test-cockpit-probe' },
    });
  } catch (err) {
    throw new ProbeError('probe.failed', `Der Abruf ist fehlgeschlagen: ${(err as Error).message}`, { message: (err as Error).message });
  }
  const location = res.headers.get('location');
  let redirectTo: string | undefined;
  if (location) {
    try { const l = new URL(location, url); redirectTo = l.origin === root.origin ? `${l.pathname}${l.search}` : `(anderer Host) ${l.pathname}`; } catch { redirectTo = undefined; }
  }
  // Höchstens maxBytes lesen, den Rest verwerfen.
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let truncated = false;
  const reader = res.body?.getReader();
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      if (bytes + value.length > maxBytes) { chunks.push(value.slice(0, maxBytes - bytes)); bytes = maxBytes; truncated = true; await reader.cancel(); break; }
      chunks.push(value);
      bytes += value.length;
    }
  } catch (err) {
    throw new ProbeError('probe.failed', `Die Antwort konnte nicht gelesen werden: ${(err as Error).message}`, { message: (err as Error).message });
  }
  const contentType = res.headers.get('content-type') ?? undefined;
  return {
    status: res.status,
    ...(redirectTo ? { redirectTo } : {}),
    ...(contentType ? { contentType: contentType.split(';')[0].trim() } : {}),
    bytes,
    truncated,
    text: new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks)),
    durationMs: Date.now() - started,
  };
}

/** Ein GET mit Kurzfassung (Status, Größe, Titel, Fehlerzeilen, Textauszug). */
export async function probe(base: string, path: string, doFetch: Fetch = fetch): Promise<ProbeResult> {
  const { text, ...meta } = await fetchPage(base, path, doFetch, MAX_BYTES);
  return { ...meta, ...summarizeBody(meta.contentType, text) };
}

// --- Seitenvergleich: ändert sich etwas zwischen zwei Abrufen derselben Seite? -----------------------------

/** So viel liest der Seitenvergleich je Abruf (Tokens und Zufallscodes stehen oft weit unten im Dokument). */
const COMPARE_BYTES = 512 * 1024;
const MAX_TOKENS = 30_000;
const MAX_CHANGES = 40;
const clipText = (s: string, n = 240) => (s.length > n ? `${s.slice(0, n)} …` : s);

export type ChangeKind = 'token' | 'timestamp' | 'text' | 'attribute' | 'added' | 'removed';
export interface PageChange {
  kind: ChangeKind;
  /** Name oder Kennung des Elements, soweit erkennbar (`name`, `id`). */
  element?: string;
  a?: string;
  b?: string;
}
export interface HiddenField { name: string; changed: boolean; valueA?: string; valueB?: string }
export interface PageDiff {
  identical: boolean;
  changes: PageChange[];
  moreChanges: number;
  /** Versteckte Formularfelder (`<input type="hidden">`) mit Name; `changed`: Wert ist in beiden Abrufen verschieden. */
  hiddenFields: HiddenField[];
  /** Anzahl der Änderungen je Art. */
  byKind: Partial<Record<ChangeKind, number>>;
}

/** Zerlegt HTML in Marken und Textstücke (eine Marke je Eintrag). */
export const tokenizeHtml = (html: string): string[] =>
  html.split(/(?=<)|(?<=>)/).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, MAX_TOKENS);

const TOKEN_LIKE = /^[A-Za-z0-9+/=_\-.:]{16,}$/;
const wordsOf = (s: string) => s.split(/["'=\s<>]+/).filter(Boolean);
const elementOf = (s: string) => /\b(?:name|id)=["']([^"']{1,80})["']/i.exec(s)?.[1];

function classify(a: string, b: string): ChangeKind {
  const wa = new Set(wordsOf(a));
  const wb = new Set(wordsOf(b));
  const onlyA = [...wa].filter((w) => !wb.has(w));
  const onlyB = [...wb].filter((w) => !wa.has(w));
  const diffWords = [...onlyA, ...onlyB];
  if (diffWords.some((w) => TOKEN_LIKE.test(w) && /\d/.test(w) && /[A-Za-z]/.test(w))) return 'token';
  if (diffWords.length && diffWords.every((w) => /^\d{10,13}$/.test(w) || /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(w))) return 'timestamp';
  return a.startsWith('<') || b.startsWith('<') ? 'attribute' : 'text';
}

function hiddenFieldsOf(html: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/type=["']?hidden/i.test(tag)) continue;
    const name = /\bname=["']([^"']*)["']/i.exec(tag)?.[1] ?? /\bid=["']([^"']*)["']/i.exec(tag)?.[1];
    if (name && !out.has(name)) out.set(name, /\bvalue=["']([^"']*)["']/i.exec(tag)?.[1] ?? '');
  }
  return out;
}

/** Vergleicht zwei Abrufe derselben Seite: nur Unterschiede, Reihenfolge ignoriert, je Unterschied die Art (Token, Zeit, Text, Attribut). */
export function diffPages(htmlA: string, htmlB: string): PageDiff {
  const ta = tokenizeHtml(htmlA);
  const tb = tokenizeHtml(htmlB);
  const count = new Map<string, number>();
  for (const t of tb) count.set(t, (count.get(t) ?? 0) + 1);
  const leftA: string[] = [];
  for (const t of ta) {
    const n = count.get(t) ?? 0;
    if (n > 0) count.set(t, n - 1); else leftA.push(t);
  }
  const leftB: string[] = [];
  const countA = new Map<string, number>();
  for (const t of ta) countA.set(t, (countA.get(t) ?? 0) + 1);
  for (const t of tb) {
    const n = countA.get(t) ?? 0;
    if (n > 0) countA.set(t, n - 1); else leftB.push(t);
  }
  // Reine Marken ohne Attribute (`<p>`, `</div>`) tragen keine Information und entstehen nur durch Verschiebungen.
  const bare = (t: string) => /^<\/?[a-z][a-z0-9]*\s*\/?>$/i.test(t);
  leftA.splice(0, leftA.length, ...leftA.filter((t) => !bare(t)));
  leftB.splice(0, leftB.length, ...leftB.filter((t) => !bare(t)));
  const all: PageChange[] = [];
  const pairs = Math.min(leftA.length, leftB.length);
  for (let i = 0; i < pairs; i++) {
    all.push({ kind: classify(leftA[i], leftB[i]), ...(elementOf(leftA[i]) ?? elementOf(leftB[i]) ? { element: elementOf(leftA[i]) ?? elementOf(leftB[i]) } : {}), a: clipText(leftA[i]), b: clipText(leftB[i]) });
  }
  for (const t of leftA.slice(pairs)) all.push({ kind: 'removed', a: clipText(t) });
  for (const t of leftB.slice(pairs)) all.push({ kind: 'added', b: clipText(t) });
  const byKind: PageDiff['byKind'] = {};
  for (const c of all) byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
  const ha = hiddenFieldsOf(htmlA);
  const hb = hiddenFieldsOf(htmlB);
  const hiddenFields = [...new Set([...ha.keys(), ...hb.keys()])].slice(0, 30).map((name) => {
    const va = ha.get(name);
    const vb = hb.get(name);
    const changed = va !== vb;
    return { name, changed, ...(changed ? { valueA: clipText(va ?? '', 80), valueB: clipText(vb ?? '', 80) } : {}) };
  });
  return { identical: all.length === 0, changes: all.slice(0, MAX_CHANGES), moreChanges: Math.max(0, all.length - MAX_CHANGES), hiddenFields, byKind };
}

export interface CompareResult {
  status: [number, number];
  bytes: [number, number];
  truncated: boolean;
  contentType?: string;
  /** Pause zwischen den Abrufen. */
  gapMs: number;
  diff?: PageDiff;
  /** Warum kein Vergleich möglich war (Weiterleitung, Fehlerstatus, kein HTML). */
  note?: string;
}

/** Ruft dieselbe Seite zweimal ab und vergleicht sie. Gleiche Grenzen wie `probe` (nur GET, nur Pfad, keine Anmeldung). */
export async function comparePages(base: string, path: string, doFetch: Fetch = fetch, gapMs = 1500): Promise<CompareResult> {
  const first = await fetchPage(base, path, doFetch, COMPARE_BYTES);
  if (gapMs > 0) await new Promise((r) => setTimeout(r, gapMs));
  const second = await fetchPage(base, path, doFetch, COMPARE_BYTES);
  const result: CompareResult = {
    status: [first.status, second.status], bytes: [first.bytes, second.bytes], truncated: first.truncated || second.truncated,
    ...(first.contentType ? { contentType: first.contentType } : {}), gapMs,
  };
  if (first.status !== 200 || second.status !== 200) return { ...result, note: first.redirectTo ? `Weiterleitung auf ${first.redirectTo}: nicht verfolgt.` : 'Kein Vergleich: Status ist nicht 200.' };
  if (!/html|xml|json|text/i.test(first.contentType ?? 'text/html')) return { ...result, note: 'Kein Vergleich: kein Text.' };
  return { ...result, diff: diffPages(first.text, second.text) };
}
