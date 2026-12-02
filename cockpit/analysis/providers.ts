/**
 * Aufruf der KI. Drei Anbietertypen: Anthropic (Messages API), OpenAI-kompatibel (Chat Completions)
 * und ein lokales Programm (CLI).
 *
 * Sicherheit:
 * - Schlüssel gehen nur im Kopf der Anfrage an die eingetragene Adresse. Weiterleitungen sind gesperrt
 *   (`redirect: 'error'`), damit ein Schlüssel-Header nie an einen anderen Host geht.
 * - Das Programm läuft ohne Shell (`spawn` mit Argumentliste) in einem leeren Temp-Ordner und mit Zeitlimit.
 * - Fehlertexte enthalten nie den Schlüssel.
 */
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AnalysisSettings } from '../settings.js';

/** Fehler mit Code für die Oberfläche (`err.analysis.ai.<code>`). */
export class AiError extends Error {
  constructor(readonly code: string, message: string, readonly params: Record<string, string> = {}) {
    super(message);
  }
}

export interface AiImage {
  /** Beschriftung, die dem Bild vorangeht (sagt der KI, was das Bild ist). */
  label: string;
  /** Base64 ohne Präfix. */
  base64: string;
}

/** Bilddatei für ein Programm (CLI): Es liest sie aus seinem Arbeitsordner. Der Name ist generiert, nie aus Testnamen. */
export interface AiFile {
  name: string;
  data: Buffer;
}

export interface AiRequest {
  system: string;
  prompt: string;
  images?: AiImage[];
  /** Nur für CLI: Dateien, die vor dem Start in den leeren Temp-Ordner geschrieben werden. */
  files?: AiFile[];
}

const ANTHROPIC_DEFAULT_URL = 'https://api.anthropic.com';
const ANTHROPIC_VERSION = '2023-06-01';
/** Obergrenze der Antwort; die Messages API verlangt eine Angabe. */
const MAX_OUTPUT_TOKENS = 4096;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_CLI_OUTPUT_BYTES = 1024 * 1024;
const MAX_STDERR_BYTES = 64 * 1024;

export interface Deps {
  fetch?: typeof fetch;
}

/** Entfernt den Schlüssel aus einem Text (Fehlermeldungen der Gegenstelle können ihn spiegeln). */
export const maskSecret = (text: string, secret: string): string =>
  secret.length >= 6 ? text.split(secret).join('***') : text;

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g');
const stripEscapes = (s: string) => s.replace(ANSI, '');

export async function callAi(s: AnalysisSettings, req: AiRequest, deps: Deps = {}): Promise<string> {
  const text = s.provider === 'anthropic' ? await callAnthropic(s, req, deps)
    : s.provider === 'openai' ? await callOpenAi(s, req, deps)
      : s.provider === 'cli' ? await callCli(s, req)
        : undefined;
  if (text === undefined) throw new AiError('notReady', 'Kein Anbieter eingerichtet.');
  const clean = text.trim();
  if (!clean) throw new AiError('empty', 'Die KI hat keine Antwort geliefert.');
  return clean;
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
async function postJson(url: string, headers: Record<string, string>, body: unknown, s: AnalysisSettings, deps: Deps): Promise<unknown> {
  const doFetch = deps.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(s.timeoutSec * 1000),
    });
  } catch (err) {
    const e = err as Error;
    if (e.name === 'TimeoutError' || e.name === 'AbortError') {
      throw new AiError('timeout', `Zeitlimit von ${s.timeoutSec} s überschritten.`, { seconds: String(s.timeoutSec) });
    }
    const cause = (e as Error & { cause?: Error }).cause;
    throw new AiError('network', 'Der Dienst ist nicht erreichbar.', { message: maskSecret(cause?.message ?? e.message, s.apiKey) });
  }
  const raw = (await res.text()).slice(0, MAX_RESPONSE_BYTES);
  if (!res.ok) {
    throw new AiError('http', `Der Dienst antwortet mit HTTP ${res.status}.`, {
      status: String(res.status),
      message: maskSecret(errorMessageOf(raw), s.apiKey).slice(0, 400),
    });
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new AiError('badResponse', 'Die Antwort des Dienstes ist kein JSON.', {});
  }
}

/** Meldung aus dem üblichen Fehlerformat `{error:{message}}` oder `{error:"…"}`, sonst der Rohtext. */
function errorMessageOf(raw: string): string {
  try {
    const j = JSON.parse(raw) as { error?: { message?: string } | string; message?: string };
    const m = typeof j.error === 'string' ? j.error : j.error?.message ?? j.message;
    if (m) return m;
  } catch { /* kein JSON */ }
  return raw.replace(/\s+/g, ' ').trim();
}

async function callAnthropic(s: AnalysisSettings, req: AiRequest, deps: Deps): Promise<string> {
  const base = (s.baseUrl || ANTHROPIC_DEFAULT_URL).replace(/\/+$/, '');
  const content: unknown[] = [];
  for (const img of req.images ?? []) {
    content.push({ type: 'text', text: img.label });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: img.base64 } });
  }
  content.push({ type: 'text', text: req.prompt });
  const json = await postJson(
    `${base}/v1/messages`,
    { 'x-api-key': s.apiKey, 'anthropic-version': ANTHROPIC_VERSION },
    { model: s.model, max_tokens: MAX_OUTPUT_TOKENS, system: req.system, messages: [{ role: 'user', content }] },
    s, deps,
  ) as { content?: { type?: string; text?: string }[] };
  return (json.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n');
}

