/**
 * Einstellungen der KI-Analyse (nur diese; die AEM-Zugangsdaten bleiben in der `.env` wie bisher).
 *
 * Gespeichert werden Zeilen mit dem Präfix `ANALYSIS_` im dotenv-Format. Standardort ist die `.env`
 * im Projekt, der Nutzer kann stattdessen einen eigenen Pfad wählen (Zeigerdatei im Projekt oder
 * `COCKPIT_SETTINGS_FILE`). Alle anderen Zeilen der Datei bleiben unverändert.
 *
 * Schutz: Schlüssel verlassen den Dienst nie (die API liefert nur eine Maske), Werte dürfen keine
 * Zeilenumbrüche enthalten (sonst ließen sich fremde Variablen einschleusen), geschrieben wird
 * atomar mit Rechten 600, Anfragen müssen vom eigenen Rechner kommen.
 */
import { promises as fs, existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import path from 'node:path';

export type ProviderType = 'anthropic' | 'openai' | 'cli';
export type AuthStyle = 'bearer' | 'api-key';

export interface AnalysisSettings {
  provider: ProviderType | '';
  /** Id der gewählten Voreinstellung (nur Anzeige im Dialog). */
  preset: string;
  baseUrl: string;
  apiKey: string;
  authStyle: AuthStyle;
  model: string;
  cliCommand: string;
  cliArgs: string[];
  timeoutSec: number;
  sendImages: boolean;
  /** Zeitpunkt der Einwilligung (ISO). Leer: keine. */
  consentAt: string;
  /** Ziel, für das eingewilligt wurde (siehe `targetOf`). Wechselt das Ziel, gilt die Einwilligung nicht mehr. */
  consentFor: string;
  /** Einrichtung: leer = noch nicht gefragt, skipped = übersprungen, done = gespeichert. */
  setup: '' | 'skipped' | 'done';
}

/** Fehler mit maschinenlesbarem Code (das Cockpit übersetzt über `err.<code>`). */
export class SettingsError extends Error {
  constructor(readonly code: string, message: string, readonly params: Record<string, string> = {}) {
    super(message);
  }
}

export const DEFAULT_TIMEOUT_SEC = 120;
export const MIN_TIMEOUT_SEC = 5;
export const MAX_TIMEOUT_SEC = 900;
const ANTHROPIC_DEFAULT_URL = 'https://api.anthropic.com';
const PREFIX = 'ANALYSIS_';

const KEYS = {
  provider: 'ANALYSIS_PROVIDER',
  preset: 'ANALYSIS_PRESET',
  baseUrl: 'ANALYSIS_BASE_URL',
  apiKey: 'ANALYSIS_API_KEY',
  authStyle: 'ANALYSIS_AUTH_STYLE',
  model: 'ANALYSIS_MODEL',
  cliCommand: 'ANALYSIS_CLI_COMMAND',
  cliArgs: 'ANALYSIS_CLI_ARGS',
  timeoutSec: 'ANALYSIS_TIMEOUT_SEC',
  sendImages: 'ANALYSIS_SEND_IMAGES',
  consentAt: 'ANALYSIS_CONSENT_AT',
  consentFor: 'ANALYSIS_CONSENT_FOR',
  setup: 'ANALYSIS_SETUP',
} as const;

// ---------------------------------------------------------------------------
// dotenv lesen und schreiben (rein, ohne Dateizugriff)
// ---------------------------------------------------------------------------
/** Liest `KEY=value`-Zeilen. Werte in "…" oder '…' verlieren die Anführungszeichen. */
export function parseEnv(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    let value = m[2];
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/\\(["\\])/g, '$1');
    } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    }
    out.set(m[1], value);
  }
  return out;
}

const quote = (value: string) => `"${value.replace(/[\\"]/g, '\\$&')}"`;

const HEADER = '# --- KI-Fehleranalyse (vom Cockpit verwaltet) ---';

