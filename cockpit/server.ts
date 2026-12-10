/**
 * Lokaler Runner-Service für das Test-Cockpit.
 *
 * Bewusst klein gehalten: nur Node-Bordmittel (node:http / node:child_process /
 * node:fs). Läuft ausschließlich auf localhost, kein Auth. Startet Playwright
 * als Child-Prozess im Suite-Root, streamt Logs via SSE und persistiert je Lauf
 * den JSON-Report + Metadaten unter cockpit/runs/<id>/.
 *
 * Grenzen: genau EIN aktiver Lauf gleichzeitig; AEM-Credentials werden nicht in der
 * UI eingegeben, sondern vom Prozess aus `.env` geerbt. Nur die optionalen KI-Angaben
 * lassen sich im Dialog eingeben (siehe settings.ts).
 */
import { createServer, request as httpRequest, IncomingMessage, ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createInterface } from 'node:readline';
import { spawn, execFile, ChildProcess } from 'node:child_process';
import { homedir, platform, tmpdir } from 'node:os';
import { promises as fs, createReadStream, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { parseCatalog, TestCatalog, CategoryDef } from './catalog.js';
import { buildRun, RunRequest, type EnvironmentPreset } from './runArgs.js';
import { buildReportView, detectBlocker, detectBlockerInfo, BlockerInfo, ReportView } from './report.js';
import { catalogFor } from './analysis/known-issues.js';
import { analyzeRun, loadKnownIssues, loadRules, type KnownIssueInput } from './analysis/run.js';
import { ProbeError, comparePages, probe } from './analysis/probe.js';
import { compareRuns, metricHistory } from './analysis/insight.js';
import { RepoInfoError, baselineInfo, readSource } from './analysis/repo-info.js';
import { IssueError, extractProposals, previewIssue, saveIssue, summary as issueSummary } from './analysis/issues.js';
import { analysisKey, analysisKeyField } from './analysis/rules.js';
import { AiError, callAi } from './analysis/providers.js';
import { appendSaved, countIntensive, readSaved } from './analysis/store.js';
import { HISTORY_RUNS, buildEvidence, type PreviousRun } from './analysis/evidence.js';
import { buildMarkdown, exportFileName, loadDict } from './analysis/export.js';
import { SYSTEM_PROMPT, SYSTEM_PROMPT_FILES, buildImageFiles, buildImages, buildPrompt, redact } from './analysis/prompt.js';
import {
  SettingsError, consentValid, isComplete, isLocalRequest, isTrackedRisk, mergeSettings, readSettings, removeSettingsFrom, resolveLocation, toPublic,
  validateLocationPath, writePointer, writeSettings,
  type AnalysisSettings, type Location, type LocationContext, type SettingsPatch,
} from './settings.js';
import { sortRunsNewestFirst, runSettingsFrom, RunMeta } from './history.js';
import { isAllowedCleanupPath, selectTestPages } from './cleanup.js';
import {
  ChatError, ChatSessions, ENGINES, decideStart, engineById, intensivePrompt, parseTurn, readOutcome, runTurn, turnTimeoutMs, wantsDepth,
  type ChatSession, type EvidenceFile, type ParsedTurn, type RunProposal, type TurnKind,
} from './agent/chat.js';
import { listeningPids, processInfo, isOwnCockpit, terminate, shortCommand, unreachableMessage, PF_ANCHOR_FILE, type ProcessInfo } from './portguard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Suite-Root ist der Elternordner von cockpit/.
const SUITE_ROOT = path.resolve(__dirname, '..');
const RUNS_DIR = path.join(__dirname, 'runs');
const PUBLIC_DIR = path.join(__dirname, 'public');
/**
 * Neu pro Start des Dienstes. Die Oberfläche merkt sich damit, ob ihre gespeicherte
 * Umgebung aus diesem oder einem früheren Start stammt (nach einem Neustart ist
 * bewusst keine Umgebung vorgewählt).
 */
const SERVER_START_ID = randomUUID();
const PORT = Number(process.env.COCKPIT_PORT) || 4321;
/**
 * Nur Anzeige: Adresse in der ausgegebenen/geöffneten URL. Gebunden wird immer 127.0.0.1.
 * `*.localhost` zeigt immer auf den eigenen Rechner und ist in Chrome ein sicherer Kontext (kein „Nicht sicher").
 */
const PUBLIC_URL = process.env.COCKPIT_URL?.trim() || `http://cockpit.localhost:${PORT}/`;
/** Live-Log-Reporter (relativ zum Suite-Root, Playwright lädt TS direkt). */
const LIVE_REPORTER = './cockpit/live-reporter.ts';

const PW_BIN = path.join(SUITE_ROOT, 'node_modules', '.bin', 'playwright');

// ---------------------------------------------------------------------------
// Aufräum-Task: verwaiste Testseiten unter der Spielwiese finden/löschen.
// Nutzt AEM direkt (Credentials aus .env), getrennt vom Playwright-Lauf.
// ---------------------------------------------------------------------------
interface AemAccess {
  baseUrl: string;
  /** Spielwiesen, unter denen der Aufräum-Task sucht (Seiten, Visitenkarten, DAM). */
  playgrounds: string[];
  user: string;
  password: string;
}

/**
 * Fehler mit maschinenlesbarem Code. Die API liefert zusätzlich zum deutschen `error`-Text
 * `code` und `params` (additiv). Das Cockpit
 * übersetzt über den Code (Wörterbuch-Schlüssel `err.<code>`).
 */
class CodedError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly params: Record<string, string> = {},
  ) {
    super(message);
  }
}

/** Hinweis mit Code für das Cockpit (parallel zum deutschen Text in `warnings`). */
interface ApiNote {
  code: string;
  params: Record<string, string>;
}

const noteOf = (err: unknown): ApiNote =>
  err instanceof CodedError
    ? { code: err.code, params: err.params }
    : { code: 'cleanup.notSearched', params: { message: (err as Error).message } };

/**
 * Liest AEM-Zugang aus der .env der Suite (ohne dotenv-Abhängigkeit).
 * Mit `envId` gilt die Author-URL des Presets aus environments.json (in der UI
 * gewählte Umgebung). Nur die Kennung kommt vom Browser, die URL nie: sonst
 * könnte eine Anfrage unsere Credentials an einen fremden Host schicken.
 */
async function readAemAccess(envId?: string): Promise<AemAccess> {
  const raw = await fs.readFile(path.join(SUITE_ROOT, '.env'), 'utf-8');
  const env: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#') || !t.includes('=')) continue;
    const i = t.indexOf('=');
    env[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  let baseUrl = (env.AEM_BASE_URL || '').replace(/\/+$/, '');
  if (envId) {
    const presets = JSON.parse(await fs.readFile(path.join(__dirname, 'environments.json'), 'utf-8')) as {
      environments: { id: string; baseUrl: string }[];
    };
    const preset = presets.environments.find((e) => e.id === envId);
    if (!preset?.baseUrl) throw new CodedError('env.unknown', `Unbekannte Umgebung "${envId}".`, { env: envId });
    baseUrl = preset.baseUrl.replace(/\/+$/, '');
  }
  // Defaults spiegeln config/env.ts (Pfad-Guard der Tests).
  const playgrounds = [
    env.AEM_PLAYGROUND_PATH || '/content/fhgtest',
    env.AEM_BUSINESSCARD_PLAYGROUND_PATH || '/content/businesscards/fhgtest',
    env.AEM_DAM_PLAYGROUND_PATH || '/content/dam/fhgtest',
  ].map((p) => p.replace(/\/+$/, ''));
  if (!baseUrl || !env.AEM_USER || !env.AEM_PASSWORD) {
    throw new CodedError('access.incomplete', 'AEM-Zugang unvollständig (.env: AEM_BASE_URL/AEM_USER/AEM_PASSWORD).');
  }
  return { baseUrl, playgrounds, user: env.AEM_USER, password: env.AEM_PASSWORD };
}

/** Presets aus environments.json (Direktstart des Assistenten: nur die Kennung kommt vom Agenten). */
async function readPresets(): Promise<EnvironmentPreset[]> {
  const raw = JSON.parse(await fs.readFile(path.join(__dirname, 'environments.json'), 'utf-8')) as { environments: EnvironmentPreset[] };
  return raw.environments ?? [];
}

/** Alle Umgebungen aus environments.json (Aufräum-Task durchsucht jede). */
async function listEnvironments(): Promise<{ id: string; label: string; labelEn?: string }[]> {
  const presets = JSON.parse(await fs.readFile(path.join(__dirname, 'environments.json'), 'utf-8')) as {
    environments: { id: string; label: string; labelEn?: string; baseUrl: string }[];
  };
  return presets.environments
    .filter((e) => e.baseUrl)
    .map((e) => ({
      id: e.id,
      label: e.label.split(' (')[0],
      ...(e.labelEn ? { labelEn: e.labelEn.split(' (')[0] } : {}),
    }));
}

/** Einfacher AEM-Request (Basic-Auth, TLS-Fehler tolerant wie die Tests). */
function aemRequest(
  access: AemAccess,
  method: 'GET' | 'POST',
  reqPath: string,
  body?: string,
): Promise<{ status: number; text: string }> {
  const url = new URL(access.baseUrl + reqPath);
  const auth = 'Basic ' + Buffer.from(`${access.user}:${access.password}`).toString('base64');
  const headers: Record<string, string> = { Authorization: auth };
  if (body !== undefined) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    headers['content-length'] = String(Buffer.byteLength(body));
  }
  return new Promise((resolve, reject) => {
    const r = httpsRequest(
      { hostname: url.hostname, port: 443, path: url.pathname + url.search, method, headers, rejectUnauthorized: false, timeout: 25_000 },
      (res) => {
        let text = '';
        res.on('data', (d) => (text += d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
      },
    );
    r.on('error', reject);
    r.on('timeout', () => { r.destroy(); reject(new Error('AEM-Request Timeout.')); });
    if (body !== undefined) r.write(body);
    r.end();
  });
}

/**
 * Listet die Pfade löschbarer Testseiten direkt unter allen Spielwiesen.
 * Nicht lesbare Spielwiesen landen in `warnings`, die übrigen werden trotzdem durchsucht.
 */
async function listTestPages(
  access: AemAccess,
): Promise<{ pages: string[]; warnings: string[]; warningNotes: ApiNote[] }> {
  const pages: string[] = [];
  const warnings: string[] = [];
  const warningNotes: ApiNote[] = [];
  for (const root of access.playgrounds) {
    const res = await aemRequest(access, 'GET', `${root}.1.json`);
    if (res.status !== 200) {
      warnings.push(`${root} nicht lesbar (HTTP ${res.status}).`);
      warningNotes.push({ code: 'cleanup.unreadable', params: { root, status: String(res.status) } });
      continue;
    }
    const json = JSON.parse(res.text) as Record<string, unknown>;
    const children = Object.keys(json).filter((k) => !k.startsWith('jcr:') && typeof json[k] === 'object');
    pages.push(...selectTestPages(children).map((name) => `${root}/${name}`));
  }
  return { pages, warnings, warningNotes };
}

/** Löscht genau eine Testseite; nur direkt unter einer Spielwiese erlaubt (Guard). */
async function deleteTestPage(access: AemAccess, target: string): Promise<number> {
  if (!isAllowedCleanupPath(target, access.playgrounds)) {
    throw new Error(`Pfad-Guard: ${target} ist keine Testseite unter ${access.playgrounds.join(', ')}.`);
  }
  const res = await aemRequest(access, 'POST', target, ':operation=delete');
  return res.status;
}

// ---------------------------------------------------------------------------
// Laufzeit-Zustand: genau ein aktiver Lauf.
// ---------------------------------------------------------------------------
interface ActiveRun {
  id: string;
  child: ChildProcess;
  /** Verbundene SSE-Clients. */
  clients: Set<ServerResponse>;
  /** Gepuffertes Log, damit spät verbundene Clients den Anfang sehen. */
  logBuffer: string[];
  meta: RunMeta;
  reportPath: string;
  finished: boolean;
}

let activeRun: ActiveRun | undefined;
let catalogCache: TestCatalog | undefined;

// ---------------------------------------------------------------------------
// HTTP-Helfer
// ---------------------------------------------------------------------------
function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function sendText(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(text);
}

/**
 * Prüft, ob `grep` ein gültiges Regex ist (Playwright deutet --grep als RegExp).
 * Gibt eine Fehlermeldung zurück, wenn ungültig, sonst undefined.
 */
function validateGrep(grep: string | undefined): string | undefined {
  if (!grep || grep.trim() === '') {
    return undefined;
  }
  try {
    new RegExp(grep);
    return undefined;
  } catch (err) {
    return (err as Error).message;
  }
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks).toString('utf-8');
  return raw ? (JSON.parse(raw) as T) : ({} as T);
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.zip': 'application/zip',
  '.webm': 'video/webm',
};

function contentTypeFor(file: string): string {
  return CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Serviert eine Datei, aber nur innerhalb eines erlaubten Wurzelverzeichnisses
 * (Schutz gegen Pfad-Traversal). Gibt false zurück, wenn außerhalb/nicht da.
 * `extraHeaders` erlaubt z.B. CORS-Header für spezifische Routen.
 */
function serveFileWithin(
  res: ServerResponse,
  root: string,
  requestedRelative: string,
  extraHeaders?: Record<string, string>,
): boolean {
  const abs = path.resolve(root, requestedRelative);
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    return false;
  }
  if (!existsSync(abs)) {
    return false;
  }
  // no-cache: der Browser muss die Datei vor Verwendung revalidieren. Verhindert,
  // dass nach Änderungen an app.js/app.css noch die alte Version aus dem
  // Browser-Cache geladen wird (lokaler Service, keine CDN-Optimierung nötig).
  res.writeHead(200, {
    'content-type': contentTypeFor(abs),
    'cache-control': 'no-cache',
    ...extraHeaders,
  });
  createReadStream(abs).pipe(res);
  return true;
}

// ---------------------------------------------------------------------------
// Testkatalog via `playwright test --list --reporter=json`
// ---------------------------------------------------------------------------
async function loadCategories(): Promise<CategoryDef[]> {
  try {
    const raw = await fs.readFile(path.join(__dirname, 'categories.json'), 'utf-8');
    const parsed = JSON.parse(raw) as { categories?: CategoryDef[] };
    return parsed.categories ?? [];
  } catch {
    return [];
  }
}

/** Jüngste Änderung an Testdateien und Konfiguration (ms). Quellen des Katalogs: tests/, fixtures/titles, Config, Kategorien. */
async function newestCatalogSource(): Promise<number> {
  let newest = 0;
  const visit = async (p: string): Promise<void> => {
    let st;
    try { st = await fs.stat(p); } catch { return; }
    if (st.isDirectory()) {
      if (path.basename(p) === '__snapshots__') return;
      for (const e of await fs.readdir(p)) await visit(path.join(p, e));
    } else if (/\.(ts|json)$/.test(p)) {
      newest = Math.max(newest, st.mtimeMs);
    }
  };
  await Promise.all([
    visit(path.join(SUITE_ROOT, 'tests')),
    visit(path.join(SUITE_ROOT, 'fixtures', 'titles.ts')),
    visit(path.join(SUITE_ROOT, 'playwright.config.ts')),
    visit(path.join(__dirname, 'categories.json')),
  ]);
  return newest;
}
let catalogLoadedAt = 0;
async function loadCatalog(force = false): Promise<TestCatalog> {
  // Der Katalog wird einmal gelesen und gemerkt. Geänderte oder neue Tests lädt der Server von selbst nach,
  // sonst zeigte ein länger laufendes Cockpit die alte Liste (30.11.2026: 109 statt 135 Tests).
  if (catalogCache && !force && (await newestCatalogSource()) <= catalogLoadedAt) {
    return catalogCache;
  }
  const categories = await loadCategories();
  return new Promise((resolve, reject) => {
    execFile(
      PW_BIN,
      ['test', '--list', '--reporter=json'],
      {
        cwd: SUITE_ROOT,
        maxBuffer: 20 * 1024 * 1024,
        // Das Firefox-Projekt ist sonst aus (siehe playwright.config.ts). Das Cockpit führt es als eigene Kategorie.
        env: { ...process.env, FIREFOX: '1', FIREFOX_BASELINES: '1' },
      },
      (err, stdout) => {
        // `--list` liefert JSON auf stdout; ein non-zero exit kommt vor, wenn
        // Tests nur "listbar" aber nicht lauffähig sind -> stdout trotzdem lesen.
        try {
          const json = JSON.parse(stdout);
          catalogCache = parseCatalog(json, categories);
          catalogLoadedAt = Date.now();
          resolve(catalogCache);
        } catch {
          reject(err ?? new Error('Konnte Testkatalog nicht parsen.'));
        }
      },
    );
  });
}

// ---------------------------------------------------------------------------
// SSE
// ---------------------------------------------------------------------------
function sseInit(res: ServerResponse): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
}

