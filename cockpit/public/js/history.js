// Frühere Läufe: gruppiert nach Monat und Tag, Mehrfachauswahl, Neu starten, Löschen.
import {
  $, $$, state, esc, icon, api, on, emit, toast, confirmDialog,
} from './core.js';
import { t, tn, hasKey, locale } from './i18n.js';

import {
  analysisHash, fmtSize, groupRunsByMonthDay, runAreaLabel, runHeadline, runSelectionLabel, runSettingsLabel, rerunPlan,
} from './logic.js';
import { showRun, startRunRequest, rerunHintText } from './results.js';
import { fileToGroupMap } from './testrun.js';

const statusText = (status) => (hasKey(`status.${status}`) ? t(`status.${status}`) : status || '');

let shownRunId = null;
let totalSizeBytes = 0;

export async function loadHistory() {
  const r = await api('/api/runs');
  state.runs = r.data.runs || [];
  totalSizeBytes = r.data.totalSizeBytes || 0;
  renderList();
  emit('history-loaded');
}

function renderList() {
  const el = $('#history');
  if (!state.runs.length) {
    el.innerHTML = `<p class="muted">${esc(t('history.empty'))}</p>`;
    return;
  }
  // Auswahl und aufgeklappte Monate überleben das Neuzeichnen (z. B. beim Sprachwechsel).
  const checkedIds = new Set(checkedBoxes().map((cb) => cb.dataset.id));
  const openMonths = $$('.runs-month').map((m) => m.open);
  el.innerHTML = '';
  el.appendChild(renderHistory(state.runs, totalSizeBytes));
  $$('.runs-month').forEach((m, i) => { if (i < openMonths.length) m.open = openMonths[i]; });
  $$('.run-cb').forEach((cb) => { cb.checked = checkedIds.has(cb.dataset.id); });
  syncGroups();
  updateActions();
}

function renderHistory(runs, totalSizeBytes) {
  const wrap = document.createElement('div');
  wrap.insertAdjacentHTML('beforeend',
    `<div class="runs-toolbar">` +
    `<button type="button" id="runs-rerun" class="btn btn-sm" disabled>${esc(t('history.rerun'))}</button>` +
    `<button type="button" id="runs-delete" class="btn btn-sm btn-danger" disabled>${esc(t('history.delete'))}</button>` +
    `<span class="runs-total">${esc(tn('history.total', runs.length, { size: fmtSize(totalSizeBytes) }))}</span></div>`);
  $('#runs-rerun', wrap).addEventListener('click', rerunSelected);
  $('#runs-delete', wrap).addEventListener('click', deleteSelected);

  for (const month of groupRunsByMonthDay(runs)) {
    const det = document.createElement('details');
    det.className = 'runs-month';
    det.open = month.open;
    const sum = document.createElement('summary');
    sum.append(groupCheckbox(t('history.month.aria', { label: month.label }), det));
    sum.insertAdjacentHTML('beforeend', `<span class="grp-label">${esc(month.label)}</span><span class="muted">${month.runs.length}</span>`);
    det.appendChild(sum);
    for (const day of month.days) {
      const dayEl = document.createElement('div');
      const head = document.createElement('div');
      head.className = 'runs-day-head';
      head.append(groupCheckbox(t('history.day.aria', { label: day.label }), dayEl));
      head.insertAdjacentHTML('beforeend', `<span class="grp-label">${esc(day.label)}</span>`);
      dayEl.appendChild(head);
      const ul = document.createElement('ul');
      ul.className = 'runs-list';
      for (const run of day.runs) ul.appendChild(renderRun(run));
      dayEl.appendChild(ul);
      det.appendChild(dayEl);
    }
    wrap.appendChild(det);
  }
  return wrap;
}

function groupCheckbox(label, scope) {
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.className = 'grp-cb';
  cb.setAttribute('aria-label', label);
  cb.addEventListener('click', (e) => e.stopPropagation());
  cb.addEventListener('change', () => {
    $$('.run-cb, .grp-cb', scope).forEach((c) => { if (c !== cb) c.checked = cb.checked; });
    syncGroups();
    updateActions();
  });
  return cb;
}

/** Gruppenhäkchen spiegeln den Zustand ihrer Läufe (voll, teilweise, leer). */
function syncGroups() {
  $$('.runs-month, .runs-month > div').forEach((scope) => {
    const head = scope.matches('.runs-month') ? $('summary .grp-cb', scope) : $('.runs-day-head .grp-cb', scope);
    const boxes = $$('.run-cb', scope);
    if (!head || !boxes.length) return;
    const n = boxes.filter((b) => b.checked).length;
    head.checked = n === boxes.length;
    head.indeterminate = n > 0 && n < boxes.length;
  });
}

const RUN_ICON = { passed: 'check', failed: 'x', cancelled: 'skip', running: 'activity' };

/**
 * Chips „KI-Auswertung“ und „Intensiv-Analyse“ (ohne Zähler): Links in die Fehleranalyse des Laufs, die die neueste Auswertung
 * der jeweiligen Art aufklappt. Die Intensiv-Analyse ist eigens hervorgehoben, weil sie deutlich mehr kostet.
 */
function aiChips(run) {
  const a = run.analysis;
  if (!a?.ai) return '';
  const deep = a.intensive || 0;
  const chip = (focus, cls, label, title, ico = '') =>
    ` <a class="run-chip ${cls}" href="${esc(analysisHash(run.id, focus))}" title="${esc(title)}">${ico}${esc(label)}</a>`;
  return (a.ai > deep ? ` ·${chip('ai', 'run-ai', t('history.ai'), t('history.ai.title'))}` : ' ·')
    + (deep ? chip('intensive', 'run-deep', t('history.deep'), t('history.deep.title'), icon('search')) : '');
}