/**
 * Setzt oder entfernt `ANALYSIS_*`-Zeilen. `undefined` entfernt den Schlüssel. Alle anderen Zeilen
 * bleiben unverändert, auch Kommentare, Leerzeilen und das Zeilenende (LF/CRLF).
 */
export function applyEnvUpdates(text: string, updates: Record<string, string | undefined>): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text === '' ? [] : text.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  const remaining = new Map(Object.entries(updates));
  const handled = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    const key = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1];
    if (!key || !key.startsWith(PREFIX) || !(key in updates)) {
      out.push(line); // fremde oder nicht angefasste Zeile
      continue;
    }
    if (handled.has(key)) continue; // doppelte Zeile desselben Schlüssels entfällt
    handled.add(key);
    remaining.delete(key);
    const value = updates[key];
    if (value !== undefined) out.push(`${key}=${quote(value)}`);
  }
  const added = [...remaining.entries()].filter(([, v]) => v !== undefined) as [string, string][];
  if (added.length) {
    const hasAny = out.some((l) => /^\s*ANALYSIS_/.test(l));
    if (!hasAny) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      out.push(HEADER);
    }
    for (const [k, v] of added) out.push(`${k}=${quote(v)}`);
  }
  return out.length ? out.join(eol) + eol : '';
}

/** Entfernt alle `ANALYSIS_*`-Zeilen samt Kopfzeile. */
export function stripAnalysisLines(text: string): string {
  const keys = Object.fromEntries([...parseEnv(text).keys()].filter((k) => k.startsWith(PREFIX)).map((k) => [k, undefined]));
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const cleaned = applyEnvUpdates(text, keys).split(/\r?\n/).filter((l) => l !== HEADER);
  const joined = cleaned.join(eol).replace(/(\r?\n){3,}/g, eol + eol);
  return joined.trim() === '' ? '' : joined.replace(/(\r?\n)+$/, eol);
}

// ---------------------------------------------------------------------------
// Einstellungen lesen und prüfen
// ---------------------------------------------------------------------------
const bool = (v: string | undefined) => v === '1' || v === 'true';

function parseArgs(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : [];
  } catch {
    return [];
  }
}

/** Liest die Einstellungen aus dem Text einer Datei. Ungültige Werte fallen auf den Standard (leer). */
export function parseSettings(text: string): AnalysisSettings {
  const env = parseEnv(text);
  const get = (k: keyof typeof KEYS) => env.get(KEYS[k]);
  const provider = get('provider');
  const timeout = Number(get('timeoutSec'));
  const setup = get('setup');
  return {
    provider: provider === 'anthropic' || provider === 'openai' || provider === 'cli' ? provider : '',
    preset: get('preset') ?? '',
    baseUrl: get('baseUrl') ?? '',
    apiKey: get('apiKey') ?? '',
    authStyle: get('authStyle') === 'api-key' ? 'api-key' : 'bearer',
    model: get('model') ?? '',
    cliCommand: get('cliCommand') ?? '',
    cliArgs: parseArgs(get('cliArgs')),
    timeoutSec: Number.isFinite(timeout) && timeout >= MIN_TIMEOUT_SEC && timeout <= MAX_TIMEOUT_SEC ? timeout : DEFAULT_TIMEOUT_SEC,
    sendImages: bool(get('sendImages')),
    consentAt: get('consentAt') ?? '',
    consentFor: get('consentFor') ?? '',
    setup: setup === 'skipped' || setup === 'done' ? setup : '',
  };
}

/** Ziel, an das Daten gehen: bei CLI der Befehl, sonst Anbietertyp und Adresse. */
export function targetOf(s: Pick<AnalysisSettings, 'provider' | 'baseUrl' | 'cliCommand'>): string {
  if (s.provider === 'cli') return `cli|${s.cliCommand.trim()}`;
  const url = (s.baseUrl.trim() || (s.provider === 'anthropic' ? ANTHROPIC_DEFAULT_URL : '')).replace(/\/+$/, '').toLowerCase();
  return `${s.provider}|${url}`;
}