function sseSend(res: ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function broadcast(run: ActiveRun, event: string, data: unknown): void {
  for (const client of run.clients) {
    sseSend(client, event, data);
  }
}

/** Obergrenze fürs gepufferte Backlog (für spät verbundene SSE-Clients). */
const MAX_LOG_BACKLOG_BYTES = 256 * 1024;

/**
 * Begrenzt das Log-Backlog auf ~MAX_LOG_BACKLOG_BYTES, indem vorne (älteste
 * Chunks) abgeschnitten wird. Verhindert unbegrenztes Wachstum bei langen
 * Läufen; live gestreamte Ausgabe ist davon nicht betroffen.
 */
function trimLogBacklog(run: ActiveRun): void {
  let total = 0;
  for (const chunk of run.logBuffer) {
    total += chunk.length;
  }
  while (total > MAX_LOG_BACKLOG_BYTES && run.logBuffer.length > 1) {
    total -= run.logBuffer.shift()!.length;
  }
}

// ---------------------------------------------------------------------------
// Lauf starten
// ---------------------------------------------------------------------------
/**
 * Startet Playwrights UI-Mode (`--ui`) als eigenständigen Prozess. Kein
 * activeRun, kein Reporter-Override, kein Streaming: der Prozess lebt, bis der
 * Nutzer das UI-Mode-Fenster schließt. env (AEM_BASE_URL/AEM_ENV) wird gesetzt,
 * Credentials erbt der Prozess aus der .env.
 */
function startUiMode(req: RunRequest): void {
  const built = buildRun(req); // enthält `--ui` + optionale Projekte/Filter
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...built.env };
  const child = spawn(PW_BIN, built.args, {
    cwd: SUITE_ROOT,
    env: childEnv,
    detached: true,
    stdio: 'ignore',
  });
  child.on('error', () => {
    // Startfehler bewusst ignorieren (kein SSE-Kanal im UI-Mode).
  });
  child.unref();
}

async function startRun(req: RunRequest): Promise<{ id: string; uiMode?: boolean }> {
  if (activeRun && !activeRun.finished) {
    throw new CodedError('run.busy', 'Es läuft bereits ein Test. Bitte warten oder abbrechen.');
  }

  // Spezialpfad UI-Mode: Playwrights eigene Oberfläche (`--ui`) ist ein
  // eigenständiger Dauerläufer ohne Report/Stream. Darum NICHT als activeRun
  // führen (würde weitere Läufe blockieren) und keinen Reporter erzwingen:
  // Prozess detached starten, sofort zurückkehren.
  if (req.uiMode) {
    startUiMode(req);
    return { id: 'ui', uiMode: true };
  }

  const id = randomUUID();
  const runDir = path.join(RUNS_DIR, id);
  await fs.mkdir(runDir, { recursive: true });
  const reportPath = path.join(runDir, 'report.json');
  const htmlDir = path.join(runDir, 'html');
  const artifactsDir = path.join(runDir, 'artifacts');

  const built = buildRun(req);
  // JSON-Report + HTML-Report lauf-spezifisch; Artefakte (Traces, Screenshots,
  // Videos) ebenfalls in das Lauf-Verzeichnis, damit sie beim Löschen des Laufs
  // mitentfernt werden und nicht den gemeinsamen test-results/-Ordner belasten.
  // Playwright-Flag: --output (nicht --output-dir, das ist kein gültiges Flag).
  // Eigener Live-Reporter statt `list`/`line`: schreibt den Teststart sofort
  // ("[n/m] … › Titel") und hängt Ergebnis + Dauer an dieselbe Zeile an.
  const args = [...built.args, `--reporter=${LIVE_REPORTER},json,html`, '--output', artifactsDir];

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...built.env,
    PLAYWRIGHT_JSON_OUTPUT_NAME: reportPath,
    PLAYWRIGHT_HTML_OUTPUT_DIR: htmlDir,
    // Playwright würde den HTML-Report nach dem Lauf im Browser öffnen wollen;
    // das unterbinden, der Button öffnet ihn über das Cockpit.
    PLAYWRIGHT_HTML_OPEN: 'never',
    // Dialog-Capture: aktiviert den Capture-Modus in dialog-capture.spec.ts.
    ...(req.captureDialogs ? { CAPTURE_DIALOGS: '1' } : {}),
  };

  const selection =
    (req.tests?.length ? `${req.tests.length} Test(s)` : '') ||
    (req.files?.length ? `${req.files.length} Datei(en)` : '') ||
    (req.projects?.length ? req.projects.join(', ') : 'alle');

  const meta: RunMeta = {
    id,
    startedAt: new Date().toISOString(),
    environment: req.environment?.label,
    environmentId: req.environment?.id,
    selection,
    status: 'running',
    originalRequest: {
      tests: req.tests,
      files: req.files,
      projects: req.projects,
      grep: req.grep || undefined,
    },
    settings: runSettingsFrom(req),
  };
  await fs.writeFile(path.join(runDir, 'meta.json'), JSON.stringify(meta, null, 2));

  const child = spawn(PW_BIN, args, { cwd: SUITE_ROOT, env: childEnv });

  const run: ActiveRun = {
    id,
    child,
    clients: new Set(),
    logBuffer: [],
    meta,
    reportPath,
    finished: false,
  };
  activeRun = run;

  // Vorschau als erste Log-Zeile (ohne Secrets, env enthält nur baseUrl/env).
  const header = `$ ${built.preview}\n`;
  run.logBuffer.push(header);

  const onData = (buf: Buffer) => {
    const text = buf.toString('utf-8');
    run.logBuffer.push(text);
    trimLogBacklog(run);
    broadcast(run, 'log', text);
  };
  child.stdout?.on('data', onData);
  child.stderr?.on('data', onData);

  child.on('close', async (code) => {
    run.finished = true;
    // Einen vom Nutzer angeforderten Abbruch NICHT mit passed/failed
    // überschreiben: SIGTERM liefert code != 0, wäre sonst fälschlich "failed".
    const status =
      run.meta.status === 'cancelled'
        ? 'cancelled'
        : code === 0
          ? 'passed'
          : 'failed';
    run.meta.status = status;

    // Report lesen und Summary/Blocker ableiten.
    let blocker: string | undefined;
    let blockerInfo: BlockerInfo | undefined;
    try {
      const raw = JSON.parse(await fs.readFile(reportPath, 'utf-8'));
      const view = buildReportView(raw);
      run.meta.summary = {
        total: view.summary.total,
        passed: view.summary.passed,
        failed: view.summary.failed,
        flaky: view.summary.flaky,
      };
      blocker = detectBlocker(view);
      blockerInfo = detectBlockerInfo(view);
    } catch {
      // Kein Report (z.B. früher Abbruch) -> Summary bleibt leer.
    }

    await fs.writeFile(
      path.join(runDir, 'meta.json'),
      JSON.stringify(run.meta, null, 2),
    );
    // Größe nach dem Schreiben der finalen meta.json berechnen.
    run.meta.sizeBytes = await dirSizeBytes(runDir);
    await fs.writeFile(
      path.join(runDir, 'meta.json'),
      JSON.stringify(run.meta, null, 2),
    );
    broadcast(run, 'done', { id, code, status, blocker, blockerInfo });
    for (const client of run.clients) {
      client.end();
    }
    run.clients.clear();
  });

  child.on('error', (err) => {
    run.finished = true;
    run.meta.status = 'failed';
    broadcast(run, 'log', `\n[Fehler beim Start] ${err.message}\n`);
    broadcast(run, 'done', { id, code: -1, status: 'failed' });
  });

  return { id };
}

// ---------------------------------------------------------------------------
// Report/Historie lesen
// ---------------------------------------------------------------------------
async function readReportView(id: string): Promise<ReportView | undefined> {
  const reportPath = path.join(RUNS_DIR, id, 'report.json');
  if (!existsSync(reportPath)) {
    return undefined;
  }
  const raw = JSON.parse(await fs.readFile(reportPath, 'utf-8'));
  return buildReportView(raw);
}

