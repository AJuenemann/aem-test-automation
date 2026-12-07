// Reiter „Ergebnisse": Lauf starten, Live-Stream, Kernaussage, Filter, Ergebnisliste.
import {
  $, $$, state, esc, icon, api, emit, on, toast, currentEnvironment, apiError, envShort, contentLangAttr, testTitle, autoAnalysisEnabled,
} from './core.js';
import { t, tn, hasKey, locale } from './i18n.js';
import {
  groupRows, statusKind, runFromHash, rerunRequestFromRows, headline, fmtDuration, fmtClock, runSettingsLabel, browserFromProjects, analysisHash, analysisTestHash, rerunPlan, rerunHint, shouldAutoOpenAnalysis, parseRunProgress, liveRunView,
} from './logic.js';

const view = {
  runId: null,
  /** idle | running | passed | failed | cancelled */
  status: 'idle',
  startedAt: null,
  envLabel: '',
  report: null,
  filter: 'all',
  live: false, // true: Lauf aus dieser Sitzung (Log vorhanden)
  settings: null,
  /** Schlüssel des Hinweises (Wörterbuch), damit er beim Sprachwechsel mitwechselt. */
  noticeKey: '',
  /** Blocker-Hinweis: { text, info } (info = maschinenlesbar vom Server, text = deutscher Fallback). */
  blocker: null,
};
/** Der laufende Lauf, unabhängig davon, welcher Lauf gerade angezeigt wird. */
/** `navigated`: der Lauf wurde über „Ergebnisse“ gestartet (nicht aus dem Testlotsen oder nach einem Neuladen). */
const active = { id: null, startedAt: null, envLabel: '', settings: null, navigated: false };
/** true: die Ansicht zeigt den laufenden Lauf. */
const viewingActive = () => !!active.id && view.runId === active.id;
let es = null;
let ticker = null;
let lastLogAt = 0;

const shortEnv = envShort;

/**
 * Live-Stand des aktiven Laufs: Log-Text, daraus abgeleiteter Fortschritt (parseRunProgress) und Anzeigemodell (liveRunView).
 * Nur Ableitung aus dem Log, nichts wird gespeichert. Nach einem Neuladen baut das Backlog des Servers den Stand neu auf.
 */
const live = { text: '', progress: null, model: null, lastCurrent: '', frame: 0, listHtml: '' };

// ---------------------------------------------------------------------------
// Lauf starten / abbrechen / streamen
// ---------------------------------------------------------------------------
/**
 * Startet einen Lauf. Standard: wechselt zur Ergebnisansicht. `navigate: false` (Reiter „Assistent“): die Ansicht bleibt,
 * der Lauf wird trotzdem verfolgt. { ok, id?, error? }
 */
export async function startRunRequest(req, { navigate = true } = {}) {
  if (!req.environment) return { ok: false, error: t('run.error.noEnv') };
  const r = await api('/api/run', req);
  if (!r.ok) return { ok: false, error: apiError(r.data, t('run.error.start')) };
  beginView(r.data.id, { envLabel: shortEnv(req.environment?.label), settings: req, navigated: navigate });
  if (navigate) {
    location.hash = '#/ergebnisse';
    setTimeout(() => $('#res-title')?.focus({ preventScroll: true }), 60);
  }
  stream(r.data.id);
  return { ok: true, id: r.data.id };
}

/** Verfolgt einen Lauf, den der Server schon gestartet hat (Direktstart durch den Assistenten). Ohne Ansichtswechsel. */
export function attachRun(id, { envLabel = '', settings = null } = {}) {
  if (active.id === id) return;
  beginView(id, { envLabel: shortEnv(envLabel), settings });
  stream(id);
}

/** Prüft beim Seitenstart, ob noch ein Lauf aktiv ist, und verbindet den Stream neu. */
export async function resumeActiveRun() {
  const r = await api('/api/status');
  const d = r.data;
  if (!r.ok || !d.activeRunId) return false;
  beginView(d.activeRunId, { envLabel: shortEnv(d.environment), startedAt: d.startedAt });
  view.noticeKey = 'res.notice.reloaded';
  render();
  stream(d.activeRunId, d.startedAt);
  return true;
}

