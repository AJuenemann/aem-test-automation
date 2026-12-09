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

/**
 * Ein GET auf `<base><path>`. `base` kommt aus der Umgebungskonfiguration (https, ohne Zugangsdaten). Keine Weiterleitung,
 * keine Cookies, keine Anmeldung, Zeitlimit, höchstens 64 KB gelesen.
 */
export async function probe(base: string, path: string, doFetch: Fetch = fetch): Promise<ProbeResult> {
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
  // Höchstens MAX_BYTES lesen, den Rest verwerfen.
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let truncated = false;
  const reader = res.body?.getReader();
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      if (bytes + value.length > MAX_BYTES) { chunks.push(value.slice(0, MAX_BYTES - bytes)); bytes = MAX_BYTES; truncated = true; await reader.cancel(); break; }
      chunks.push(value);
      bytes += value.length;
    }
  } catch (err) {
    throw new ProbeError('probe.failed', `Die Antwort konnte nicht gelesen werden: ${(err as Error).message}`, { message: (err as Error).message });
  }
  const contentType = res.headers.get('content-type') ?? undefined;
  const text = new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks));
  return {
    status: res.status,
    ...(redirectTo ? { redirectTo } : {}),
    ...(contentType ? { contentType: contentType.split(';')[0].trim() } : {}),
    bytes,
    truncated,
    ...summarizeBody(contentType, text),
    durationMs: Date.now() - started,
  };
}