async function listRuns(): Promise<RunMeta[]> {
  if (!existsSync(RUNS_DIR)) {
    return [];
  }
  const entries = await fs.readdir(RUNS_DIR, { withFileTypes: true });
  const metas: RunMeta[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const metaPath = path.join(RUNS_DIR, entry.name, 'meta.json');
    if (existsSync(metaPath)) {
      try {
        const meta = JSON.parse(await fs.readFile(metaPath, 'utf-8')) as RunMeta;
        // sizeBytes nachholen, falls beim Lauf noch nicht berechnet (ältere Läufe).
        if (typeof meta.sizeBytes !== 'number') {
          meta.sizeBytes = await dirSizeBytes(path.join(RUNS_DIR, entry.name));
        }
        // Läufe vor dem 19.11.2026 zählten Durchläufe zusammen und kannten
        // „instabil" nicht: Summary einmalig aus report.json neu berechnen und
        // zurückschreiben (laufende Läufe nicht anfassen).
        const reportPath = path.join(RUNS_DIR, entry.name, 'report.json');
        if (meta.status !== 'running' && meta.summary && meta.summary.flaky === undefined && existsSync(reportPath)) {
          try {
            const s = buildReportView(JSON.parse(await fs.readFile(reportPath, 'utf-8'))).summary;
            meta.summary = { total: s.total, passed: s.passed, failed: s.failed, flaky: s.flaky };
            await fs.writeFile(metaPath, JSON.stringify(meta, null, 2));
          } catch {
            // defekter Report: alte Summary behalten
          }
        }
        // Kurzfassungen vor dem Zähler `intensive` (07.12.2026): aus den gespeicherten Auswertungen ergänzen, nur in der Antwort.
        if (meta.analysis && meta.analysis.intensive === undefined) {
          meta.analysis.intensive = countIntensive(await readSaved(path.join(RUNS_DIR, entry.name)));
        }
        metas.push(meta);
      } catch {
        // defekte meta.json überspringen
      }
    }
  }
  return sortRunsNewestFirst(metas);
}

/**
 * Lauf-ID des neuesten Laufs, der einen HTML-Report (html/index.html) hat.
 * Aus dem Dateisystem ermittelt -> überlebt einen Server-Neustart.
 */