function beginView(id, { envLabel = '', startedAt = null, settings = null, navigated = false } = {}) {
  active.id = id;
  active.navigated = navigated;
  active.startedAt = startedAt ? new Date(startedAt).getTime() : Date.now();
  active.envLabel = envLabel;
  active.settings = settings
    ? { headed: !!settings.headed, slowMo: settings.slowMo, repeatEach: settings.repeatEach, smokeGate: !!settings.smokeGate, updateSnapshots: !!settings.updateSnapshots, baselineFrom: settings.baselineFrom, browser: browserFromProjects(settings.projects) }
    : null;
  state.activeRunId = id;
  $('#log').textContent = '';
  // Der Live-Stand ist die Hauptansicht, das Log bleibt zugeklappt (bei Blocker oder Verbindungsverlust klappt es auf).
  $('#res-log').open = false;
  resetLive();
  showActive();
  emit('run-started', { id });
}

/** Zeigt den laufenden Lauf (Log bleibt erhalten). */
function showActive() {
  view.runId = active.id;
  view.status = 'running';
  view.startedAt = active.startedAt;
  view.envLabel = active.envLabel;
  view.settings = active.settings;
  view.report = null;
  view.filter = 'all';
  view.live = true;
  view.noticeKey = '';
  view.blocker = null;
  render();
  emit('run-view', { id: active.id });
}

function stream(id) {
  if (es) es.close();
  es = new EventSource(`/api/run/${id}/stream`);
  lastLogAt = Date.now();
  startTicker();
  es.addEventListener('log', (e) => {
    lastLogAt = Date.now();
    const text = JSON.parse(e.data);
    const logEl = $('#log');
    logEl.textContent += text;
    logEl.scrollTop = logEl.scrollHeight;
    live.text += text;
    scheduleLive();
    emit('run-log', { id, text });
  });
  es.addEventListener('done', async (e) => {
    const info = JSON.parse(e.data);
    es.close();
    es = null;
    stopTicker();
    const status = info.status === 'passed' ? 'passed' : info.status === 'cancelled' ? 'cancelled' : 'failed';
    const shown = viewingActive();
    const navigated = active.navigated;
    active.id = null;
    state.activeRunId = null;
    let autoOpen = false;
    if (shown) {
      view.status = status;
      const rep = await loadReport(id);
      if (view.runId === id) {
        if (info.blocker) showBlocker(info.blocker, info.blockerInfo);
        else if (rep?.blocker) showBlocker(rep.blocker, rep.blockerInfo);
        // Log nur bei Blocker oder ohne Bericht aufklappen, sonst zu (der Bericht ist die Ansicht).
        $('#res-log').open = !rep || !!(info.blocker || rep.blocker);
        render();
        // Ein Klick weniger: bei Fehlschlägen gleich zur Fehleranalyse (regelbasiert, ohne KI), wenn der Nutzer noch hier ist.
        autoOpen = shouldAutoOpenAnalysis({
          status, failed: rep?.summary?.failed, hash: location.hash, navigated, blocker: info.blocker || rep?.blocker, enabled: autoAnalysisEnabled(),
        });
      }
    } else {
      // Angezeigt wird ein früherer Lauf: die Ansicht bleibt, nur Kopfzeile und Historie wechseln.
      render();
      emit('run-state', { running: false, status, elapsed: '' });
      toast(t('res.toast.runDone'), 'info');
    }
    emit('run-done', { id, status });
    if (autoOpen) location.hash = analysisHash(id);
  });
  es.onerror = () => {
    // Nach 'done' ist es normaler Verbindungsschluss: keine Meldung.
    if (!es) return;
    es.close();
    es = null;
    stopTicker();
    const shown = viewingActive();
    active.id = null;
    state.activeRunId = null;
    if (shown) {
      view.status = 'failed';
      view.noticeKey = 'res.notice.lost';
      $('#res-log').open = true;
    } else {
      toast(t('res.notice.lost'), 'error');
    }
    render();
    if (!shown) emit('run-state', { running: false, status: 'failed', elapsed: '' });
  };
}

export async function cancelRun() {
  if (!state.activeRunId) return;
  await api(`/api/run/${state.activeRunId}/cancel`, {});
  view.noticeKey = 'res.notice.cancelRequested';
  render();
}

function startTicker() {
  stopTicker();
  const tick = () => {
    const now = Date.now();
    if (viewingActive()) $('#res-meta').textContent = metaText(now);
    emit('run-state', { running: true, status: 'running', elapsed: fmtClock(now - active.startedAt) });
  };
  tick();
  ticker = setInterval(tick, 1000);
}
function stopTicker() {
  if (ticker) clearInterval(ticker);
  ticker = null;
}