/** Adresse `<base>/chat/completions`; ein Query-Teil der Basisadresse (z. B. api-version bei Azure) bleibt. */
export function chatCompletionsUrl(base: string): string {
  const u = new URL(base);
  u.pathname = `${u.pathname.replace(/\/+$/, '')}/chat/completions`;
  return u.toString();
}

async function callOpenAi(s: AnalysisSettings, req: AiRequest, deps: Deps): Promise<string> {
  const headers: Record<string, string> = {};
  if (s.apiKey) headers[s.authStyle === 'api-key' ? 'api-key' : 'authorization'] = s.authStyle === 'api-key' ? s.apiKey : `Bearer ${s.apiKey}`;
  const parts: unknown[] = [];
  for (const img of req.images ?? []) {
    parts.push({ type: 'text', text: img.label });
    parts.push({ type: 'image_url', image_url: { url: `data:image/png;base64,${img.base64}` } });
  }
  parts.push({ type: 'text', text: req.prompt });
  const user = req.images?.length ? parts : req.prompt;
  const json = await postJson(
    chatCompletionsUrl(s.baseUrl),
    headers,
    { model: s.model, messages: [{ role: 'system', content: req.system }, { role: 'user', content: user }] },
    s, deps,
  ) as { choices?: { message?: { content?: string | { type?: string; text?: string }[] } }[] };
  const msg = json.choices?.[0]?.message?.content;
  if (typeof msg === 'string') return msg;
  return (msg ?? []).map((p) => p.text ?? '').join('\n');
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
const PROMPT_PLACEHOLDER = '{prompt}';

/** Argumente mit eingesetztem Prompt. `viaArgs`: Der Prompt steht in den Argumenten, stdin bleibt leer. */
export function cliInvocation(args: string[], fullPrompt: string): { args: string[]; viaArgs: boolean } {
  const viaArgs = args.some((a) => a.includes(PROMPT_PLACEHOLDER));
  return { args: args.map((a) => a.split(PROMPT_PLACEHOLDER).join(fullPrompt)), viaArgs };
}

async function callCli(s: AnalysisSettings, req: AiRequest): Promise<string> {
  // Ein Programm kennt keine getrennte Systemanweisung: Sie steht am Anfang des Prompts.
  const fullPrompt = `${req.system}\n\n${req.prompt}`;
  const { args, viaArgs } = cliInvocation(s.cliArgs, fullPrompt);
  const cwd = await fs.mkdtemp(path.join(tmpdir(), 'cockpit-ai-'));
  try {
    // Nur schlichte Dateinamen (kein Pfad): Das Programm darf nichts außerhalb des Ordners berühren.
    for (const f of req.files ?? []) {
      if (!/^[\w.-]+$/.test(f.name) || f.name.startsWith('.')) throw new AiError('cliFailed', `Ungültiger Dateiname: ${f.name}`, { code: '', message: f.name });
      await fs.writeFile(path.join(cwd, f.name), f.data, { mode: 0o600 });
    }
    return await new Promise<string>((resolve, reject) => {
      const child = spawn(s.cliCommand, args, { cwd, shell: false, stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
      let out = '';
      let err = '';
      let timedOut = false;
      let outBytes = 0;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 3000).unref();
      }, s.timeoutSec * 1000);
      child.stdout.on('data', (d: Buffer) => {
        outBytes += d.length;
        if (outBytes <= MAX_CLI_OUTPUT_BYTES) out += d.toString('utf-8');
      });
      child.stderr.on('data', (d: Buffer) => {
        if (err.length < MAX_STDERR_BYTES) err += d.toString('utf-8');
      });
      child.on('error', (e: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        if (e.code === 'ENOENT') reject(new AiError('cliMissing', `Das Programm "${s.cliCommand}" wurde nicht gefunden.`, { command: s.cliCommand }));
        else reject(new AiError('cliFailed', `Das Programm ließ sich nicht starten: ${e.message}`, { code: String(e.code ?? ''), message: e.message }));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (timedOut) return reject(new AiError('timeout', `Zeitlimit von ${s.timeoutSec} s überschritten.`, { seconds: String(s.timeoutSec) }));
        if (code !== 0) {
          const tail = stripEscapes(err).trim().split('\n').slice(-4).join(' ').slice(0, 400);
          return reject(new AiError('cliFailed', `Das Programm endete mit Code ${code}.`, { code: String(code), message: maskSecret(tail, s.apiKey) }));
        }
        resolve(stripEscapes(out));
      });
      // Ein Programm, das früh endet, schließt stdin: der Schreibfehler ist dann kein eigener Fehler.
      child.stdin.on('error', () => undefined);
      if (viaArgs) child.stdin.end();
      else child.stdin.end(fullPrompt);
    });
  } finally {
    await fs.rm(cwd, { recursive: true, force: true });
  }
}