async function latestRunWithHtmlReport(): Promise<string | undefined> {
  const runs = await listRuns(); // bereits neueste zuerst
  for (const run of runs) {
    if (existsSync(path.join(RUNS_DIR, run.id, 'html', 'index.html'))) {
      return run.id;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Attachment-/Snapshot-Pfade in URLs übersetzen
// ---------------------------------------------------------------------------
/**
 * Übersetzt einen absoluten Artefakt-Pfad in eine /files/runs-URL.
 * Artefakte liegen jetzt lauf-spezifisch unter cockpit/runs/<id>/artifacts/.
 */
function toArtifactUrl(runId: string, absPath: string): string | undefined {
  const runDir = path.join(RUNS_DIR, runId);
  const resolved = path.resolve(absPath);
  if (resolved.startsWith(runDir + path.sep)) {
    return `/files/runs/${runId}/${path.relative(runDir, resolved).split(path.sep).join('/')}`;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Einstellungen der KI-Analyse
// ---------------------------------------------------------------------------
const PRESETS_FILE = path.join(__dirname, 'analysis', 'presets.json');
/** Anzeigename des Dienstes (Voreinstellung), Rückfall der Anbietertyp. */
async function presetLabelOf(presetId: string, provider: string): Promise<string> {
  try {
    const list = (JSON.parse(await fs.readFile(PRESETS_FILE, 'utf-8')) as { presets?: { id: string; label: string }[] }).presets ?? [];
    return list.find((p) => p.id === presetId)?.label ?? provider;
  } catch {
    return provider;
  }
}

/** Voreinstellung nach Id; fehlt die Datei oder die Id, gibt es keine (dann keine Bilddateien). */
async function presetOf(presetId: string): Promise<{ imageFiles?: boolean } | undefined> {
  try {
    const list = (JSON.parse(await fs.readFile(PRESETS_FILE, 'utf-8')) as { presets?: { id: string; imageFiles?: boolean }[] }).presets ?? [];
    return list.find((p) => p.id === presetId);
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Chat-Tab: Agenten-Programm mit den MCP-Werkzeugen (cockpit/agent/chat.ts). Je Gespräch ein eigener Arbeitsordner.
// ---------------------------------------------------------------------------
// Eigener Ordner je Cockpit (Port): Ein zweites Cockpit räumt beim Start nur seine eigenen Gespräche weg.
const chats = new ChatSessions((sessionId) => ({
  command: path.join(SUITE_ROOT, 'node_modules', '.bin', 'tsx'),
  args: [path.join(__dirname, 'agent', 'mcp.ts')],
  env: { AEM_AGENT_WRITE: 'propose', AEM_CHAT_SESSION: sessionId, COCKPIT_PORT: String(PORT) },
}), path.join(tmpdir(), `aem-cockpit-chat-${PORT}`));
// Reste früherer Starts (Prozess hart beendet) beim Start entfernen: Gespräche überleben keinen Neustart.
void fs.rm(chats.root, { recursive: true, force: true }).catch(() => undefined);
const CHAT_MAX_MESSAGE = 4000;

/**
 * Legt die Auswertung des Assistenten am Lauf ab (`analysis-ai.json`, wie die KI-Analyse). Nur für einen bestehenden,
 * beendeten Lauf und eine nicht leere Antwort. Liefert die Kennung des Eintrags oder undefined.
 */
async function saveChatEvaluation(
  runId: string, answer: string, engineLabel: string, engineId: string, lang: 'de' | 'en', opt: { intensive?: boolean; images?: number } = {},
): Promise<{ id: string; failed: number } | undefined> {
  const text = answer.trim().slice(0, 20_000);
  if (!RUN_ID.test(runId) || !text) return undefined;
  const runDir = path.join(RUNS_DIR, runId);
  if (!existsSync(path.join(runDir, 'meta.json')) || (activeRun && !activeRun.finished && activeRun.id === runId)) return undefined;
  try {
    const view = await readReportView(runId);
    const analysis = view ? await analyzeRun(view, await loadRules(RULES_FILE), (abs) => abs) : { failed: 0, groups: [] };
    const { entry } = await appendSaved(runDir, {
      createdAt: new Date().toISOString(),
      lang,
      provider: 'assistant',
      preset: `assistant-${engineId}`,
      service: lang === 'en' ? `Assistant (${engineLabel})` : `Assistent (${engineLabel})`,
      model: '',
      images: opt.images ?? 0,
      failed: analysis.failed,
      groups: Object.fromEntries(analysis.groups.map((g) => [g.classId, g.items.length])),
      text,
      ...(opt.intensive ? { mode: 'intensive' as const } : {}),
    });
    return { id: entry.id, failed: analysis.failed };
  } catch (err) {
    console.error('[chat] Auswertung nicht gespeichert:', (err as Error).message);
    return undefined;
  }
}

/** Beendete Läufe mit Testzeilen (neueste zuerst), optional nur einer Umgebung (Kennung `dev`/`test`). Für Verlauf und Vergleich des Assistenten. */
async function finishedRunRows(environment: string | undefined, limit: number): Promise<PreviousRun[]> {
  const out: PreviousRun[] = [];
  for (const r of await listRuns()) {
    if (out.length >= limit) break;
    if (r.status === 'running' || r.status === 'cancelled') continue;
    if (environment && (r.environmentId ?? (r.environment ?? '').toLowerCase().split(/[\s(]/)[0]) !== environment) continue;
    const v = await readReportView(r.id).catch(() => undefined);
    if (v) out.push({ runId: r.id, startedAt: r.startedAt, rows: v.rows });
  }
  return out;
}

/** Git ohne Shell im Projektordner (nur lesende Unterbefehle werden vom Aufrufer gewählt). */
const gitRead = (args: string[]) => new Promise<string>((resolve, reject) => {
  execFile('git', args, { cwd: SUITE_ROOT, timeout: 10_000, maxBuffer: 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
});

/**
 * Belege zu einem Lauf: regelbasierte Analyse, volle Meldungen und der Verlauf der fehlgeschlagenen Tests in den letzten
 * `HISTORY_RUNS` beendeten Läufen derselben Umgebung davor (Umgebungskennung, bei älteren Läufen das Label).
 */
async function loadEvidence(runId: string) {
  const view = await readReportView(runId);
  if (!view) return undefined;
  const analysis = await analyzeRun(view, await loadRules(RULES_FILE), (abs) => abs, await knownFor(runId));
  const runs = await listRuns();
  const me = runs.find((r) => r.id === runId);
  const sameEnv = (r: RunMeta) => (me?.environmentId && r.environmentId ? me.environmentId === r.environmentId : !!me?.environment && r.environment === me.environment);
  const mine = me ? Date.parse(me.startedAt) : NaN;
  const earlier = analysis.failed === 0 || !me ? [] : runs
    .filter((r) => r.id !== runId && sameEnv(r) && r.status !== 'running' && r.status !== 'cancelled' && Date.parse(r.startedAt) < mine)
    .slice(0, HISTORY_RUNS);
  const previous: PreviousRun[] = [];
  for (const r of earlier) {
    const v = await readReportView(r.id).catch(() => undefined);
    if (v) previous.push({ runId: r.id, startedAt: r.startedAt, rows: v.rows });
  }
  return buildEvidence({ runId, startedAt: me?.startedAt, environment: me?.environment, rows: view.rows, analysis, previous });
}

/** Startzeit und Umgebung eines Laufs für die Anzeige im Assistenten. */
async function runLabel(runId: string): Promise<{ startedAt?: string; environment?: string }> {
  try {
    const meta = JSON.parse(await fs.readFile(path.join(RUNS_DIR, runId, 'meta.json'), 'utf-8')) as RunMeta;
    return { startedAt: meta.startedAt, environment: meta.environment };
  } catch {
    return {};
  }
}

/** Liegt ein Programm im PATH? (ohne Shell) */
async function onPath(command: string): Promise<boolean> {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    try {
      await fs.access(path.join(dir, command), 1 /* X_OK */);
      return true;
    } catch { /* weiter */ }
  }
  return false;
}

/** Höchstens eine KI-Anfrage zugleich: schützt vor versehentlich vielen, kostenpflichtigen Aufrufen. */
let aiBusy = false;

/** Fehler der Einstellungen und der KI als JSON mit Code (das Cockpit übersetzt über `err.<code>`). */
function sendAiError(res: ServerResponse, err: unknown): void {
  if (err instanceof SettingsError) return sendJson(res, 400, { error: err.message, code: err.code, params: err.params });
  if (err instanceof AiError) return sendJson(res, err.code === 'timeout' ? 504 : 502, { error: err.message, code: `analysis.ai.${err.code}`, params: err.params });
  return sendJson(res, 500, { error: (err as Error).message });
}

/** Ordner, die der Dienst im Browser ausliefert: dort darf keine Einstellungsdatei liegen. */
const settingsContext = (): LocationContext => ({
  suiteRoot: SUITE_ROOT,
  envPath: process.env.COCKPIT_SETTINGS_FILE,
  servedDirs: [PUBLIC_DIR, RUNS_DIR, SNAPSHOT_ROOT, path.join(SUITE_ROOT, 'test-results'), path.join(SUITE_ROOT, 'playwright-report')],
});

/** Aktuelle Einstellungen samt Ort. Der Schlüssel bleibt im Dienst. */
async function currentAnalysisSettings(): Promise<{ location: Location; settings: AnalysisSettings }> {
  const location = await resolveLocation(settingsContext());
  return { location, settings: await readSettings(location.path) };
}

async function analysisSettingsView() {
  const { location, settings } = await currentAnalysisSettings();
  let presets: unknown[] = [];
  try {
    presets = (JSON.parse(await fs.readFile(PRESETS_FILE, 'utf-8')) as { presets?: unknown[] }).presets ?? [];
  } catch { /* fehlende oder defekte Voreinstellungen: der Dialog bietet dann nur „Eigener Befehl“ nicht an */ }
  const isDefault = location.path === path.join(SUITE_ROOT, '.env');
  return {
    location: { path: location.path, source: location.source, fixed: location.fixed, isDefault, defaultPath: path.join(SUITE_ROOT, '.env'), notIgnored: await isTrackedRisk(location.path, SUITE_ROOT) },
    settings: toPublic(settings),
    needsSetup: settings.setup === '' && !isComplete(settings),
    presets,
  };
}

/** Speichert Änderungen. Zieht der Speicherort um, wandern die Werte mit und verschwinden am alten Ort. */
async function saveAnalysisSettings(body: SettingsPatch & { location?: { path: string | null } }): Promise<void> {
  const ctx = settingsContext();
  const { location: oldLoc, settings: current } = await currentAnalysisSettings();
  const next = mergeSettings(current, body);
  let target = oldLoc.path;
  if (body.location !== undefined) {
    if (oldLoc.fixed) throw new SettingsError('settings.locationFixed', 'Der Speicherort ist durch COCKPIT_SETTINGS_FILE festgelegt.', {});
    target = body.location.path === null ? path.join(SUITE_ROOT, '.env') : await validateLocationPath(body.location.path, ctx);
  }
  await writeSettings(target, next);
  if (target !== oldLoc.path) {
    await writePointer(ctx, target === path.join(SUITE_ROOT, '.env') ? null : target);
    await removeSettingsFrom(oldLoc.path);
  }
}

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RULES_FILE = path.join(__dirname, 'analysis', 'rules.json');
// Überschreibbar für Tests, damit sie nicht in die echte Sammlung schreiben.
/** Abrufe des Assistenten: höchstens 30 in 10 Minuten. */
const PROBE_MAX = 30;
const PROBE_WINDOW_MS = 10 * 60_000;
const probeLog: number[] = [];
const ISSUES_DIR = process.env.COCKPIT_ISSUES_DIR ? path.resolve(process.env.COCKPIT_ISSUES_DIR) : path.join(SUITE_ROOT, 'docs', 'probleme');

/** Problem-Sammlung (nur lesend) und Umgebungskennung des Laufs. Läufe ohne Kennung bekommen nur Einträge für „alle“. */
async function knownFor(runId: string): Promise<KnownIssueInput> {
  let env: string | undefined;
  try { env = (JSON.parse(await fs.readFile(path.join(RUNS_DIR, runId, 'meta.json'), 'utf-8')) as RunMeta).environmentId; } catch { /* ohne Kennung */ }
  return { issues: await loadKnownIssues(ISSUES_DIR), env };
}
const SNAPSHOT_ROOT = path.join(SUITE_ROOT, 'tests', '__snapshots__');

/** Wie `toArtifactUrl`, zusätzlich für die Baselines (liegen außerhalb des Laufordners). */
function toFileUrl(runId: string, absPath: string): string | undefined {
  const inRun = toArtifactUrl(runId, absPath);
  if (inRun) return inRun;
  const resolved = path.resolve(absPath);
  if (resolved.startsWith(SNAPSHOT_ROOT + path.sep)) {
    return `/files/snapshots/${path.relative(SNAPSHOT_ROOT, resolved).split(path.sep).map(encodeURIComponent).join('/')}`;
  }
  return undefined;
}

/**
 * Summiert rekursiv alle Dateigrößen eines Verzeichnisses.
 * Gibt 0 zurück, wenn das Verzeichnis nicht existiert oder nicht lesbar ist.
 */
async function dirSizeBytes(dir: string): Promise<number> {
  let total = 0;
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        total += await dirSizeBytes(full);
      } else {
        const s = await fs.stat(full).catch(() => null);
        if (s) total += s.size;
      }
    }
  } catch { /* Verzeichnis nicht vorhanden oder nicht lesbar */ }
  return total;
}

// ---------------------------------------------------------------------------
// Request-Routing
// ---------------------------------------------------------------------------
async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const pathname = url.pathname;

  // Alle API-Routen nur vom eigenen Rechner: Host-Prüfung gegen DNS-Rebinding, Origin-Prüfung gegen fremde Webseiten
  // (sonst könnte eine Webseite per text/plain-POST Läufe starten, Seiten löschen oder den Dienst beenden).
  if (pathname.startsWith('/api/') && !isLocalRequest(req.headers)) {
    return sendJson(res, 403, { error: 'Nur vom eigenen Rechner erlaubt.', code: 'settings.forbidden' });
  }

  // ---- API ----
  if (pathname === '/api/tests' && req.method === 'GET') {
    const force = url.searchParams.get('refresh') === '1';
    const catalog = await loadCatalog(force);
    return sendJson(res, 200, catalog);
  }

  if (pathname === '/api/environments' && req.method === 'GET') {
    try {
      const raw = await fs.readFile(path.join(__dirname, 'environments.json'), 'utf-8');
      return sendJson(res, 200, { ...JSON.parse(raw), serverStartId: SERVER_START_ID });
    } catch (err) {
      return sendJson(res, 500, {
        error: `environments.json konnte nicht gelesen werden: ${(err as Error).message}`,
        code: 'environments.unreadable',
        params: { message: (err as Error).message },
      });
    }
  }

  // Problem-Sammlung: lesen (Liste, Eintrag) und nach Bestätigung des Nutzers schreiben (nie durch den Agenten).
  if (pathname === '/api/issues' && req.method === 'GET') {
    return sendJson(res, 200, { issues: (await loadKnownIssues(ISSUES_DIR)).map(issueSummary) });
  }
  const issueMatch = pathname.match(/^\/api\/issues\/(PB-\d{3,})$/);
  if (issueMatch && req.method === 'GET') {
    const found = (await loadKnownIssues(ISSUES_DIR)).find((i) => i.id === issueMatch[1]);
    if (!found) return sendJson(res, 404, { error: `Der Eintrag ${issueMatch[1]} existiert nicht.`, code: 'issues.notFound', params: { id: issueMatch[1] } });
    return sendJson(res, 200, { ...issueSummary(found), what: found.what, why: found.why, steps: found.steps, action: found.action, body: found.body });
  }
  if (pathname === '/api/issues' && req.method === 'POST') {
    try {
      const body = await readJsonBody<{ draft?: unknown }>(req);
      return sendJson(res, 201, await saveIssue(ISSUES_DIR, body.draft));
    } catch (err) {
      if (err instanceof IssueError) {
        const status = err.code === 'issues.duplicate' ? 409 : err.code === 'issues.notFound' ? 404 : err.code === 'issues.writeFailed' ? 500 : 400;
        return sendJson(res, status, { error: err.message, code: err.code, params: err.params });
      }
      return sendJson(res, 400, { error: (err as Error).message, code: 'issues.invalid', params: {} });
    }
  }

  // Lesender Abruf der Publish-Adresse einer eigenen Umgebung für den Assistenten (Prüfen gegen den Ist-Stand). Nur GET, nur Pfad,
  // keine Weiterleitung, keine Anmeldung; die Adresse kommt aus environments.json, nie vom Aufrufer.
  if ((pathname === '/api/probe' || pathname === '/api/probe/compare') && req.method === 'POST') {
    const compare = pathname === '/api/probe/compare';
    const now = Date.now();
    while (probeLog.length && now - probeLog[0] > PROBE_WINDOW_MS) probeLog.shift();
    if (probeLog.length + (compare ? 1 : 0) >= PROBE_MAX) return sendJson(res, 429, { error: 'Zu viele Abrufe in kurzer Zeit. Bitte warten.', code: 'probe.limit', params: { max: PROBE_MAX } });
    try {
      const body = await readJsonBody<{ environment?: unknown; path?: unknown }>(req);
      const preset = (await readPresets()).find((e) => e.id === body.environment);
      if (!preset) return sendJson(res, 400, { error: 'Unbekannte Umgebung.', code: 'probe.invalid', params: {} });
      const base = (preset.publishUrl ?? '').trim();
      if (!/^https:\/\//i.test(base)) return sendJson(res, 400, { error: 'Diese Umgebung hat keine Publish-Adresse (https).', code: 'probe.invalid', params: {} });
      probeLog.push(now);
      if (compare) {
        probeLog.push(now); // zwei Abrufe
        return sendJson(res, 200, { environment: preset.id, path: body.path, ...(await comparePages(base, String(body.path ?? ''))) });
      }
      return sendJson(res, 200, { environment: preset.id, path: body.path, ...(await probe(base, String(body.path ?? ''))) });
    } catch (err) {
      if (err instanceof ProbeError) return sendJson(res, err.code === 'probe.failed' ? 502 : 400, { error: err.message, code: err.code, params: err.params });
      return sendJson(res, 400, { error: (err as Error).message, code: 'probe.invalid', params: {} });
    }
  }

  // Lesende Hilfen für den Assistenten (Messverlauf, Laufvergleich, Testquelltext, Baseline-Stand). Keine schreibt etwas.
  if (pathname === '/api/metric-history' && req.method === 'GET') {
    const test = (url.searchParams.get('test') ?? '').trim();
    const env = url.searchParams.get('environment') ?? undefined;
    if (test.length < 2 || test.length > 200 || (env !== undefined && !/^[a-z]{2,12}$/.test(env))) return sendJson(res, 400, { error: 'Test (2 bis 200 Zeichen) und Umgebung (dev oder test) angeben.', code: 'insight.invalid', params: {} });
    const limit = Math.min(30, Math.max(2, Number(url.searchParams.get('limit')) || 15));
    return sendJson(res, 200, { environment: env ?? 'alle', ...metricHistory(test, await finishedRunRows(env, limit)) });
  }

  if (pathname === '/api/compare-runs' && req.method === 'GET') {
    const [a, b] = [url.searchParams.get('from') ?? '', url.searchParams.get('to') ?? ''];
    if (!RUN_ID.test(a) || !RUN_ID.test(b)) return sendJson(res, 400, { error: 'Zwei gültige Lauf-IDs angeben.', code: 'insight.invalid', params: {} });
    const runs = await listRuns();
    const rows = async (id: string): Promise<PreviousRun | undefined> => {
      const v = await readReportView(id).catch(() => undefined);
      const m = runs.find((r) => r.id === id);
      return v && m ? { runId: id, startedAt: m.startedAt, rows: v.rows } : undefined;
    };
    const [from, to] = [await rows(a), await rows(b)];
    if (!from || !to) return sendJson(res, 404, { error: 'Ein Lauf hat keinen Bericht.', code: 'report.missing', params: {} });
    const label = (id: string) => runs.find((r) => r.id === id)?.environment;
    return sendJson(res, 200, { ...compareRuns(from, to), environments: { from: label(a), to: label(b) } });
  }

  if (pathname === '/api/test-source' && req.method === 'GET') {
    try {
      const num = (k: string) => (url.searchParams.has(k) ? Number(url.searchParams.get(k)) : undefined);
      return sendJson(res, 200, await readSource(SUITE_ROOT, url.searchParams.get('file') ?? '', { line: num('line'), from: num('from'), to: num('to') }));
    } catch (err) {
      if (err instanceof RepoInfoError) return sendJson(res, err.code === 'source.notFound' ? 404 : 400, { error: err.message, code: err.code, params: {} });
      return sendJson(res, 500, { error: (err as Error).message, code: 'source.failed', params: {} });
    }
  }

  if (pathname === '/api/baseline-info' && req.method === 'GET') {
    try {
      const env = url.searchParams.get('environment');
      if (env !== 'dev' && env !== 'test') return sendJson(res, 400, { error: 'Umgebung dev oder test angeben.', code: 'baseline.invalid', params: {} });
      return sendJson(res, 200, await baselineInfo(SUITE_ROOT, env, url.searchParams.get('name') ?? '', gitRead));
    } catch (err) {
      if (err instanceof RepoInfoError) return sendJson(res, 400, { error: err.message, code: err.code, params: {} });
      return sendJson(res, 500, { error: (err as Error).message, code: 'baseline.failed', params: {} });
    }
  }

  // Identifikation: so erkennt ein zweiter Start, dass auf dem Port UNSERE
  // Cockpit läuft (und nicht ein fremder Prozess). Schnell, ohne Playwright.
  if (pathname === '/api/ping' && req.method === 'GET') {
    return sendJson(res, 200, { app: 'aem-test-cockpit', pid: process.pid });
  }

  // Status: Gibt zurück ob ein Lauf aktiv ist (für die Reconnect-Logik nach
  // einem Browser-Refresh). Der Client kann sich so wieder in den SSE-Stream
  // einklinken, ohne den laufenden Test zu unterbrechen.
  if (pathname === '/api/status' && req.method === 'GET') {
    if (activeRun && !activeRun.finished) {
      return sendJson(res, 200, {
        activeRunId: activeRun.id,
        status: 'running',
        selection: activeRun.meta.selection,
        environment: activeRun.meta.environment,
        startedAt: activeRun.meta.startedAt,
      });
    }
    return sendJson(res, 200, { activeRunId: null, status: 'idle' });
  }

  if (pathname === '/api/shutdown' && req.method === 'POST') {
    sendJson(res, 200, { stopping: true });
    // Erst antworten, dann herunterfahren (Client kann die UI umschalten).
    setTimeout(() => shutdown('UI-Anfrage'), 150);
    return;
  }

  if (pathname === '/api/preview' && req.method === 'POST') {
    const body = await readJsonBody<RunRequest>(req);
    return sendJson(res, 200, { preview: buildRun(body).preview });
  }

  if (pathname === '/api/run' && req.method === 'POST') {
    try {
      const body = await readJsonBody<RunRequest>(req);
      // grep ist ein Playwright-Regex: ungültiges Muster vor dem Start abfangen,
      // sonst scheitert der Lauf mit einer kryptischen Regex-Fehlermeldung.
      const grepError = validateGrep(body.grep);
      if (grepError) {
        return sendJson(res, 400, {
          error: `Ungültiger Filter (--grep): ${grepError}`,
          code: 'grep.invalid',
          params: { message: grepError },
        });
      }
      const result = await startRun(body);
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 409, {
        error: (err as Error).message,
        ...(err instanceof CodedError ? { code: err.code, params: err.params } : {}),
      });
    }
  }

  const streamMatch = pathname.match(/^\/api\/run\/([^/]+)\/stream$/);
  if (streamMatch && req.method === 'GET') {
    const id = streamMatch[1];
    if (!activeRun || activeRun.id !== id) {
      // Lauf schon beendet -> gepuffertes Log gibt es nicht mehr; Done melden.
      sseInit(res);
      sseSend(res, 'done', { id, note: 'Lauf nicht mehr aktiv.' });
      res.end();
      return;
    }
    sseInit(res);
    // Backlog senden, dann Client registrieren.
    sseSend(res, 'log', activeRun.logBuffer.join(''));
    activeRun.clients.add(res);
    req.on('close', () => activeRun?.clients.delete(res));
    return;
  }

  const cancelMatch = pathname.match(/^\/api\/run\/([^/]+)\/cancel$/);
  if (cancelMatch && req.method === 'POST') {
    const id = cancelMatch[1];
    if (activeRun && activeRun.id === id && !activeRun.finished) {
      activeRun.meta.status = 'cancelled';
      activeRun.child.kill('SIGTERM');
      return sendJson(res, 200, { cancelled: true });
    }
    return sendJson(res, 404, { error: 'Kein aktiver Lauf mit dieser ID.', code: 'run.notActive' });
  }

  const reportMatch = pathname.match(/^\/api\/run\/([^/]+)\/report$/);
  if (reportMatch && req.method === 'GET') {
    let view: ReportView | undefined;
    try {
      view = await readReportView(reportMatch[1]);
    } catch (err) {
      return sendJson(res, 500, {
        error: `Report konnte nicht gelesen werden: ${(err as Error).message}`,
        code: 'report.unreadable',
        params: { message: (err as Error).message },
      });
    }
    if (!view) {
      return sendJson(res, 404, { error: 'Kein Report für diesen Lauf.', code: 'report.missing' });
    }
    // Attachment-Pfade in URLs übersetzen.
    const rows = view.rows.map((row) => ({
      ...row,
      // Schlüssel des Tests in der Fehleranalyse (`?test=`): nur bei Fehlschlägen, Quelle ist dieselbe Funktion wie dort.
      ...analysisKeyField(row),
      attachments: row.attachments.map((a) => ({
        name: a.name,
        contentType: a.contentType,
        url: a.path ? toFileUrl(reportMatch[1], a.path) : undefined,
      })),
    }));
    return sendJson(res, 200, {
      rows,
      summary: view.summary,
      blocker: detectBlocker(view),
      blockerInfo: detectBlockerInfo(view),
    });
  }

  // Fehleranalyse (regelbasiert): Ursachenklassen, Gruppen und Bildkennzahlen der fehlgeschlagenen Tests.
  const analysisMatch = pathname.match(/^\/api\/run\/([^/]+)\/analysis$/);
  if (analysisMatch && req.method === 'GET') {
    const runId = analysisMatch[1];
    if (!RUN_ID.test(runId)) return sendJson(res, 400, { error: 'Ungültige Lauf-ID.', code: 'run.invalidId' });
    try {
      let view = await readReportView(runId);
      if (!view) return sendJson(res, 404, { error: 'Kein Report für diesen Lauf.', code: 'report.missing' });
      // `item`: nur dieser Test (eigenes Fenster mit einem Bildvergleich). Die übrigen Bilder werden nicht berechnet.
      const only = url.searchParams.get('item');
      if (only !== null) view = { ...view, rows: view.rows.filter((r) => analysisKey(r) === only) };
      const rules = await loadRules(RULES_FILE);
      const analysis = await analyzeRun(view, rules, (abs) => toFileUrl(runId, abs), await knownFor(runId));
      return sendJson(res, 200, { ...analysis, saved: await readSaved(path.join(RUNS_DIR, runId)) });
    } catch (err) {
      return sendJson(res, 500, {
        error: `Analyse nicht möglich: ${(err as Error).message}`,
        code: 'analysis.failed',
        params: { message: (err as Error).message },
      });
    }
  }

  // Nur die gespeicherten KI-Auswertungen eines Laufs (ohne etwas zu berechnen).
  const savedMatch = pathname.match(/^\/api\/run\/([^/]+)\/analysis\/saved$/);
  if (savedMatch && req.method === 'GET') {
    if (!RUN_ID.test(savedMatch[1])) return sendJson(res, 400, { error: 'Ungültige Lauf-ID.', code: 'run.invalidId' });
    return sendJson(res, 200, { saved: await readSaved(path.join(RUNS_DIR, savedMatch[1])) });
  }

  // Belegdaten für die Intensiv-Analyse des Testlotsen (nur lesend): alle fehlgeschlagenen Tests mit Verlauf.
  const evidenceMatch = pathname.match(/^\/api\/run\/([^/]+)\/evidence$/);
  if (evidenceMatch && req.method === 'GET') {
    const runId = evidenceMatch[1];
    if (!RUN_ID.test(runId)) return sendJson(res, 400, { error: 'Ungültige Lauf-ID.', code: 'run.invalidId' });
    try {
      const evidence = await loadEvidence(runId);
      if (!evidence) return sendJson(res, 404, { error: 'Kein Report für diesen Lauf.', code: 'report.missing' });
      return sendJson(res, 200, evidence);
    } catch (err) {
      return sendJson(res, 500, {
        error: `Belege nicht abrufbar: ${(err as Error).message}`, code: 'analysis.failed', params: { message: (err as Error).message },
      });
    }
  }

  // Bericht als Markdown-Datei: regelbasierte Auswertung plus gespeicherte KI-Auswertungen.
  const exportMatch = pathname.match(/^\/api\/run\/([^/]+)\/analysis\/export$/);
  if (exportMatch && req.method === 'GET') {
    const runId = exportMatch[1];
    if (!RUN_ID.test(runId)) return sendJson(res, 400, { error: 'Ungültige Lauf-ID.', code: 'run.invalidId' });
    try {
      const runDir = path.join(RUNS_DIR, runId);
      const view = await readReportView(runId);
      if (!view) return sendJson(res, 404, { error: 'Kein Report für diesen Lauf.', code: 'report.missing' });
      const meta = JSON.parse(await fs.readFile(path.join(runDir, 'meta.json'), 'utf-8')) as RunMeta;
      const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'de';
      const analysis = await analyzeRun(view, await loadRules(RULES_FILE), (abs) => abs, await knownFor(runId));
      const md = buildMarkdown({
        runId, environment: meta.environment ?? '', startedAt: meta.startedAt, summary: view.summary, analysis,
        saved: await readSaved(runDir), lang, dict: await loadDict(lang), baseUrl: PUBLIC_URL,
        redact: (text) => redact(text, { projectRoot: SUITE_ROOT, home: homedir() }),
      });
      res.writeHead(200, {
        'content-type': 'text/markdown; charset=utf-8',
        'content-disposition': `attachment; filename="${exportFileName(meta.environment ?? '', meta.startedAt, runId, lang)}"`,
        'cache-control': 'no-store',
      });
      return void res.end(md);
    } catch (err) {
      return sendJson(res, 500, { error: `Bericht nicht möglich: ${(err as Error).message}`, code: 'analysis.failed', params: { message: (err as Error).message } });
    }
  }

  // Einstellungen der KI-Analyse (Anbieter, Schlüssel, Einwilligung, Speicherort).
  if (pathname === '/api/settings/analysis' && (req.method === 'GET' || req.method === 'PUT')) {
    if (!isLocalRequest(req.headers)) {
      return sendJson(res, 403, { error: 'Nur vom eigenen Rechner erlaubt.', code: 'settings.forbidden' });
    }
    try {
      if (req.method === 'PUT') await saveAnalysisSettings(await readJsonBody<SettingsPatch & { location?: { path: string | null } }>(req));
      return sendJson(res, 200, await analysisSettingsView());
    } catch (err) {
      if (err instanceof SettingsError) return sendJson(res, 400, { error: err.message, code: err.code, params: err.params });
      return sendJson(res, 500, { error: (err as Error).message });
    }
  }

  // Verbindungstest mit den Angaben aus dem Dialog (werden dabei nicht gespeichert).
  if (pathname === '/api/settings/analysis/test' && req.method === 'POST') {
    if (!isLocalRequest(req.headers)) return sendJson(res, 403, { error: 'Nur vom eigenen Rechner erlaubt.', code: 'settings.forbidden' });
    try {
      const patch = await readJsonBody<SettingsPatch>(req);
      const next = mergeSettings((await currentAnalysisSettings()).settings, patch);
      if (!isComplete(next)) return sendJson(res, 400, { error: 'Die Angaben sind unvollständig.', code: 'analysis.ai.incomplete' });
      if (!consentValid(next)) return sendJson(res, 403, { error: 'Die Einwilligung fehlt.', code: 'analysis.ai.noConsent' });
      const answer = await callAi(next, { system: 'You are a connection test.', prompt: 'Reply with the single word OK.' });
      return sendJson(res, 200, { answer: answer.replace(/\s+/g, ' ').slice(0, 120) });
    } catch (err) {
      return sendAiError(res, err);
    }
  }

  // KI-Analyse: schickt die regelbasierte Analyse (ohne Pfade mit Benutzernamen, ohne Schlüssel) an den Dienst.
  const aiMatch = pathname.match(/^\/api\/run\/([^/]+)\/analysis\/ai$/);
  if (aiMatch && req.method === 'POST') {
    if (!isLocalRequest(req.headers)) return sendJson(res, 403, { error: 'Nur vom eigenen Rechner erlaubt.', code: 'settings.forbidden' });
    const runId = aiMatch[1];
    if (!RUN_ID.test(runId)) return sendJson(res, 400, { error: 'Ungültige Lauf-ID.', code: 'run.invalidId' });
    if (aiBusy) return sendJson(res, 409, { error: 'Es läuft bereits eine KI-Analyse.', code: 'analysis.ai.busy' });
    aiBusy = true;
    try {
      const body = await readJsonBody<{ lang?: string }>(req);
      const { settings } = await currentAnalysisSettings();
      if (!isComplete(settings)) return sendJson(res, 409, { error: 'Die KI ist nicht eingerichtet.', code: 'analysis.ai.notReady' });
      if (!consentValid(settings)) return sendJson(res, 403, { error: 'Die Einwilligung fehlt.', code: 'analysis.ai.noConsent' });
      const view = await readReportView(runId);
      if (!view) return sendJson(res, 404, { error: 'Kein Report für diesen Lauf.', code: 'report.missing' });
      // Pfade bleiben Pfade (kein URL-Mapper): Die Bildausschnitte werden lokal gelesen.
      const known = await knownFor(runId);
      const analysis = await analyzeRun(view, await loadRules(RULES_FILE), (abs) => abs, known);
      if (analysis.failed === 0) return sendJson(res, 400, { error: 'Kein Test ist fehlgeschlagen.', code: 'analysis.ai.nothing' });
      const clean = (text: string) => redact(text, { projectRoot: SUITE_ROOT, home: homedir(), secrets: [settings.apiKey] });
      const lang = body.lang === 'en' ? 'en' : 'de';
      // API-Dienste bekommen Bildausschnitte als Anhang, ein Programm (CLI) ganze Screenshots als Dateien im
      // Arbeitsordner, aber nur, wenn die Voreinstellung das vorsieht (`imageFiles`, im Spike geprüft).
      const isCli = settings.provider === 'cli';
      const cliFiles = settings.sendImages && isCli && (await presetOf(settings.preset))?.imageFiles === true
        ? await buildImageFiles(analysis)
        : { files: [], info: [] };
      const images = settings.sendImages && !isCli ? await buildImages(analysis) : [];
      const prompt = buildPrompt(analysis, { lang, redact: clean, files: cliFiles.info, inlineImages: images.length > 0, catalog: catalogFor(known.issues, known.env), allowIssueProposal: true });
      const text = await callAi(settings, {
        system: cliFiles.files.length ? SYSTEM_PROMPT_FILES : SYSTEM_PROMPT,
        prompt,
        images,
        files: cliFiles.files,
      });
      const imageCount = images.length || cliFiles.files.length;
      // Vorschläge für die Sammlung aus der Antwort lösen (geprüft, nur als Entwurf); der gespeicherte Text enthält sie nicht.
      const extracted = await extractProposals(text, ISSUES_DIR);
      // Dauerhaft am Lauf speichern: Dienst, Modell, Zeitpunkt und der Stand der regelbasierten Auswertung.
      const { entry } = await appendSaved(path.join(RUNS_DIR, runId), {
        createdAt: new Date().toISOString(),
        lang: body.lang === 'en' ? 'en' : 'de',
        provider: settings.provider,
        preset: settings.preset,
        service: await presetLabelOf(settings.preset, settings.provider),
        model: settings.model,
        images: imageCount,
        failed: analysis.failed,
        groups: Object.fromEntries(analysis.groups.map((g) => [g.classId, g.items.length])),
        text: extracted.text,
      });
      return sendJson(res, 200, { entry, issueProposals: extracted.proposals });
    } catch (err) {
      return sendAiError(res, err);
    } finally {
      aiBusy = false;
    }
  }

  // ---- Chat-Tab ----
  if (pathname === '/api/chat/engines' && req.method === 'GET') {
    const engines = await Promise.all(ENGINES.map(async (e) => ({ id: e.id, label: e.label, verified: e.verified, images: e.images, available: await onPath(e.command) })));
    return sendJson(res, 200, { engines });
  }

  // Vom MCP-Server (Vorschlagsmodus): ein vorgeschlagener Lauf. Das Cockpit entscheidet per `decideStart`, ob es ihn
  // direkt startet (ausdrückliche Bitte in einem Zug des Menschen), sonst startet ihn der Mensch per Schaltfläche.
  if (pathname === '/api/chat/proposals' && req.method === 'POST') {
    if (!isLocalRequest(req.headers)) return sendJson(res, 403, { error: 'Nur vom eigenen Rechner erlaubt.', code: 'settings.forbidden' });
    let proposal: RunProposal;
    let session: ChatSession | undefined;
    try {
      const body = await readJsonBody<{ sessionId?: string; proposal?: unknown }>(req);
      session = chats.get(String(body.sessionId ?? ''));
      proposal = chats.addProposal(String(body.sessionId ?? ''), body.proposal);
    } catch (err) {
      return sendJson(res, 400, { error: (err as Error).message, code: 'chat.proposalInvalid' });
    }
    const turn = session?.turn;
    const start = decideStart({
      explicit: proposal.explicit, kind: turn?.kind, startedThisTurn: turn?.started ?? false, runActive: !!activeRun && !activeRun.finished,
    });
    if (start && turn) {
      try {
        const preset = (await readPresets()).find((e) => e.id === proposal.environment);
        if (!preset) throw new Error(`Unbekannte Umgebung "${proposal.environment}".`);
        const grepError = validateGrep(proposal.grep);
        if (grepError) throw new Error(`Ungültiger Filter: ${grepError}`);
        turn.started = true;
        // Feste Werte wie im Reiter: unsichtbar, keine Baselines, ein Worker.
        const { id } = await startRun({
          environment: preset, files: proposal.files.length ? proposal.files : undefined, tests: proposal.tests, projects: proposal.projects, grep: proposal.grep,
          repeatEach: proposal.repeatEach, smokeGate: proposal.smokeGate, headed: false, slowMo: 0, workers: 1, updateSnapshots: false,
        });
        proposal.runId = id;
      } catch (err) {
        proposal.startError = (err as Error).message;
      }
    } else if (proposal.explicit && turn && (turn.started || (activeRun && !activeRun.finished))) {
      proposal.startError = turn.started ? 'In diesem Zug wurde schon ein Lauf gestartet.' : 'Es läuft bereits ein Lauf.';
    }
    turn?.send({ type: 'proposal', proposal });
    return sendJson(res, 200, { id: proposal.id, started: !!proposal.runId, runId: proposal.runId, startError: proposal.startError });
  }

  // Vom MCP-Server (Vorschlagsmodus): Vorschlag für einen Eintrag der Problem-Sammlung. Geprüft und als Karte an den Browser gesendet,
  // geschrieben wird nichts. Nur im Zug des Menschen; die Intensiv-Analyse (auto) legt nie etwas vor.
  if (pathname === '/api/chat/issue-proposals' && req.method === 'POST') {
    if (!isLocalRequest(req.headers)) return sendJson(res, 403, { error: 'Nur vom eigenen Rechner erlaubt.', code: 'settings.forbidden' });
    const body = await readJsonBody<{ sessionId?: string; draft?: unknown }>(req);
    const session = chats.get(String(body.sessionId ?? ''));
    const turn = session?.turn;
    if (!session || !turn) return sendJson(res, 409, { error: 'Es läuft kein Zug in diesem Gespräch.', code: 'chat.proposalInvalid' });
    if (turn.kind !== 'human') return sendJson(res, 409, { error: 'Vorschläge für die Sammlung gibt es nur in einem Gespräch mit dem Menschen.', code: 'chat.proposalInvalid' });
    if ((turn.issueProposals ?? 0) >= 5) return sendJson(res, 409, { error: 'In diesem Zug gibt es schon fünf Vorschläge.', code: 'chat.proposalInvalid' });
    try {
      const preview = await previewIssue(ISSUES_DIR, body.draft);
      // Ein neuer Eintrag mit ähnlichem Bestand bekommt keine Karte: erst die Änderung des bestehenden Eintrags vorschlagen.
      if (preview.mode === 'new' && preview.duplicates.length) return sendJson(res, 200, { proposed: false, duplicates: preview.duplicates });
      turn.issueProposals = (turn.issueProposals ?? 0) + 1;
      const proposal = { id: randomUUID(), draft: body.draft, preview };
      turn.send({ type: 'issueProposal', proposal });
      return sendJson(res, 200, { proposed: true, mode: preview.mode, id: preview.id });
    } catch (err) {
      if (err instanceof IssueError) return sendJson(res, 400, { error: err.message, code: err.code, params: err.params });
      return sendJson(res, 400, { error: (err as Error).message, code: 'chat.proposalInvalid' });
    }
  }
  // Vom MCP-Server (Vorschlagsmodus): Der Agent zeigt dem Menschen den Bildvergleich visueller Tests eines Laufs als Karte im Gespräch
  // (Baseline, Aufnahme, Unterschiede, Link zum eigenen Fenster). Instabile Tests zählen mit (Bilder des fehlgeschlagenen Versuchs). Nur lesend.
  if (pathname === '/api/chat/comparisons' && req.method === 'POST') {
    if (!isLocalRequest(req.headers)) return sendJson(res, 403, { error: 'Nur vom eigenen Rechner erlaubt.', code: 'settings.forbidden' });
    const body = await readJsonBody<{ sessionId?: string; runId?: unknown; test?: unknown }>(req);
    const turn = chats.get(String(body.sessionId ?? ''))?.turn;
    if (!turn) return sendJson(res, 409, { error: 'Es läuft kein Zug in diesem Gespräch.', code: 'chat.proposalInvalid' });
    const runId = String(body.runId ?? '');
    const needle = typeof body.test === 'string' ? body.test.trim().toLowerCase().slice(0, 200) : '';
    if (!RUN_ID.test(runId)) return sendJson(res, 400, { error: 'Ungültige Lauf-ID.', code: 'run.invalidId' });
    const view = await readReportView(runId);
    if (!view) return sendJson(res, 404, { error: 'Kein Report für diesen Lauf.', code: 'report.missing' });
    // Instabile Tests (erst im Retry bestanden) behalten Bilder des fehlgeschlagenen Versuchs: für den Vergleich wie rote Tests behandeln.
    const rows = view.rows
      .filter((r) => (r.status === 'failed' || r.status === 'timedOut' || (r.flaky && r.errorFromRetry)) && (!needle || r.title.toLowerCase().includes(needle) || (r.titleEn ?? '').toLowerCase().includes(needle)))
      .map((r) => (r.flaky ? { ...r, status: 'failed' as const } : r));
    const analysis = await analyzeRun({ ...view, rows }, await loadRules(RULES_FILE), (abs) => toFileUrl(runId, abs), await knownFor(runId));
    const items = analysis.groups.flatMap((g) => g.items).filter((i) => i.visual && (i.attachments.expected || i.attachments.actual || i.attachments.diff)).slice(0, 4);
    const label = await runLabel(runId);
    const flakyKeys = new Set(view.rows.filter((r) => r.flaky).map((r) => analysisKey(r)));
    if (items.length) {
      turn.send({
        type: 'comparison',
        card: {
          id: randomUUID(), runId, ...label,
          items: items.map((i) => ({
            key: i.key, title: i.title, attachments: i.attachments, ...(i.evidence.pixels !== undefined ? { pixels: i.evidence.pixels } : {}),
            ...(i.evidence.ratio !== undefined ? { ratio: i.evidence.ratio } : {}), flaky: flakyKeys.has(i.key),
          })),
        },
      });
    }
    return sendJson(res, 200, {
      shown: items.length,
      ...label,
      tests: items.map((i) => ({
        title: i.title, flaky: flakyKeys.has(i.key), ...(i.snapshot ? { snapshot: i.snapshot } : {}), evidence: i.evidence, ...(i.image ? { image: i.image } : {}),
        ...(i.failedRequests?.length ? { failedImageRequests: i.failedRequests.slice(0, 10) } : {}),
      })),
    });
  }
  // Vom MCP-Server: Der Agent hat einen Lauf gelesen (Bericht, Analyse, gespeicherte Auswertungen). Nur während eines Zugs.
  if (pathname === '/api/chat/reads' && req.method === 'POST') {
    if (!isLocalRequest(req.headers)) return sendJson(res, 403, { error: 'Nur vom eigenen Rechner erlaubt.', code: 'settings.forbidden' });
    const body = await readJsonBody<{ sessionId?: string; read?: { kind?: string; runId?: string; savedIds?: unknown } }>(req);
    const turn = chats.get(String(body.sessionId ?? ''))?.turn;
    const r = body.read ?? {};
    if (turn && ['report', 'analysis', 'saved'].includes(String(r.kind)) && RUN_ID.test(String(r.runId ?? '')) && turn.reads.length < 100) {
      const savedIds = Array.isArray(r.savedIds) ? r.savedIds.filter((x): x is string => typeof x === 'string').slice(0, 3) : [];
      turn.reads.push({ kind: String(r.kind), runId: String(r.runId).toLowerCase(), savedIds });
    }
    return sendJson(res, 200, { ok: true });
  }

  // Gibt es das Gespräch noch? (Nach einem Neustart des Cockpits nicht.)
  const chatSessionMatch = pathname.match(/^\/api\/chat\/session\/([0-9a-f-]{36})$/i);
  if (chatSessionMatch && req.method === 'GET') {
    return sendJson(res, 200, { exists: !!chats.get(chatSessionMatch[1]) });
  }

  if (pathname === '/api/chat/reset' && req.method === 'POST') {
    if (!isLocalRequest(req.headers)) return sendJson(res, 403, { error: 'Nur vom eigenen Rechner erlaubt.', code: 'settings.forbidden' });
    const { sessionId } = await readJsonBody<{ sessionId?: string }>(req);
    if (sessionId && !chats.busy) await chats.remove(sessionId);
    return sendJson(res, 200, { ok: true });
  }

  // Eine Nachricht. Antwort als NDJSON-Strom: session, chunk…, done (mit neuen Vorschlägen) oder error.
  if (pathname === '/api/chat' && req.method === 'POST') {
    if (!isLocalRequest(req.headers)) return sendJson(res, 403, { error: 'Nur vom eigenen Rechner erlaubt.', code: 'settings.forbidden' });
    const body = await readJsonBody<{ sessionId?: string; engine?: string; message?: string; lang?: string; kind?: string; runId?: string; mode?: string; images?: boolean }>(req);
    // Standard: vom Menschen. `auto` = Auswertung, die das Cockpit nach einem Lauf selbst schickt. `mode: 'intensive'` = vom
    // Menschen ausgelöste Intensiv-Analyse eines beendeten Laufs (immer `auto`: startet nie einen Lauf).
    let turn: ParsedTurn;
    try {
      turn = parseTurn(body);
      if (turn.mode === 'intensive' && (!existsSync(path.join(RUNS_DIR, turn.runId as string, 'meta.json')) || (activeRun && !activeRun.finished && activeRun.id === turn.runId))) {
        throw new ChatError('chat.deepInvalid', 'Die Intensiv-Analyse braucht einen beendeten Lauf.', {});
      }
    } catch (err) {
      if (err instanceof ChatError) return sendJson(res, 400, { error: err.message, code: err.code, params: err.params });
      throw err;
    }
    const kind: TurnKind = turn.kind;
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message || message.length > CHAT_MAX_MESSAGE) {
      return sendJson(res, 400, { error: `Die Nachricht ist leer oder länger als ${CHAT_MAX_MESSAGE} Zeichen.`, code: 'chat.messageInvalid', params: { max: String(CHAT_MAX_MESSAGE) } });
    }
    if (chats.busy) return sendJson(res, 409, { error: 'Der Agent beantwortet gerade eine andere Nachricht.', code: 'chat.busy' });
    const lang = body.lang === 'en' ? 'en' : 'de';
    let session = body.sessionId ? chats.get(body.sessionId) : undefined;
    if (!session) {
      const engine = engineById(String(body.engine ?? ''));
      if (!engine) return sendJson(res, 400, { error: 'Unbekannter Agent.', code: 'chat.engineUnknown' });
      session = await chats.create(engine, lang);
    }
    chats.busy = true;
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    const send = (obj: unknown) => { if (!res.writableEnded) res.write(`${JSON.stringify(obj)}\n`); };
    send({ type: 'session', sessionId: session.id, engine: session.engine.id });
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableFinished) abort.abort(); });
    const known = new Set(session.proposals.map((p) => p.id));
    session.turn = { kind, started: false, send, reads: [] };
    /** Screenshots, die für diesen Zug im Gesprächsordner liegen (nur Intensiv-Analyse mit Haken, siehe Task Bilder). */
    const evidenceFiles: EvidenceFile[] = [];
    try {
      await chats.prepare(session);
      // Screenshots nur bei Intensiv-Analyse mit Haken und Motor mit Bildunterstützung. Ohne beides: ohne Bilder weiter.
      if (turn.mode === 'intensive' && turn.images && session.engine.images) {
        const view = await readReportView(turn.runId as string);
        if (view) {
          const { files, info } = await buildImageFiles(await analyzeRun(view, await loadRules(RULES_FILE), (abs) => abs));
          const roles = new Map(info.map((i) => [i.file, i]));
          evidenceFiles.push(...await chats.addEvidence(session, files.map((f) => ({
            name: f.name, data: f.data, role: roles.get(f.name)?.role ?? 'diff', test: roles.get(f.name)?.test ?? '', change: roles.get(f.name)?.change,
          }))));
        }
      }
      // Intensiv: die Regeln hängt der Server an den kurzen Auslösetext (der Browser kann sie nicht ändern).
      const toSend = turn.mode === 'intensive' ? `${message}\n\n${intensivePrompt(lang, evidenceFiles)}` : message;
      const answer = await runTurn(session, toSend, { timeoutMs: turnTimeoutMs(turn.mode === 'normal' && turn.kind === 'human' && wantsDepth(message) ? 'intensive' : turn.mode), signal: abort.signal, onChunk: (text) => send({ type: 'chunk', text }), onTool: (text) => send({ type: 'tool', text }) });
      // Auswertungen dauerhaft am Lauf ablegen, wie eine KI-Analyse (Fehleranalyse, Historie, Bericht):
      // automatisch nach einem Lauf (`runId` vom Cockpit) oder wenn der Agent genau einen Lauf neu ausgewertet hat.
      const outcome = readOutcome(session.turn.reads);
      const target = kind === 'auto' && body.runId ? body.runId : outcome.saveTo;
      const saved = target
        ? await saveChatEvaluation(target, answer, session.engine.label, session.engine.id, lang, { intensive: turn.mode === 'intensive', images: evidenceFiles.length })
        : undefined;
      // Vorhandene Auswertungen, auf die der Agent verweist: das Cockpit zeigt die neueste mit „Erneut auswerten“.
      const savedRefs = [];
      for (const runId of outcome.refs.slice(0, 3)) {
        const [entry] = await readSaved(path.join(RUNS_DIR, runId));
        if (entry) savedRefs.push({ runId, ...(await runLabel(runId)), failed: entry.failed, entry: { id: entry.id, createdAt: entry.createdAt, service: entry.service, text: entry.text, ...(entry.mode ? { mode: entry.mode } : {}) } });
      }
      // Verglich der Agent mehrere Läufe, bietet das Cockpit die Intensiv-Analyse für die auffälligen davon an (neueste zuerst, höchstens 4).
      const compared: { runId: string; startedAt?: string; environment?: string }[] = [];
      if (outcome.multiple && kind === 'human') {
        const ids = [...new Set(session.turn.reads.filter((r) => r.kind === 'report' || r.kind === 'analysis').map((r) => r.runId))];
        for (const runId of ids) {
          try {
            const meta = JSON.parse(await fs.readFile(path.join(RUNS_DIR, runId, 'meta.json'), 'utf-8')) as RunMeta;
            if (meta.status !== 'running' && ((meta.summary?.failed ?? 0) > 0 || (meta.summary?.flaky ?? 0) > 0)) compared.push({ runId, startedAt: meta.startedAt, environment: meta.environment });
          } catch { /* Lauf nicht lesbar: kein Knopf */ }
        }
        compared.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
        compared.length = Math.min(compared.length, 4);
      }
      send({
        type: 'done', proposals: session.proposals.filter((p) => !known.has(p.id)),
        ...(compared.length ? { compared } : {}),
        ...(saved ? { savedId: saved.id, savedTo: { runId: target, ...(await runLabel(target as string)), failed: saved.failed } } : {}),
        ...(savedRefs.length ? { savedRefs } : {}),
        ...(outcome.multiple && kind === 'human' ? { notSaved: 'multiple' } : {}),
      });
    } catch (err) {
      const e = err instanceof ChatError ? err : new ChatError('chat.failed', (err as Error).message, { message: (err as Error).message });
      send({ type: 'error', error: e.message, code: e.code, params: e.params, proposals: session.proposals.filter((p) => !known.has(p.id)) });
    } finally {
      // Screenshots nie länger als einen Zug im Gesprächsordner lassen; das Profil verliert das Lese-Werkzeug wieder.
      if (evidenceFiles.length) await chats.clearEvidence(session).catch((e) => console.error('[chat] Bilder nicht gelöscht:', (e as Error).message));
      session.turn = undefined;
      chats.busy = false;
      res.end();
    }
    return;
  }

  if (pathname === '/api/runs' && req.method === 'GET') {
    const runs = await listRuns();
    const totalSizeBytes = runs.reduce((sum, r) => sum + (r.sizeBytes ?? 0), 0);
    return sendJson(res, 200, { runs, totalSizeBytes });
  }

  if (pathname === '/api/runs/delete' && req.method === 'POST') {
    const { ids } = await readJsonBody<{ ids?: string[] }>(req);
    if (!Array.isArray(ids)) {
      return sendJson(res, 400, { error: 'ids muss ein Array sein.', code: 'ids.array' });
    }
    const results: { id: string; ok: boolean; error?: string; code?: string }[] = [];
    for (const id of ids) {
      // UUID-Format prüfen (Schutz gegen Path-Traversal).
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
        results.push({ id, ok: false, error: 'Ungültige Lauf-ID.', code: 'run.invalidId' });
        continue;
      }
      // Laufenden Lauf nicht löschen.
      if (activeRun && !activeRun.finished && activeRun.id === id) {
        results.push({ id, ok: false, error: 'Lauf ist noch aktiv.', code: 'run.stillActive' });
        continue;
      }
      try {
        await fs.rm(path.join(RUNS_DIR, id), { recursive: true, force: true });
        results.push({ id, ok: true });
      } catch (err) {
        results.push({ id, ok: false, error: (err as Error).message });
      }
    }
    return sendJson(res, 200, { results });
  }

  if (pathname === '/api/baselines' && req.method === 'GET') {
    const result = await scanBaselines();
    return sendJson(res, 200, result);
  }

  // Aufräum-Task: verwaiste Testseiten auf ALLEN Umgebungen auflisten. Ist eine
  // Umgebung nicht erreichbar (z.B. VPN), erscheint ein Hinweis, die übrigen
  // werden trotzdem durchsucht.
  if (pathname === '/api/cleanup/list' && req.method === 'GET') {
    try {
      const environments: {
        id: string; label: string; labelEn?: string; pages: string[]; warnings: string[]; warningNotes: ApiNote[];
      }[] = [];
      let playgrounds: string[] = [];
      for (const e of await listEnvironments()) {
        try {
          const access = await readAemAccess(e.id);
          playgrounds = access.playgrounds;
          const { pages, warnings, warningNotes } = await listTestPages(access);
          environments.push({ ...e, pages, warnings, warningNotes });
        } catch (err) {
          environments.push({
            ...e,
            pages: [],
            warnings: [`Nicht durchsucht: ${(err as Error).message}`],
            warningNotes: [noteOf(err)],
          });
        }
      }
      return sendJson(res, 200, { playgrounds, environments });
    } catch (err) {
      return sendJson(res, 500, { error: (err as Error).message });
    }
  }

  // Aufräum-Task: ausgewählte Testseiten löschen. Jeder Eintrag nennt seine
  // Umgebung (Kennung aus environments.json, nie eine URL).
  if (pathname === '/api/cleanup/delete' && req.method === 'POST') {
    try {
      const body = await readJsonBody<{ items?: { env?: string; path?: string }[] }>(req);
      const items = Array.isArray(body.items) ? body.items : [];
      const accessByEnv = new Map<string, AemAccess>();
      const results: { env: string; name: string; status: number; ok: boolean }[] = [];
      for (const item of items) {
        const env = typeof item.env === 'string' ? item.env : '';
        const target = typeof item.path === 'string' ? item.path : '';
        try {
          if (!accessByEnv.has(env)) accessByEnv.set(env, await readAemAccess(env));
          const access = accessByEnv.get(env)!;
          // Nur Testseiten direkt unter einer Spielwiese (Schutz gegen manipulierte Eingaben).
          if (!isAllowedCleanupPath(target, access.playgrounds)) {
            results.push({ env, name: target, status: 0, ok: false });
            continue;
          }
          const status = await deleteTestPage(access, target);
          results.push({ env, name: target, status, ok: status >= 200 && status < 300 });
        } catch {
          results.push({ env, name: target, status: 0, ok: false });
        }
      }
      return sendJson(res, 200, { results });
    } catch (err) {
      return sendJson(res, 500, { error: (err as Error).message });
    }
  }

  // ---- statische Dateien ----
  // Playwright-HTML-Report je Lauf: /report/<runId>/... liefert den Report eines
  // bestimmten Laufs (für Button und Historie). Der Report lädt seine Assets
  // relativ -> die runId bleibt im Pfad erhalten.
  const reportRunMatch = pathname.match(/^\/report\/([0-9a-f-]{36})(?:\/(.*))?$/i);
  if (reportRunMatch) {
    const runHtmlDir = path.join(RUNS_DIR, reportRunMatch[1], 'html');
    const rel = reportRunMatch[2] && reportRunMatch[2] !== '' ? reportRunMatch[2] : 'index.html';
    if (!serveFileWithin(res, runHtmlDir, rel)) {
      return sendText(res, 404, 'Report-Datei nicht gefunden.');
    }
    return;
  }
  // /report ohne ID: zum neuesten Lauf-Report umleiten (überlebt Neustart, da
  // aus cockpit/runs/ ermittelt), sonst Fallback auf klassisches playwright-report/.
  if (pathname === '/report' || pathname.startsWith('/report/')) {
    if (pathname === '/report') {
      const latest = await latestRunWithHtmlReport();
      if (latest) {
        res.writeHead(302, { location: `/report/${latest}/` });
        res.end();
        return;
      }
    }
    // Fallback: klassischer playwright-report/ (z.B. nach `npm test`).
    const rel = pathname === '/report' ? 'index.html' : pathname.slice('/report/'.length);
    if (!serveFileWithin(res, path.join(SUITE_ROOT, 'playwright-report'), rel || 'index.html')) {
      return sendText(res, 404, 'Noch kein Report vorhanden. Bitte zuerst einen Lauf ausführen.');
    }
    return;
  }

  // Lauf-spezifische Artefakte (Traces, Screenshots, Videos, html/data/).
  // Pfad: /files/runs/<runId>/artifacts/<test-name>/trace.zip
  //        /files/runs/<runId>/html/data/<hash>.dat
  if (pathname.startsWith('/files/runs/')) {
    const parts = pathname.slice('/files/runs/'.length).split('/');
    const runId = parts[0];
    const rel = decodeURIComponent(parts.slice(1).join('/'));
    if (
      !runId ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(runId) ||
      !serveFileWithin(res, path.join(RUNS_DIR, runId), rel, {
        // trace.playwright.dev lädt Traces per URL → CORS erlauben.
        'access-control-allow-origin': 'https://trace.playwright.dev',
        'access-control-allow-methods': 'GET',
      })
    ) {
      return sendText(res, 404, 'Datei nicht gefunden.');
    }
    return;
  }

  // Beliebige Dateien unter test-results / tests/__snapshots__ (read-only).
  if (pathname.startsWith('/files/test-results/')) {
    const rel = decodeURIComponent(pathname.slice('/files/test-results/'.length));
    if (!serveFileWithin(res, path.join(SUITE_ROOT, 'test-results'), rel)) {
      return sendText(res, 404, 'Datei nicht gefunden.');
    }
    return;
  }
  if (pathname.startsWith('/files/snapshots/')) {
    const rel = decodeURIComponent(pathname.slice('/files/snapshots/'.length));
    if (!serveFileWithin(res, path.join(SUITE_ROOT, 'tests', '__snapshots__'), rel)) {
      return sendText(res, 404, 'Baseline nicht gefunden.');
    }
    return;
  }

  // Frontend
  if (pathname === '/' || pathname === '/index.html') {
    if (serveFileWithin(res, PUBLIC_DIR, 'index.html')) return;
    return sendText(res, 500, 'index.html fehlt.');
  }
  const rel = pathname.replace(/^\/+/, '');
  if (serveFileWithin(res, PUBLIC_DIR, rel)) {
    return;
  }

  return sendText(res, 404, 'Not found.');
}