// ---------------------------------------------------------------------------
// Ergebnisse laden und anzeigen
// ---------------------------------------------------------------------------
async function loadReport(id) {
  const r = await api(`/api/run/${id}/report`);
  const rep = r.ok ? r.data : null;
  // Nur in die Ansicht schreiben, wenn sie noch diesen Lauf zeigt.
  if (view.runId === id) view.report = rep;
  return rep;
}

/** Zeigt einen früheren Lauf aus der Historie. */
export async function showRun(run) {
  if (active.id && run.id === active.id) {
    showActive();
  } else {
    await showPastRun(run);
  }
  // Direktlink auf genau diesen Lauf bleibt in der Adresse stehen (teilbar, übersteht F5).
  if (location.hash !== '#/ergebnisse' && runFromHash(location.hash) !== run.id) location.hash = '#/ergebnisse';
  $('#res-title').focus({ preventScroll: true });
}

/** Öffnet einen Lauf per Kennung (Adresse `#/ergebnisse/lauf/<id>`, z. B. aus dem Assistenten). */
export async function openRunById(id) {
  const r = await api('/api/runs');
  const run = (r.data.runs || []).find((x) => x.id === id);
  if (!run) { toast(t('res.notice.runUnknown'), 'error'); return; }
  await showRun(run);
}

async function showPastRun(run) {
  // Der laufende Lauf läuft im Hintergrund weiter (Stream und Ticker bleiben).
  view.runId = run.id;
  view.status = run.status === 'running' ? 'running' : run.status || 'idle';
  view.startedAt = new Date(run.startedAt).getTime();
  view.envLabel = shortEnv(run.environment);
  view.settings = run.settings ? { ...run.settings, browser: browserFromProjects(run.originalRequest?.projects) } : null;
  view.live = false;
  view.filter = 'all';
  view.noticeKey = '';
  view.blocker = null;
  view.report = null;
  const rep = await loadReport(run.id);
  if (view.runId !== run.id) return; // inzwischen ein anderer Lauf gewählt
  if (!rep) view.noticeKey = 'res.notice.noTable';
  else if (rep.blocker) showBlocker(rep.blocker, rep.blockerInfo);
  render();
  emit('run-view', { id: run.id });
}

function showBlocker(text, info) {
  view.blocker = { text, info };
  renderBlocker();
}

/** Blocker in der aktiven Sprache: per Code aus dem Wörterbuch, sonst der Text des Servers. */
function blockerMessage({ text, info }) {
  if (!info || !hasKey(`blocker.${info.code}`)) return text;
  const params = { ...info.params };
  if (info.code === 'network') params.hostPart = params.host ? ` (${params.host})` : '';
  return t(`blocker.${info.code}`, params);
}

function renderBlocker() {
  const el = $('#res-blocker');
  const show = view.blocker && view.status !== 'running';
  el.hidden = !show;
  el.textContent = show ? blockerMessage(view.blocker) : '';
}

function resetLive() {
  if (live.frame) cancelAnimationFrame(live.frame);
  Object.assign(live, { text: '', progress: null, model: null, lastCurrent: '', frame: 0, listHtml: '' });
}

/** Parst das Log höchstens einmal pro Bild (viele kleine Chunks) und zeichnet danach. */
function scheduleLive() {
  if (live.frame) return;
  live.frame = requestAnimationFrame(() => {
    live.frame = 0;
    const wasFailing = !!live.model?.failing;
    live.progress = parseRunProgress(live.text);
    live.model = liveRunView(live.progress);
    // Erster Fehlschlag (oder Retry grün): Kopfzeile neu, sie zeichnet auch die Live-Karte.
    if (viewingActive() && live.model.failing !== wasFailing) render();
    else paintLive();
  });
}

// Icons und Klassen wie `ITEM_ICON` der Chat-Karte (chat.js); dort ohne den laufenden Test.
const LIVE_ICON = { passed: ['check', 'pass'], failed: ['x', 'fail'], skipped: ['skip', 'muted'], interrupted: ['stop', 'muted'], running: ['activity', 'muted'], retrying: ['activity', 'muted'] };