/** Gilt die Einwilligung für das aktuelle Ziel? Sie erlischt, wenn Anbieter, Adresse oder Befehl wechseln. */
export function consentValid(s: AnalysisSettings): boolean {
  return s.provider !== '' && s.consentAt !== '' && s.consentFor === targetOf(s);
}

/** Ist alles Nötige für einen Aufruf gesetzt (ohne Einwilligung zu prüfen)? */
export function isComplete(s: AnalysisSettings): boolean {
  if (s.provider === 'cli') return s.cliCommand.trim() !== '';
  if (s.provider === 'anthropic') return s.apiKey !== '' && s.model !== '';
  if (s.provider === 'openai') return s.baseUrl !== '' && s.model !== '' && (s.apiKey !== '' || isLoopbackUrl(s.baseUrl));
  return false;
}

/** KI ist nutzbar: vollständig eingerichtet und Einwilligung für das aktuelle Ziel erteilt. */
export const aiReady = (s: AnalysisSettings): boolean => isComplete(s) && consentValid(s);

function isLoopbackUrl(value: string): boolean {
  try {
    const h = new URL(value).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || h.endsWith('.localhost');
  } catch {
    return false;
  }
}

/** Was der Browser sehen darf: nie den Schlüssel selbst. */
export interface PublicSettings extends Omit<AnalysisSettings, 'apiKey'> {
  hasApiKey: boolean;
  apiKeyHint: string;
  consentValid: boolean;
  complete: boolean;
  ready: boolean;
}

export function toPublic(s: AnalysisSettings): PublicSettings {
  const { apiKey, ...rest } = s;
  return {
    ...rest,
    hasApiKey: apiKey !== '',
    apiKeyHint: apiKey === '' ? '' : apiKey.length >= 12 ? `••••${apiKey.slice(-4)}` : '••••',
    consentValid: consentValid(s),
    complete: isComplete(s),
    ready: aiReady(s),
  };
}

/** Änderung der Einstellungen aus dem Dialog. Nicht genannte Felder bleiben unverändert. */
export interface SettingsPatch {
  provider?: ProviderType | '';
  preset?: string;
  baseUrl?: string;
  /** Neuer Schlüssel. Leer oder fehlend: unverändert (Löschen über `clearApiKey`). */
  apiKey?: string;
  clearApiKey?: boolean;
  authStyle?: AuthStyle;
  model?: string;
  cliCommand?: string;
  cliArgs?: string[];
  timeoutSec?: number;
  sendImages?: boolean;
  /** true: Einwilligung für das Ziel dieser Speicherung erteilen. false: widerrufen. */
  consent?: boolean;
  setup?: '' | 'skipped' | 'done';
}

const NO_BREAKS = /[\r\n\0]/;

function checkText(name: string, value: unknown, max = 2000): string {
  if (typeof value !== 'string') throw new SettingsError('settings.invalidValue', `Ungültiger Wert für ${name}.`, { field: name });
  if (NO_BREAKS.test(value)) throw new SettingsError('settings.noLineBreaks', `${name} darf keine Zeilenumbrüche enthalten.`, { field: name });
  if (value.length > max) throw new SettingsError('settings.tooLong', `${name} ist zu lang.`, { field: name });
  return value.trim();
}

/** https ist Pflicht; nur der eigene Rechner (Ollama, LM Studio) darf http nutzen. */
export function checkBaseUrl(value: string): string {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new SettingsError('settings.invalidUrl', 'Die Adresse ist keine gültige URL.', { value });
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopbackUrl(value))) {
    throw new SettingsError('settings.httpsRequired', 'Die Adresse muss mit https:// beginnen (http nur für den eigenen Rechner).', { value });
  }
  if (u.username || u.password) {
    throw new SettingsError('settings.urlCredentials', 'Zugangsdaten gehören nicht in die Adresse. Den Schlüssel im eigenen Feld eintragen.', {});
  }
  return value.replace(/\/+$/, '');
}