// ---------------------------------------------------------------------------
// Baseline-Scan: welche visuellen Baselines gibt es pro Umgebung?
// ---------------------------------------------------------------------------
interface BaselineEntry {
  /** Snapshot-relativer Pfad ohne Umgebung (testFilePath/arg.ext). */
  key: string;
  /** Pro Umgebung: existiert die Baseline + /files-URL. */
  perEnv: Record<string, string>;
}

async function scanBaselines(): Promise<{ environments: string[]; entries: BaselineEntry[] }> {
  const snapRoot = path.join(SUITE_ROOT, 'tests', '__snapshots__');
  if (!existsSync(snapRoot)) {
    return { environments: [], entries: [] };
  }
  const envDirs = (await fs.readdir(snapRoot, { withFileTypes: true }))
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  const byKey = new Map<string, BaselineEntry>();

  async function walk(dir: string, env: string, rel: string): Promise<void> {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(abs, env, nextRel);
      } else if (entry.name.endsWith('.png')) {
        let item = byKey.get(nextRel);
        if (!item) {
          item = { key: nextRel, perEnv: {} };
          byKey.set(nextRel, item);
        }
        // nextRel ist bereits mit "/" gebaut -> direkt als URL-Pfad verwenden.
        item.perEnv[env] = `/files/snapshots/${env}/${nextRel}`;
      }
    }
  }

  for (const env of envDirs) {
    await walk(path.join(snapRoot, env), env, '');
  }

  return {
    environments: envDirs.sort(),
    entries: [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key)),
  };
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
const server = createServer((req, res) => {
  handle(req, res).catch((err) => {
    sendJson(res, 500, { error: (err as Error).message });
  });
});