function liveItemHtml(x) {
  const [ico, cls] = LIVE_ICON[x.status] || LIVE_ICON.failed;
  const reason = x.status === 'skipped'
    ? `<span class="res-live-reason">${esc(x.reason ? t('res.live.reason', { reason: x.reason }) : t('res.live.noReason'))}</span>` : '';
  return `<li class="res-live-item ${cls}">${icon(ico)}<span><span lang="de">${esc(x.title)}</span>`
    + ` <span class="muted">· ${esc(t(`res.live.item.${x.status}`))}${x.duration ? ` · ${esc(x.duration)}` : ''}</span>${reason}</span></li>`;
}

/** Zeichnet die Live-Karte aus dem zuletzt berechneten Stand. Einzelne Teile werden gesetzt, die Liste behält ihre Scroll-Position. */
function paintLive() {
  const show = viewingActive() && view.status === 'running';
  $('#res-live').hidden = !show;
  if (!show) return;
  const pr = live.progress || parseRunProgress('');
  const m = live.model || liveRunView(pr);
  const bar = $('#live-bar');
  if (pr.total) { bar.max = pr.total; bar.value = m.done; } else { bar.removeAttribute('max'); bar.removeAttribute('value'); }
  $('#live-summary').textContent = pr.total ? t('res.live.progress', { done: m.done, total: pr.total }) : t('res.live.starting');
  $('#live-counts').innerHTML = m.done
    ? `<span>${esc(t('res.live.passed', { n: pr.passed }))}</span>`
      + `<span${m.failed ? ' class="is-failing"' : ''}>${esc(t('res.live.failed', { n: m.failed }))}</span>`
      + `<span>${esc(t('res.live.skipped', { n: pr.skipped }))}</span>`
    : '';
  // Zwischen zwei Tests bleibt der zuletzt gestartete stehen, statt die Zeile kurz zu leeren.
  if (m.current) live.lastCurrent = m.current;
  const title = m.current || live.lastCurrent;
  $('#live-current').innerHTML = title ? `${esc(t('res.live.current'))} <span lang="de">${esc(title)}</span>` : esc(t('res.live.preparing'));
  $('#live-list-title').textContent = t('res.live.list');
  const html = m.items.map(liveItemHtml).join('');
  if (html !== live.listHtml) { live.listHtml = html; $('#live-list').innerHTML = html; }
}

/** Anzeigestatus: running | running-failing | passed | failed | flaky | cancelled | idle. */
function displayStatus() {
  if (view.status === 'running') return viewingActive() && live.model?.failing ? 'running-failing' : 'running';
  if (view.status === 'cancelled') return 'cancelled';
  const s = view.report?.summary;
  if (s) {
    if (s.failed > 0) return 'failed';
    if (s.flaky > 0) return 'flaky';
    return view.status === 'failed' ? 'failed' : 'passed';
  }
  return view.status;
}

function metaText(now = Date.now()) {
  const parts = [view.envLabel].filter(Boolean);
  if (view.status === 'running') {
    parts.push(t('res.meta.running', { time: fmtClock(now - view.startedAt) }));
    parts.push(t('res.meta.lastOutput', { time: fmtClock(now - lastLogAt) }));
  } else {
    parts.push(new Date(view.startedAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }));
    const s = view.report?.summary;
    if (s?.durationMs != null) parts.push(fmtDuration(s.durationMs));
    const settings = runSettingsLabel(view.settings);
    if (settings) parts.push(settings);
  }
  return parts.join(' · ');
}

const STATUS_ICON = { running: 'activity', 'running-failing': 'x', passed: 'check', failed: 'x', flaky: 'alert', cancelled: 'skip' };