/** Wendet die Änderung an und prüft sie. Wirft `SettingsError` bei ungültigen Werten. */
export function mergeSettings(current: AnalysisSettings, patch: SettingsPatch, now: Date = new Date()): AnalysisSettings {
  const next: AnalysisSettings = { ...current, cliArgs: [...current.cliArgs] };
  if (patch.provider !== undefined) {
    if (!['', 'anthropic', 'openai', 'cli'].includes(patch.provider)) {
      throw new SettingsError('settings.invalidProvider', 'Unbekannter Anbietertyp.', { provider: String(patch.provider) });
    }
    next.provider = patch.provider;
  }
  if (patch.preset !== undefined) next.preset = checkText('preset', patch.preset, 80);
  if (patch.baseUrl !== undefined) {
    const v = checkText('baseUrl', patch.baseUrl);
    next.baseUrl = v === '' ? '' : checkBaseUrl(v);
  }
  if (patch.clearApiKey) next.apiKey = '';
  else if (patch.apiKey !== undefined && patch.apiKey !== '') next.apiKey = checkText('apiKey', patch.apiKey, 500);
  if (patch.authStyle !== undefined) next.authStyle = patch.authStyle === 'api-key' ? 'api-key' : 'bearer';
  if (patch.model !== undefined) next.model = checkText('model', patch.model, 200);
  if (patch.cliCommand !== undefined) next.cliCommand = checkText('cliCommand', patch.cliCommand, 500);
  if (patch.cliArgs !== undefined) {
    if (!Array.isArray(patch.cliArgs)) throw new SettingsError('settings.invalidValue', 'Ungültiger Wert für cliArgs.', { field: 'cliArgs' });
    next.cliArgs = patch.cliArgs.map((a) => checkText('cliArgs', a, 500));
  }
  if (patch.timeoutSec !== undefined) {
    const n = Number(patch.timeoutSec);
    if (!Number.isFinite(n) || n < MIN_TIMEOUT_SEC || n > MAX_TIMEOUT_SEC) {
      throw new SettingsError('settings.invalidTimeout', `Das Zeitlimit muss zwischen ${MIN_TIMEOUT_SEC} und ${MAX_TIMEOUT_SEC} Sekunden liegen.`, { min: String(MIN_TIMEOUT_SEC), max: String(MAX_TIMEOUT_SEC) });
    }
    next.timeoutSec = Math.round(n);
  }
  if (patch.sendImages !== undefined) next.sendImages = !!patch.sendImages;
  if (patch.setup !== undefined) next.setup = patch.setup === 'skipped' || patch.setup === 'done' ? patch.setup : '';

  // Ein Schlüssel gehört zu seinem Ziel: Wechselt das Ziel ohne neuen Schlüssel, wird der alte nicht mitgenommen.
  // Sonst ginge der Schlüssel eines Dienstes unbemerkt an die Adresse eines anderen.
  const newKey = patch.apiKey !== undefined && patch.apiKey !== '';
  if (!newKey && targetOf(next) !== targetOf(current)) next.apiKey = '';

  // Ohne Anbieter gibt es keine Bilder. Ein CLI bekommt sie nur, wenn seine Voreinstellung `imageFiles` hat:
  // Das prüft der Server beim Aufruf (die Einstellung kennt die Voreinstellungen nicht).
  // Ein Wechsel des Anbietertyps nimmt die Bilder-Einwilligung nicht mit.
  if (next.provider === '' || (next.provider !== current.provider && patch.sendImages === undefined)) next.sendImages = false;

  if (patch.consent === true) {
    if (next.provider === '') throw new SettingsError('settings.consentNeedsProvider', 'Ohne Anbieter gibt es nichts, wofür man einwilligen könnte.', {});
    next.consentAt = now.toISOString();
    next.consentFor = targetOf(next);
  } else if (patch.consent === false) {
    next.consentAt = '';
    next.consentFor = '';
  }
  return next;
}