/** Öffnet die UI im Standardbrowser. Abschaltbar via COCKPIT_NO_OPEN=1. */
function openBrowser(targetUrl: string): void {
  if (process.env.COCKPIT_NO_OPEN === '1') {
    return;
  }
  const cmd =
    platform() === 'darwin' ? 'open' : platform() === 'win32' ? 'start' : 'xdg-open';
  // Fehler bewusst ignorieren: ohne Desktop (z.B. CI) ist das kein Problem.
  const child =
    platform() === 'win32'
      ? spawn('cmd', ['/c', 'start', '', targetUrl], { detached: true, stdio: 'ignore' })
      : spawn(cmd, [targetUrl], { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}

/**
 * Fährt den Service sauber herunter: laufenden Playwright-Child beenden,
 * SSE-Verbindungen schließen, Server schließen (gibt den Port frei), beenden.
 * Mehrfachaufrufe sind harmlos (idempotent).
 */
let shuttingDown = false;
function shutdown(reason: string): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  // eslint-disable-next-line no-console
  console.log(`\nBeende Test-Cockpit (${reason})…`);

  // Arbeitsordner der Gespräche löschen, bevor der Prozess endet.
  const chatCleanup = chats.removeAll().catch(() => undefined);
  if (activeRun && !activeRun.finished) {
    activeRun.child.kill('SIGTERM');
    for (const client of activeRun.clients) {
      client.end();
    }
    activeRun.clients.clear();
  }

  server.close(() => {
    void chatCleanup.then(() => process.exit(0));
  });
  // Notausstieg, falls server.close hängt (offene Keep-Alive-Verbindungen).
  setTimeout(() => process.exit(0), 2000).unref();
}

// Strg+C im Terminal und SIGTERM (z.B. kill) sauber abfangen.
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// ---------------------------------------------------------------------------
// Start mit Belegt-Port-Behandlung (EADDRINUSE)
// ---------------------------------------------------------------------------

/** Kleiner localhost-GET; liefert geparstes JSON oder null (kein/fremder Dienst). */
function httpGetJson(pathname: string, timeoutMs = 1500): Promise<unknown | null> {
  return new Promise((resolve) => {
    const req = httpRequest(
      { host: '127.0.0.1', port: PORT, path: pathname, method: 'GET', timeout: timeoutMs },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.end();
  });
}

/** Fordert eine laufende eigene Instanz zum Herunterfahren auf. */
function httpPostShutdown(timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const req = httpRequest(
      { host: '127.0.0.1', port: PORT, path: '/api/shutdown', method: 'POST', timeout: timeoutMs },
      (res) => {
        res.on('data', () => {});
        res.on('end', () => resolve(res.statusCode === 200));
      },
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

/** Ist unser Cockpit auf dem Port erreichbar? (Identifikation über /api/ping) */
async function isOwnInstanceRunning(): Promise<boolean> {
  const pong = (await httpGetJson('/api/ping')) as { app?: string } | null;
  return pong?.app === 'aem-test-cockpit';
}

/** Einmalige Prüfung: ist der Port aktuell frei? (bindet kurz und gibt frei) */
function isPortFree(): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EACCES') {
        // Kein Fremdprozess: der Port braucht Rechte (z.B. Port < 1024 an 127.0.0.1 unter macOS).
        // eslint-disable-next-line no-console
        console.error(`\nPort ${PORT} darf ohne Administratorrechte nicht belegt werden. Anderen COCKPIT_PORT wählen.\n`);
        process.exit(1);
      }
      resolve(false);
    });
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(PORT, '127.0.0.1');
  });
}