function render() {
  const has = view.runId !== null;
  $('#res-empty').hidden = has;
  $('#res-view').hidden = !has;
  if (!has) return;

  const st = displayStatus();
  const isRun = st === 'running' || st === 'running-failing';
  const head = $('#res-head');
  head.dataset.status = st;
  $('#res-status-ico').innerHTML = icon(STATUS_ICON[st] || 'skip');
  const s = view.report?.summary;
  $('#res-title').textContent = isRun
    ? t(st === 'running-failing' ? 'res.title.runningFailing' : 'res.title.running')
    : headline(s, view.status) || (view.status === 'failed' ? t('res.title.failed') : view.status === 'passed' ? t('res.title.passed') : t('res.title.done'));
  $('#res-meta').textContent = metaText();
  // Der unbestimmte Balken der Kopfzeile nur ohne Live-Karte (früherer Lauf mit Status „läuft“), nie zwei Balken zugleich.
  $('#res-progress').hidden = !isRun || viewingActive();
  $('#res-cancel').hidden = !isRun;
  $('#open-report').href = view.runId ? `/report/${view.runId}/` : '/report';
  // Fehleranalyse: sobald mindestens ein Test fehlgeschlagen ist und der Lauf zu Ende ist.
  const analysisLink = $('#open-analysis');
  analysisLink.hidden = !(s?.failed > 0 && !isRun && view.runId);
  if (!analysisLink.hidden) analysisLink.href = analysisHash(view.runId);

  const notice = $('#res-notice');
  const elsewhere = !!active.id && !viewingActive();
  notice.hidden = !view.noticeKey && !elsewhere;
  notice.innerHTML = [
    view.noticeKey ? esc(t(view.noticeKey)) : '',
    elsewhere ? `${esc(t('res.notice.activeElsewhere'))} <button type="button" class="btn btn-sm" id="res-back-active">${esc(t('res.notice.backToActive'))}</button>` : '',
  ].filter(Boolean).join(' ');
  renderBlocker();

  $('#res-log').hidden = !view.live;
  paintLive();

  const rows = view.report?.rows || [];
  renderCapture(rows);
  renderFilters(rows);
  renderRerun(rows);
  renderGroups(rows);

  // Während eines Laufs meldet der Ticker den Zustand, nicht der angezeigte Lauf.
  if (!active.id) emit('run-state', { running: isRun, status: isRun ? 'running' : st, elapsed: '' });
}

function renderCapture(rows) {
  const n = rows.filter((r) => r.status === 'skipped' && r.skipReason && /CAPTURE_DIALOGS/i.test(r.skipReason)).length;
  $('#res-capture').hidden = n === 0;
  $('#capture-count').textContent = String(n);
  $('#capture-label').textContent = tn('res.capture.label', n);
}

const FILTERS = ['all', 'failed', 'flaky', 'skipped', 'passed'];

function renderFilters(rows) {
  const el = $('#res-filters');
  el.hidden = rows.length === 0;
  if (!rows.length) return;
  const counts = { all: rows.length, failed: 0, flaky: 0, skipped: 0, passed: 0 };
  for (const r of rows) counts[statusKind(r)]++;
  el.innerHTML = FILTERS.map((kind) =>
    `<button type="button" class="filter" data-kind="${kind}" aria-pressed="${view.filter === kind}"${kind !== 'all' && counts[kind] === 0 ? ' disabled' : ''}>` +
    `${esc(t(`res.filter.${kind}`))} <span class="n">${counts[kind]}</span></button>`).join('');
}

/** Gefilterte Zeilen der aktuellen Ansicht (gleiches Prädikat wie renderGroups). */
const filteredRows = (rows) => (view.filter === 'all' ? [] : rows.filter((r) => statusKind(r) === view.filter));

/** Hinweistexte zum Neustart-Plan (Historie und Ergebnisansicht gemeinsam). */
export const rerunHintText = (plan) =>
  rerunHint(plan).map((h) => (h.plural ? tn(h.key, h.n) : t(h.key, { n: h.n }))).join(' ');

/**
 * Plan für die gefilterten Tests: Umgebung und Einstellungen aus dem Historien-Eintrag des angezeigten Laufs
 * (`view.runId` → `state.runs`), die Auswahl aus den gefilterten Zeilen. Kein Eintrag = nicht wiederholbar.
 */
function filteredPlan({ tests, projects }) {
  const run = state.runs.find((r) => r.id === view.runId);
  if (!run) return { runnable: [], skippedNoSelection: 0, skippedNoEnv: 1, noSettings: 0, blocked: null };
  return rerunPlan([{ ...run, originalRequest: { tests, projects } }], state.environments);
}

/** Button „N … Tests erneut starten": nur bei aktivem Filter. */
function renderRerun(rows) {
  const btn = $('#res-rerun-filtered');
  const req = rerunRequestFromRows(filteredRows(rows));
  btn.hidden = !req.tests.length;
  if (btn.hidden) return;
  const mixed = req.mixesFirefox;
  const running = !!active.id;
  const plan = filteredPlan(req);
  btn.textContent = tn(`res.rerun.${view.filter}`, req.tests.length);
  btn.disabled = mixed || running || !plan.request;
  btn.title = running ? t('res.rerun.title.running') : mixed ? t('res.rerun.title.mixed') : rerunHintText(plan);
}