function renderRun(run) {
  const li = document.createElement('li');
  li.className = 'run-entry';
  if (run.id === shownRunId) li.classList.add('selected');
  const flaky = run.status === 'passed' && (run.summary?.flaky || 0) > 0;
  const kind = flaky ? 'flaky' : run.status;
  const time = new Date(run.startedAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  const env = (run.environment || '—').split(' ')[0];
  // Wie in der Detailansicht: Bereich als Überschrift, darunter die Kernaussage.
  const area = runAreaLabel(run, fileToGroupMap());
  const sel = area || runSelectionLabel(run);
  const files = runSelectionLabel(run);
  const headline = run.summary?.flaky
    ? t('history.flakyCount', { headline: runHeadline(run), n: run.summary.flaky })
    : runHeadline(run);
  const headKind = run.summary?.failed > 0 ? 'failed' : flaky ? 'flaky' : '';
  const settings = runSettingsLabel(run.settings);

  li.innerHTML =
    `<input type="checkbox" class="run-cb" data-id="${esc(run.id)}" data-size="${run.sizeBytes || 0}" aria-label="${esc(t('history.run.aria', { time }))}">` +
    `<span class="run-ico ${kind}" title="${esc(flaky ? t('history.flakyTitle') : statusText(run.status))}">${icon(flaky ? 'alert' : RUN_ICON[run.status] || 'skip')}</span>` +
    `<span class="run-sel" title="${esc(`${sel} · ${files}`)}"><span class="run-time">${esc(time)}</span> · ${esc(sel)}</span>` +
    `<a class="run-link" href="/report/${esc(run.id)}/" target="_blank" rel="noopener" aria-label="${esc(t('history.report.aria'))}">${esc(t('history.report'))}</a>` +
    `<span class="run-sub"><span class="run-head ${headKind}">${esc(headline)}</span> · ${esc(env)}${settings ? ' · ' + esc(settings) : ''} · ${fmtSize(run.sizeBytes).replace(' ', '\u00a0')}${aiChips(run)}</span>`;

  $('.run-cb', li).addEventListener('click', (e) => e.stopPropagation());
  $('.run-cb', li).addEventListener('change', () => { syncGroups(); updateActions(); });
  $('.run-link', li).addEventListener('click', (e) => e.stopPropagation());
  // Chips führen in die Fehleranalyse dieses Laufs, nicht in die Ergebnisansicht (Klick auf die Zeile).
  $$('.run-chip', li).forEach((a) => a.addEventListener('click', (e) => e.stopPropagation()));
  li.addEventListener('click', () => {
    shownRunId = run.id;
    $$('.run-entry.selected').forEach((el) => el.classList.remove('selected'));
    li.classList.add('selected');
    showRun(run);
  });
  return li;
}

const checkedBoxes = () => $$('.run-cb').filter((cb) => cb.checked);

/** Plan der angehakten Läufe: Umgebung und Einstellungen nur aus der Historie, nie aus der Oberfläche. */
const planOfChecked = () =>
  rerunPlan(checkedBoxes().map((cb) => state.runs.find((r) => r.id === cb.dataset.id)).filter(Boolean), state.environments);

function updateActions() {
  const checked = checkedBoxes();
  const del = $('#runs-delete');
  const rerun = $('#runs-rerun');
  if (!del || !rerun) return;
  const size = checked.reduce((s, cb) => s + (Number(cb.dataset.size) || 0), 0);
  del.disabled = checked.length === 0;
  del.textContent = checked.length ? t('history.delete.n', { n: checked.length, size: fmtSize(size) }) : t('history.delete');
  const plan = planOfChecked();
  rerun.disabled = !plan.request;
  rerun.textContent = plan.runnable.length ? t('history.rerun.n', { n: plan.runnable.length }) : t('history.rerun');
  rerun.title = rerunHintText(plan);
}

async function deleteSelected() {
  const ids = checkedBoxes().map((cb) => cb.dataset.id);
  if (!ids.length) return;
  const ok = await confirmDialog({
    title: t('history.dialog.title'),
    message: tn('history.dialog.message', ids.length),
    detail: t('history.dialog.detail'),
    confirmLabel: t('history.dialog.confirm'),
    danger: true,
  });
  if (!ok) return;
  const r = await api('/api/runs/delete', { ids });
  const failed = (r.data.results || []).filter((x) => !x.ok).length;
  if (!r.ok || failed) toast(t('history.error.delete', { n: failed || ids.length }), 'error');
  await loadHistory();
}

/** Startet einen neuen Lauf mit den Tests der gewählten Läufe, in deren Umgebung und mit deren Einstellungen. */
async function rerunSelected() {
  const { request } = planOfChecked();
  if (!request) return;
  const res = await startRunRequest(request);
  if (!res.ok) { toast(res.error, 'error'); return; }
  // Lauf gestartet: Häkchen aufheben, sonst bleibt die Auswahl dauerhaft stehen.
  $$('.run-cb, .grp-cb').forEach((c) => { c.checked = false; c.indeterminate = false; });
  updateActions();
}

export function init() {
  on('run-done', () => loadHistory().catch(() => {}));
  on('run-started', () => loadHistory().catch(() => {}));
  // Auswahl folgt der Ansicht (z. B. „Zum aktiven Lauf").
  on('run-view', ({ id }) => {
    shownRunId = id;
    $$('.run-entry').forEach((li) => li.classList.toggle('selected', $('.run-cb', li)?.dataset.id === id));
  });
  on('lang-change', renderList);
  // Der Katalog kommt oft nach der Historie: Bereiche erst dann auflösen.
  on('catalog-loaded', renderList);
  loadHistory().catch(() => {});
}