/** Wartet (bis timeoutMs), bis der Port frei wird. true = frei geworden. */
async function waitForPortFree(timeoutMs = 8000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  // Mindestens einmal prüfen, auch bei timeoutMs = 0.
  do {
    if (await isPortFree()) return true;
    await new Promise((r) => setTimeout(r, 250));
  } while (Date.now() < deadline);
  return false;
}

/** Interaktive j/N-Frage; false, wenn kein TTY vorhanden ist. */
async function confirmRestart(
  question = `Das Test-Cockpit läuft bereits auf Port ${PORT}. Neu starten? [j/N] `,
): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await new Promise<string>((resolve) => rl.question(question, resolve));
    return /^(j|ja|y|yes)$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

function listenAndAnnounce(): void {
  // Falls der Port zwischen Prüfung und listen doch belegt wird (Race): klare
  // Meldung statt unbehandeltem EADDRINUSE-Stacktrace.
  server.once('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      // eslint-disable-next-line no-console
      console.error(`\nPort ${PORT} ist belegt. Erneut versuchen oder COCKPIT_PORT wählen.\n`);
      process.exit(1);
    }
    throw err;
  });
  server.listen(PORT, '127.0.0.1', () => {
    const targetUrl = PUBLIC_URL;
    // eslint-disable-next-line no-console
    console.log(`\nAEM Test-Cockpit läuft:  ${targetUrl}`);
    // eslint-disable-next-line no-console
    console.log(`Beenden: Strg+C im Terminal oder „Beenden"-Button in der UI.\n`);
    openBrowser(targetUrl);
    void warnIfUnreachable();
  });
}