async function rerunFiltered() {
  const req = rerunRequestFromRows(filteredRows(view.report?.rows || []));
  const { request } = filteredPlan(req);
  if (!req.tests.length || req.mixesFirefox || active.id || !request) return;
  const res = await startRunRequest(request);
  if (!res.ok) toast(res.error, 'error');
}

function artifactInfo(name) {
  const map = [
    ['trace', 'activity', 'artifact.trace'],
    ['video', 'video', 'artifact.video'],
    ['rendered-page-diff', 'compare', 'artifact.diff'],
    ['rendered-page-expected', 'image', 'artifact.expected'],
    ['rendered-page-actual', 'image', 'artifact.actual'],
    ['screenshot', 'image', 'artifact.screenshot'],
    // Playwright benennt die Anhänge `<snapshot>-diff.png`, `-expected.png`, `-actual.png`.
    ['-diff', 'compare', 'artifact.diff'],
    ['-expected', 'image', 'artifact.expected'],
    ['-actual', 'image', 'artifact.actual'],
  ];
  const lower = (name || '').toLowerCase();
  const hit = map.find(([key]) => lower.includes(key));
  if (hit) return { icon: hit[1], label: t(hit[2]) };
  return { icon: 'file', label: name ? name.charAt(0).toUpperCase() + name.slice(1) : t('artifact.other') };
}

function artifactLink(a) {
  const { icon: ic, label } = artifactInfo(a.name);
  const lower = (a.name || '').toLowerCase();
  let href = a.url;
  // trace.playwright.dev lädt Traces per URL. Der Server setzt dafür den CORS-Header.
  if (lower.includes('trace')) href = `https://trace.playwright.dev/?trace=${window.location.origin}${a.url}`;
  return `<a class="artifact" href="${esc(href)}" target="_blank" rel="noopener">${icon(ic)}${esc(label)}</a>`;
}

const KIND_ICON = { failed: 'x', flaky: 'alert', skipped: 'skip', passed: 'check' };

/** Titel, Datei und Wiederholungs-Hinweis einer Zeile (gemeinsam für fehlgeschlagene und übrige Tests). */
function rowHead(row) {
  const shown = testTitle(row);
  const title = shown.charAt(0).toUpperCase() + shown.slice(1);
  const repeatText = row.repeatIndex
    ? t('res.row.repeat', { i: row.repeatIndex, n: row.repeatTotal })
    : row.repeatLabel;
  const repeat = repeatText ? ` · ${esc(repeatText)}` : '';
  let badge = '';
  if (row.retryCount > 0) {
    const n = row.retryCount;
    badge = row.flaky
      ? `<span class="badge badge-flaky" title="${esc(t('res.row.flaky.title', { n }))}">${esc(t('res.row.flaky', { n }))}</span>`
      : `<span class="badge badge-fail" title="${esc(t('res.row.retried.title'))}">${esc(t('res.row.retried', { n }))}</span>`;
  }
  return {
    ico: `<span class="st-ico">${icon(KIND_ICON[statusKind(row)])}</span>`,
    title: `<span class="trow-title"><span${contentLangAttr(!!row.titleEn)}>${esc(title)}</span><small>${esc(row.file)}${repeat}</small></span>`,
    badge,
    meta: `<span class="trow-meta">${fmtDuration(row.durationMs)}</span>`,
  };
}

/**
 * Fehlgeschlagener Test: eine Zeile mit Kurzmeldung und Link zu genau diesem Test in der Fehleranalyse. Ursache, Bildvergleich
 * und Trace stehen nur dort (eine Stelle statt zwei).
 */
function failedRowHtml(row) {
  const h = rowHead(row);
  const href = row.analysisKey ? analysisTestHash(view.runId, row.analysisKey) : analysisHash(view.runId);
  const msg = row.errorSummary ? `<p class="err-summary"${contentLangAttr()}>${esc(row.errorSummary)}</p>` : '';
  return `<div class="trow trow-flat st-failed"><div class="trow-head">${h.ico}${h.title}${h.badge}${h.meta}</div>` +
    `<div class="trow-body">${msg}<a class="link row-analysis" href="${esc(href)}">${esc(t('res.row.inAnalysis'))}</a></div></div>`;
}