/** Felder der Datei: leere Werte entfallen. */
export function toEnvUpdates(s: AnalysisSettings): Record<string, string | undefined> {
  const v = (x: string) => (x === '' ? undefined : x);
  return {
    [KEYS.provider]: v(s.provider),
    [KEYS.preset]: v(s.preset),
    [KEYS.baseUrl]: v(s.baseUrl),
    [KEYS.apiKey]: v(s.apiKey),
    [KEYS.authStyle]: s.authStyle === 'api-key' ? 'api-key' : undefined,
    [KEYS.model]: v(s.model),
    [KEYS.cliCommand]: v(s.cliCommand),
    [KEYS.cliArgs]: s.cliArgs.length ? JSON.stringify(s.cliArgs) : undefined,
    [KEYS.timeoutSec]: s.timeoutSec === DEFAULT_TIMEOUT_SEC ? undefined : String(s.timeoutSec),
    [KEYS.sendImages]: s.sendImages ? '1' : undefined,
    [KEYS.consentAt]: v(s.consentAt),
    [KEYS.consentFor]: v(s.consentFor),
    [KEYS.setup]: v(s.setup),
  };
}

// ---------------------------------------------------------------------------
// Speicherort
// ---------------------------------------------------------------------------
export interface LocationContext {
  /** Projektordner (Standard: `<root>/.env`, Zeigerdatei liegt dort). */
  suiteRoot: string;
  /** Umgebungsvariable `COCKPIT_SETTINGS_FILE` (legt den Ort fest). */
  envPath?: string;
  /** Ordner, aus denen der Dienst Dateien ausliefert: dort darf nichts Geheimes liegen. */
  servedDirs: string[];
}

export interface Location {
  path: string;
  source: 'env' | 'pointer' | 'default';
  /** Der Ort ist durch `COCKPIT_SETTINGS_FILE` festgelegt und lässt sich im Dialog nicht ändern. */
  fixed: boolean;
}

export const POINTER_FILE = '.cockpit-settings-location';

export async function resolveLocation(ctx: LocationContext): Promise<Location> {
  if (ctx.envPath && ctx.envPath.trim() !== '') {
    return { path: path.resolve(ctx.envPath.trim()), source: 'env', fixed: true };
  }
  try {
    const raw = JSON.parse(await fs.readFile(path.join(ctx.suiteRoot, POINTER_FILE), 'utf-8')) as { path?: unknown };
    if (typeof raw.path === 'string' && path.isAbsolute(raw.path)) return { path: raw.path, source: 'pointer', fixed: false };
  } catch { /* keine Zeigerdatei oder unlesbar: Standard */ }
  return { path: path.join(ctx.suiteRoot, '.env'), source: 'default', fixed: false };
}

/** Prüft einen vom Nutzer gewählten Pfad. Gibt den bereinigten absoluten Pfad zurück. */
export async function validateLocationPath(input: string, ctx: LocationContext): Promise<string> {
  const raw = checkText('path', input, 1000);
  if (!path.isAbsolute(raw)) throw new SettingsError('settings.pathNotAbsolute', 'Der Pfad muss absolut sein.', { path: raw });
  const resolved = path.resolve(raw);
  const inside = (dir: string) => resolved === dir || resolved.startsWith(dir + path.sep);
  if (ctx.servedDirs.some(inside)) {
    throw new SettingsError('settings.pathServed', 'In diesem Ordner liegen Dateien, die das Cockpit im Browser ausliefert. Bitte einen anderen Ort wählen.', { path: resolved });
  }
  const dir = path.dirname(resolved);
  const dirStat = await fs.stat(dir).catch(() => null);
  if (!dirStat?.isDirectory()) throw new SettingsError('settings.dirMissing', 'Der Ordner existiert nicht.', { dir });
  const fileStat = await fs.stat(resolved).catch(() => null);
  if (fileStat?.isDirectory()) throw new SettingsError('settings.pathIsDir', 'Der Pfad zeigt auf einen Ordner, nicht auf eine Datei.', { path: resolved });
  return resolved;
}