/**
 * Selbsttest nach dem Start: Antwortet das Cockpit auf Verbindungen von diesem Rechner? Hängt der Port
 * (etwa durch einen Netzwerkfilter oder eine Sicherheitssoftware), steht sonst nur „Website nicht
 * erreichbar“ im Browser, obwohl der Dienst läuft. Nur eine Warnung, es wird nichts geändert.
 */
async function warnIfUnreachable(): Promise<void> {
  const pong = (await httpGetJson('/api/ping', 4000)) as { app?: string } | null;
  if (pong?.app === 'aem-test-cockpit') return;
  // eslint-disable-next-line no-console
  console.error(unreachableMessage(PORT, existsSync(PF_ANCHOR_FILE)));
}

/**
 * Der Port ist belegt, aber unser Cockpit antwortet nicht. Wer belegt ihn?
 * - eigene (hängende) Instanz dieses Projekts: nach Rückfrage (oder COCKPIT_FORCE=1) beenden
 * - fremder Prozess oder nicht ermittelbar: nichts beenden, Start abbrechen
 */
async function freeBusyPort(): Promise<void> {
  const pids = (await listeningPids(PORT)).filter((pid) => pid !== process.pid);
  const infos: ProcessInfo[] = await Promise.all(pids.map((pid) => processInfo(pid)));
  const own: ProcessInfo[] = [];
  const foreign: ProcessInfo[] = [];
  for (const info of infos) (await isOwnCockpit(info, SUITE_ROOT) ? own : foreign).push(info);

  if (foreign.length || own.length === 0) {
    const who = foreign.length
      ? foreign.map((i) => `  PID ${i.pid}: ${shortCommand(i.command)}`).join('\n')
      : '  (Prozess nicht ermittelbar, `lsof` fehlt oder keine Berechtigung)';
    // eslint-disable-next-line no-console
    console.error(
      `\nPort ${PORT} ist durch einen fremden Prozess belegt (nicht dieses Test-Cockpit). Er wird nicht beendet.\n${who}\n` +
        `Wähle einen anderen Port über COCKPIT_PORT, z.B.:  COCKPIT_PORT=${PORT + 1} npm run cockpit\n`,
    );
    process.exit(1);
  }

  const list = own.map((i) => `PID ${i.pid}`).join(', ');
  if (process.env.COCKPIT_FORCE !== '1') {
    const ok = await confirmRestart(
      `Ein Test-Cockpit (${list}) belegt Port ${PORT}, antwortet aber nicht. Beenden und neu starten? [j/N] `,
    );
    if (!ok) {
      // eslint-disable-next-line no-console
      console.error(
        process.stdin.isTTY
          ? `\nAbgebrochen: das nicht antwortende Test-Cockpit (${list}) bleibt bestehen.\n`
          : `\nEin Test-Cockpit (${list}) belegt Port ${PORT}, antwortet aber nicht. Kein Terminal für die ` +
              `Rückfrage verfügbar; Start abgebrochen. Mit COCKPIT_FORCE=1 beenden und neu starten ` +
              `oder anderen COCKPIT_PORT wählen.\n`,
      );
      process.exit(1);
    }
  }
  // eslint-disable-next-line no-console
  console.log(`Beende das nicht antwortende Test-Cockpit (${list}) auf Port ${PORT}…`);
  for (const info of own) await terminate(info.pid);
}

async function start(): Promise<void> {
  // Vorab prüfen, ob der Port schon belegt ist.
  if (await isPortFree()) {
    listenAndAnnounce();
    return;
  }

  // Belegt: antwortet dort UNSER Cockpit? Sonst klären, ob eine hängende eigene Instanz oder ein
  // fremder Prozess den Port hält (nur Ersteres wird nach Rückfrage beendet).
  if (!(await isOwnInstanceRunning())) {
    await freeBusyPort();
    if (!(await waitForPortFree())) {
      // eslint-disable-next-line no-console
      console.error(`\nPort ${PORT} wurde nicht frei. Anderen COCKPIT_PORT wählen, z.B.:  COCKPIT_PORT=${PORT + 1} npm run cockpit\n`);
      process.exit(1);
    }
    listenAndAnnounce();
    return;
  }

  // Eigene Instanz läuft. COCKPIT_FORCE überspringt die Rückfrage (Debugging).
  const force = process.env.COCKPIT_FORCE === '1';
  if (!force) {
    const ok = await confirmRestart();
    if (!ok) {
      // Kein TTY oder abgelehnt: nichts beenden, sauber aussteigen.
      // eslint-disable-next-line no-console
      console.error(
        process.stdin.isTTY
          ? `\nAbgebrochen — die laufende Instanz bleibt bestehen.\n`
          : `\nDas Test-Cockpit läuft bereits auf Port ${PORT}. Kein Terminal für die ` +
              `Rückfrage verfügbar; Start abgebrochen. Mit COCKPIT_FORCE=1 erzwingen ` +
              `oder anderen COCKPIT_PORT wählen.\n`,
      );
      process.exit(1);
    }
  }

  // Laufende eigene Instanz sauber beenden und auf Portfreigabe warten.
  // eslint-disable-next-line no-console
  console.log(`Beende die laufende Instanz auf Port ${PORT}…`);
  await httpPostShutdown();
  const freed = await waitForPortFree();
  if (!freed) {
    // eslint-disable-next-line no-console
    console.error(
      `\nPort ${PORT} wurde nicht rechtzeitig frei. Bitte die alte Instanz manuell ` +
        `beenden oder einen anderen COCKPIT_PORT wählen.\n`,
    );
    process.exit(1);
  }
  listenAndAnnounce();
}

start().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(`Start fehlgeschlagen: ${(err as Error).message}`);
  process.exit(1);
});