function rowHtml(row) {
  const kind = statusKind(row);
  if (kind === 'failed') return failedRowHtml(row);
  const h = rowHead(row);
  let body = '';
  const de = contentLangAttr();
  if (row.errorFromRetry) body += `<p class="muted">${esc(t('res.row.flakyError'))}</p>`;
  if (row.errorSummary) body += `<p class="err-summary"${de}>${esc(row.errorSummary)}</p>`;
  if (row.errorDetail && row.errorDetail !== row.errorSummary) body += `<pre class="err-detail"${de}>${esc(row.errorDetail)}</pre>`;
  if (row.skipReason) body += `<p class="skip-reason"${de}>${esc(row.skipReason)}</p>`;
  // Der Fehler-Kontext von Playwright (error-context.md) ist für Nutzer ohne Wert und wird nicht angezeigt.
  const arts = (row.attachments || []).filter((a) => a.url && a.name !== 'error-context').map(artifactLink).join('');
  if (arts) body += `<div class="artifacts">${arts}</div>`;
  if (!body) body = `<p class="muted">${esc(t('res.row.noDetails'))}</p>`;
  return `<details class="trow st-${kind}"><summary>${h.ico}${h.title}${h.badge}${h.meta}${icon('chevron', 'chev')}</summary>` +
    `<div class="trow-body">${body}</div></details>`;
}

function renderGroups(rows) {
  const el = $('#res-groups');
  if (!rows.length) {
    el.innerHTML = view.status === 'running' || !view.report
      ? ''
      : `<p class="muted">${esc(t('res.noResults'))}</p>`;
    return;
  }
  const shown = view.filter === 'all' ? rows : rows.filter((r) => statusKind(r) === view.filter);
  if (!shown.length) { el.innerHTML = `<p class="muted">${esc(t('res.noInView'))}</p>`; return; }
  el.innerHTML = groupRows(shown).map((g) => {
    const bits = [];
    if (g.counts.failed) bits.push(t('res.group.failed', { n: g.counts.failed }));
    if (g.counts.flaky) bits.push(t('res.group.flaky', { n: g.counts.flaky }));
    if (g.counts.skipped) bits.push(t('res.group.skipped', { n: g.counts.skipped }));
    return `<section class="rgroup"><div class="rgroup-head"><h3>${esc(g.label)}</h3>` +
      `<span class="muted">${esc(tn('count.tests', g.rows.length))}${bits.length ? ' · ' + esc(bits.join(' · ')) : ''}</span></div>` +
      g.rows.map(rowHtml).join('') + '</section>';
  }).join('');
}

// ---------------------------------------------------------------------------
// Capture-Lauf (Referenz-Fixtures der Komponenten-Dialoge)
// ---------------------------------------------------------------------------
async function runCapture() {
  const res = await startRunRequest({
    ...baseRunFields(),
    environment: currentEnvironment(),
    files: ['tests/components/dialog-capture.spec.ts'],
    projects: ['chromium'],
    captureDialogs: true,
  });
  if (!res.ok) toast(res.error, 'error');
}

export function init() {
  $('#res-title').setAttribute('aria-live', 'polite');
  $('#res-filters').addEventListener('click', (e) => {
    const btn = e.target.closest('.filter');
    if (!btn || btn.disabled) return;
    view.filter = view.filter === btn.dataset.kind ? 'all' : btn.dataset.kind;
    renderFilters(view.report?.rows || []);
    renderRerun(view.report?.rows || []);
    renderGroups(view.report?.rows || []);
  });
  $('#res-rerun-filtered').addEventListener('click', rerunFiltered);
  $('#res-cancel').addEventListener('click', cancelRun);
  $('#res-notice').addEventListener('click', (e) => {
    if (!e.target.closest('#res-back-active') || !active.id) return;
    showActive();
    $('#res-title').focus({ preventScroll: true });
  });
  $('#run-capture').addEventListener('click', runCapture);
  on('lang-change', render);
  // Historie und Umgebungsliste kommen asynchron: Sperre und Hinweis des gefilterten Neustarts nachziehen.
  const refreshRerun = () => view.runId && renderRerun(view.report?.rows || []);
  on('history-loaded', refreshRerun);
  on('env-change', refreshRerun);
  render();
}