/** Liegt die Datei im Projekt, aber nicht in .gitignore? Dann könnte ein Schlüssel im Repo landen. */
export function isTrackedRisk(file: string, suiteRoot: string): Promise<boolean> {
  const rel = path.relative(suiteRoot, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('git', ['check-ignore', '-q', '--', rel], { cwd: suiteRoot }, (err) => {
      // Exit 0: ignoriert. Exit 1: nicht ignoriert. Anderes (kein Git): kein Hinweis.
      resolve(!!err && (err as { code?: unknown }).code === 1);
    });
  });
}

// ---------------------------------------------------------------------------
// Dateien lesen und schreiben
// ---------------------------------------------------------------------------
export async function readSettings(file: string): Promise<AnalysisSettings> {
  const text = existsSync(file) ? await fs.readFile(file, 'utf-8') : '';
  return parseSettings(text);
}

/** Schreibt atomar (Temp-Datei im selben Ordner, Rechte 600, dann umbenennen). */
async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  try {
    await fs.writeFile(tmp, text, { mode: 0o600 });
    await fs.chmod(tmp, 0o600);
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw new SettingsError('settings.writeFailed', `Die Datei konnte nicht geschrieben werden: ${(err as Error).message}`, { message: (err as Error).message });
  }
}

/** Schreibt die Einstellungen in `file` und lässt alle anderen Zeilen unverändert. */
export async function writeSettings(file: string, s: AnalysisSettings): Promise<void> {
  const old = existsSync(file) ? await fs.readFile(file, 'utf-8') : '';
  await writeAtomic(file, applyEnvUpdates(old, toEnvUpdates(s)));
}

/** Entfernt die `ANALYSIS_*`-Zeilen aus einer Datei (z. B. dem früheren Ort). Fehlt die Datei, geschieht nichts. */
export async function removeSettingsFrom(file: string): Promise<void> {
  if (!existsSync(file)) return;
  const old = await fs.readFile(file, 'utf-8');
  const cleaned = stripAnalysisLines(old);
  if (cleaned !== old) await writeAtomic(file, cleaned);
}

export async function writePointer(ctx: LocationContext, target: string | null): Promise<void> {
  const file = path.join(ctx.suiteRoot, POINTER_FILE);
  if (target === null) {
    await fs.rm(file, { force: true });
    return;
  }
  await writeAtomic(file, JSON.stringify({ path: target }, null, 2) + '\n');
}

// ---------------------------------------------------------------------------
// Anfragen vom eigenen Rechner
// ---------------------------------------------------------------------------
const hostnameOf = (hostHeader: string): string => {
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return '';
  }
};
const isLocalName = (h: string) => h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || h.endsWith('.localhost');

/**
 * Nur Anfragen, die dieses Cockpit auf dem eigenen Rechner meinen. Der Host-Header schützt vor
 * DNS-Rebinding (eine fremde Webseite lässt ihren Namen auf 127.0.0.1 zeigen), der Origin-Header
 * vor fremden Webseiten, die per Browser Anfragen absetzen.
 */
export function isLocalRequest(headers: { host?: string; origin?: string }): boolean {
  if (!headers.host || !isLocalName(hostnameOf(headers.host))) return false;
  if (headers.origin === undefined) return true; // kein Browser-Aufruf (z. B. curl)
  try {
    const o = new URL(headers.origin);
    return isLocalName(o.hostname.toLowerCase()) && o.host.toLowerCase() === headers.host.toLowerCase();
  } catch {
    return false;
  }
}
