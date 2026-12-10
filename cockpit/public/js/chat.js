// Reiter „Testlotse“ (Route `#/assistent`): Gespräch mit einem Agenten-Programm (Kiro CLI, Claude Code …), das die Werkzeuge der
// Testsuite nutzt (cockpit/agent/). Läufe starten hier, ohne den Reiter zu verlassen: per Klick auf einen Vorschlag
// oder direkt, wenn der Mensch ausdrücklich darum bittet (das entscheidet der Server). Der Reiter zeigt den Fortschritt,
// lässt abbrechen und holt nach dem Ende automatisch eine Auswertung. Der Zustand übersteht ein Neuladen (sessionStorage).
import { $, api, apiError, esc, icon, on, state, envLabel, toast, chatSendMode, saveChatSend } from './core.js';
import { renderMarkdown, splitAgentOutput, stepTextKey, proposalRequest, takeNdjson, parseRunProgress, progressFromReport, runHash, analysisHash, affectedTests, compareHash } from './logic.js';
import { affectedHtml as affectedList, answerHtml } from './evaluations.js';
import { t, getLang, locale } from './i18n.js';
import { dropCard, issueCardHtml, saveCard } from './issue-card.js';
import { ENGINE_KEY, storedEngine, pickEngine, confirmDeep } from './deep.js';
import { startRunRequest, attachRun, cancelRun } from './results.js';

/** Gespräch dieses Browser-Tabs (übersteht F5, nicht das Schließen des Tabs). */
const STORE_KEY = 'aem-cockpit-chat-v1';

const chat = {
  engines: [],
  engineId: '',
  sessionId: null,
  busy: false,
  /** { role: 'user'|'agent'|'note', text, toolText?, proposals?, error?, pending?, key?, params? } */
  messages: [],
  /** Läufe aus diesem Gespräch: { status, elapsed, evaluation: none|queued|sending|sent|failed, progress, listOpen, cancelling } */
  runs: {},
  /** Aufgeklappte ältere Einträge im Bereich „Testlauf“, nach Vorschlags-ID. */
  oldOpen: {},
  /** Fehlgeschlagene Tests je ausgewertetem Lauf (aus der regelbasierten Analyse), für Links und die Liste „Betroffene Tests“. */
  tests: {},
  controller: null,
  /** Wiederherstellen nach dem Neuladen ist abgeschlossen (erst dann Auswertungen schicken). */
  ready: false,
};
/** Live-Log je Lauf (nicht gespeichert: nach dem Neuladen liefert der Server den Rückstand neu). */
const logs = new Map();

function save() {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify({
      sessionId: chat.sessionId, engineId: chat.engineId, messages: chat.messages, runs: chat.runs, tests: chat.tests, oldOpen: chat.oldOpen,
    }));
  } catch { /* voll oder privater Modus */ }
}

function load() {
  try { return JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null'); } catch { return null; }
}

const allProposals = () => chat.messages.flatMap((m) => m.proposals || []);
const runningChatRun = () => Object.values(chat.runs).some((r) => r.status === 'running');

// --- Darstellung ---------------------------------------------------------------------------------------------

function engineText(e) {
  if (!e.available) return t('chat.engine.missing', { label: e.label });
  return e.verified ? e.label : t('chat.engine.unverified', { label: e.label });
}

const settingsLink = (key) => `<a class="link" href="#/einstellungen">${esc(t(key))}</a>`;

/** Auswahl und Datenschutz-Text stehen in den Einstellungen, im Reiter nur die Kurzfassung mit Link dorthin. */
function renderEngines() {
  const sel = $('#chat-engine');
  sel.innerHTML = chat.engines.map((e) =>
    `<option value="${esc(e.id)}"${e.available ? '' : ' disabled'}${e.id === chat.engineId ? ' selected' : ''}>${esc(engineText(e))}</option>`).join('');
  const current = chat.engines.find((e) => e.id === chat.engineId);
  $('#chat-notice').textContent = current ? t('chat.notice', { engine: current.label }) : t('chat.noEngine');
  $('#chat-engine-line').innerHTML = current
    ? `${esc(t('chat.engine.line', { engine: current.label }))} · ${settingsLink('chat.engine.change')}` : '';
  $('#chat-privacy').innerHTML = current
    ? `${esc(t('chat.privacy', { engine: current.label }))} ${settingsLink('chat.privacy.link')}`
    : `${esc(t('chat.noEngine'))} ${settingsLink('chat.noEngine.link')}`;
  renderForm();
}

/** Klartext für einen Arbeitsschritt des Agenten-Programms: nie der Werkzeugname. */
function stepText(tool) {
  if (tool.state === 'denied' && !tool.name) return t('chat.step.deniedUnknown');
  const step = t(stepTextKey(tool.name));
  if (tool.state === 'failed') return t('chat.step.failed', { step });
  if (tool.state === 'denied') return t('chat.step.denied', { step });
  return step;
}

function toolLine(tool) {
  const cls = { ok: 'pass', failed: 'fail', denied: 'fail', running: 'muted' }[tool.state] || 'muted';
  const ico = { ok: 'check', failed: 'x', denied: 'lock', running: 'activity' }[tool.state] || 'info';
  return `<li class="chat-tool ${cls}">${icon(ico)}<span>${esc(stepText(tool))}</span></li>`;
}

/** Eingeklappte Zeile „Arbeitsschritte (n)“; bei Fehlern oder gesperrten Schritten offen. Während der Arbeit steht der aktuelle Schritt da. */
function stepsHtml(tools, m, index) {
  if (!tools.length) return '';
  const problem = tools.some((x) => x.state === 'failed' || x.state === 'denied');
  const last = tools[tools.length - 1];
  const live = m.pending && last.state === 'running';
  const title = live ? `${t(stepTextKey(last.name))} …` : t('chat.steps', { n: tools.length });
  // Solange der Zug läuft, nie ein Haken: der sah aus wie „fertig“, obwohl der Testlotse weiterarbeitete (10.12.2026).
  return `<details class="chat-steps${problem ? ' has-problem' : ''}" data-steps="${index}"${m.stepsOpen || problem ? ' open' : ''}>
    <summary>${icon(m.pending ? 'activity' : problem ? 'alert' : 'check')}<span>${esc(title)}</span></summary>
    <ul class="chat-tools">${tools.map(toolLine).join('')}</ul>
  </details>`;
}

/** Überlegungen des Agenten: immer eingeklappt, bis der Nutzer sie öffnet (als Text, nie als HTML). */
function thoughtsHtml(thoughts, m, index) {
  if (!thoughts) return '';
  return `<details class="chat-steps chat-thoughts" data-thoughts="${index}"${m.thoughtsOpen ? ' open' : ''}>
    <summary>${icon('info')}<span>${esc(t('chat.thoughts'))}</span></summary>
    <p class="chat-thoughts-text">${esc(thoughts)}</p>
  </details>`;
}

/** Im Gespräch steht nur ein Verweis; die Karte selbst liegt im Bereich „Testlauf“. */
const proposalRef = (p) =>
  `<p class="chat-ref">${icon('play')}<span>${esc(t('chat.ref', { env: envName(p.environment) }))}</span></p>`;

const envName = (id) => {
  const env = state.environments.find((e) => e.id === id);
  return env ? envLabel(env) : id;
};

const allIssueCards = () => chat.messages.flatMap((m) => m.issueProposals || []);

function proposalCard(p) {
  if (p.runId && chat.runs[p.runId]) return runCard(p);
  const req = proposalRequest(p, state.environments);
  return `<div class="chat-proposal card" data-proposal="${esc(p.id)}">
    <p class="chat-proposal-title">${icon('play')}<strong>${esc(t('chat.proposal.title'))}</strong></p>
    <p>${esc(t('chat.proposal.env', { env: envName(p.environment) }))}</p>
    <p>${esc(p.tests?.length ? t('chat.proposal.tests', { n: p.tests.length }) : t('chat.proposal.files', { files: p.files.join(', ') }))}</p>
    ${p.preview ? `<pre class="chat-preview">${esc(p.preview)}</pre>` : ''}
    ${p.startError ? `<p class="hint">${esc(t('chat.proposal.startError', { error: p.startError }))}</p>` : ''}
    <div class="tool-actions">
      <button type="button" class="btn btn-primary" data-start="${esc(p.id)}"${req && !runningChatRun() ? '' : ' disabled'}>${esc(t('chat.proposal.start'))}</button>
    </div>
    ${req ? '' : `<p class="hint">${esc(t('chat.proposal.unknownEnv'))}</p>`}
  </div>`;
}

const EMPTY_PROGRESS = { total: 0, done: 0, passed: 0, failed: 0, skipped: 0, interrupted: 0, current: '', items: [] };
function progressOf(runId) {
  const run = chat.runs[runId];
  if (logs.has(runId) && (run?.status === 'running' || !run?.progress)) return parseRunProgress(logs.get(runId));
  return run?.progress || EMPTY_PROGRESS;
}

const ITEM_ICON = { passed: ['check', 'pass'], failed: ['x', 'fail'], skipped: ['skip', 'muted'], interrupted: ['stop', 'muted'], running: ['activity', 'muted'] };

/**
 * Link zu Ergebnissen und Fehleranalyse: im selben Browser-Tab, damit das Gespräch beim Zurückkehren (Reiter „Testlotse“ oder
 * Zurück-Taste des Browsers) noch da ist. Ein neuer Tab hätte einen eigenen, leeren Speicher (sessionStorage) und zeigte das
 * Startbild.
 */
const tabLink = (hash, label, cls = 'link') => `<a class="${cls}" href="${esc(hash)}">${esc(label)}</a>`;

/** Läufe, deren Tests gerade geladen werden oder nicht geladen werden konnten (nicht gespeichert: nach F5 neuer Versuch). */
const testLoads = new Set();

/**
 * Fehlgeschlagene Tests eines Laufs mit Linkzielen. Beim ersten Bedarf aus der regelbasierten Analyse geladen (einmal je Lauf),
 * danach im Speicher des Tabs. Bis dahin leer: Die Antwort erscheint sofort, Links und Liste folgen.
 */
function testsOf(runId) {
  if (Array.isArray(chat.tests[runId])) return chat.tests[runId];
  if (!testLoads.has(runId)) {
    testLoads.add(runId);
    api(`/api/run/${runId}/analysis`).then((r) => {
      if (!r.ok) return;
      chat.tests[runId] = affectedTests(r.data, runId);
      save();
      renderLog();
    }).catch(() => {});
  }
  return [];
}

/** Liste „Betroffene Tests“ unter einer Auswertung (höchstens 10, der Rest über die Fehleranalyse). */
function affectedHtml(runId) {
  return affectedList(testsOf(runId), { moreHref: analysisHash(runId), max: 10 });
}

function itemsHtml(pr, run) {
  return pr.items.filter((x) => x.status !== 'running').map((x) => {
    const [ico, cls] = ITEM_ICON[x.status] || ITEM_ICON.failed;
    const reason = x.status === 'skipped'
      ? `<span class="chat-run-reason">${esc(x.reason ? t('chat.run.reason', { reason: x.reason }) : t('chat.run.noReason'))}</span>` : '';
    return `<li class="chat-run-item ${cls}">${icon(ico)}<span><span lang="de">${esc(x.title)}</span>`
      + ` <span class="muted">· ${esc(t(`chat.run.item.${x.status}`))}${x.duration ? ` · ${esc(x.duration)}` : ''}</span>${reason}</span></li>`;
  }).join('');
}

/**
 * Zeile „Läuft gerade“: bleibt während des Laufs stehen. Zwischen zwei Tests (Aufräumen, nächster Test startet) zeigt sie
 * weiter den zuletzt gestarteten Test, statt kurz zu verschwinden und die Karte springen zu lassen.
 */
function currentLine(run, pr) {
  if (pr.current) run.lastCurrent = pr.current;
  const title = pr.current || run.lastCurrent;
  return title ? `${esc(t('chat.run.current'))} <span lang="de">${esc(title)}</span>` : esc(t('chat.run.preparing'));
}

/** Teile der Karte, die sich während des Laufs ändern (werden einzeln ersetzt: Fokus und Aufklapp-Zustand bleiben). */
function runParts(p, run, pr) {
  const counts = t('chat.run.counts', { passed: pr.passed, failed: pr.failed, skipped: pr.skipped })
    + (pr.skipped ? ` (${t('chat.run.skipHint')})` : '');
  return {
    progress: pr.total ? `<progress max="${pr.total}" value="${pr.done}" aria-label="${esc(t('chat.run.progressLabel'))}"></progress>`
      : run.status === 'running' ? `<progress aria-label="${esc(t('chat.run.progressLabel'))}"></progress>` : '',
    summary: pr.total ? esc(t('chat.run.progress', { done: pr.done, total: pr.total })) : run.status === 'running' ? esc(t('chat.run.starting')) : '',
    elapsed: run.elapsed ? esc(t('chat.run.elapsed', { elapsed: run.elapsed })) : '',
    counts: pr.done ? esc(counts) : '',
    current: run.status === 'running' ? currentLine(run, pr) : '',
    listTitle: esc(t('chat.run.list', { n: pr.done })),
    list: itemsHtml(pr, run),
  };
}

/** Phase einer Karte: Ändert sie sich, wird die Karte ganz neu gezeichnet (sonst nur ihre Teile). */
const phaseOf = (run) => `${run.status}${run.cancelling ? '-c' : ''}-${run.evaluation}${run.savedEval ? '-s' : ''}${run.deepSaved ? 'd' : ''}${chat.busy ? '-b' : ''}`;

function runCard(p) {
  const run = chat.runs[p.runId];
  const pr = progressOf(p.runId);
  const parts = runParts(p, run, pr);
  const part = (name, tag = 'span', cls = '') => `<${tag}${cls ? ` class="${cls}"` : ''} data-part="${name}">${parts[name]}</${tag}>`;
  let footer = '';
  if (run.status === 'running') {
    footer = `<div class="tool-actions"><button type="button" class="btn btn-danger" data-cancel="${esc(p.runId)}"${run.cancelling ? ' disabled' : ''}>`
      + `${esc(run.cancelling ? t('chat.run.cancelling') : t('chat.run.cancel'))}</button></div>`;
  } else if (run.status === 'cancelled') {
    footer = `<p class="chat-run-note" role="status">${icon('info')}<span>${esc(t('chat.run.cancelled', { done: pr.done, total: pr.total || pr.done }))}</span></p>`;
  } else {
    const evaluating = run.evaluation === 'queued' || run.evaluation === 'sending';
    let box = '';
    if (evaluating) {
      box = `<div class="chat-run-eval" role="status"><span class="spinner" aria-hidden="true"></span><span>${esc(t('chat.run.evaluating'))}</span></div>`;
    } else if (run.evaluation === 'failed') {
      box = `<div class="chat-run-eval is-error" role="alert">${icon('alert')}<span>${esc(t('chat.run.evalFailed'))}</span>`
        + `<button type="button" class="btn" data-eval="${esc(p.runId)}"${chat.busy ? ' disabled' : ''}>${esc(t('chat.run.evalRetry'))}</button></div>`;
    }
    const links = [tabLink(runHash(p.runId), t('chat.run.openResults'))];
    if (pr.failed) links.push(tabLink(analysisHash(p.runId), t('chat.run.openAnalysis')));
    else if (run.savedEval) links.push(tabLink(analysisHash(p.runId), t('chat.run.openSaved')));
    const saved = run.savedEval ? `<p class="hint chat-run-saved">${icon('check')}<span>${esc(t(run.deepSaved ? 'chat.run.savedDeep' : 'chat.run.saved'))}</span></p>` : '';
    // Intensiv-Analyse: bei jedem beendeten Lauf (auch ohne Fehler: instabile Tests, Vergleich mit früheren Läufen), nicht während einer laufenden Auswertung.
    const deep = !evaluating ? `<div class="tool-actions">${deepButton(p.runId)}</div>` : '';
    footer = `${box}${saved}<p class="chat-run-links">${links.join('')}</p>${deep}`;
  }
  return `<div class="chat-run card" data-run-card="${esc(p.id)}" data-phase="${esc(phaseOf(run))}">
    <p class="chat-run-title">${icon('play')}<strong>${esc(t('chat.run.title', { env: envName(p.environment) }))}</strong>
      <span class="chat-run-status st-${esc(run.status)}">${esc(t(`chat.run.status.${run.status}`))}</span></p>
    <div data-part="progress">${parts.progress}</div>
    <p class="chat-run-line">${part('summary')} ${part('elapsed', 'span', 'muted')}</p>
    ${part('counts', 'p')}
    ${part('current', 'p')}
    <details class="chat-run-list"${run.listOpen ? ' open' : ''} data-run="${esc(p.runId)}">
      <summary>${part('listTitle')}</summary>
      <ul data-part="list">${parts.list}</ul>
    </details>
    ${footer}
  </div>`;
}

/** Aktualisiert nur die Karten eines Laufs. Ändert sich die Phase, wird die Karte neu gezeichnet, sonst nur ihre Teile. */
function patchRun(runId) {
  const run = chat.runs[runId];
  if (!run) return;
  const side = $('#chat-side');
  const near = nearEnd(side);
  for (const p of allProposals().filter((x) => x.runId === runId)) {
    const el = document.querySelector(`[data-run-card="${CSS.escape(p.id)}"]`);
    if (!el) continue;
    // Phasenwechsel (z. B. Lauf beendet): ganz neu zeichnen, denn ob die Karte eingeklappt ist, hängt vom Status ab.
    if (el.dataset.phase !== phaseOf(run)) { renderSide(); return; }
    const parts = runParts(p, run, progressOf(runId));
    for (const [name, html] of Object.entries(parts)) {
      const node = el.querySelector(`[data-part="${name}"]`);
      if (node && node.innerHTML !== html) {
        node.innerHTML = html;
        // Neue Einträge hängen unten an: die Liste folgt dem Lauf, außer der Nutzer hat nach oben gescrollt.
        if (name === 'list' && run.status === 'running' && !run.listFree) node.scrollTop = node.scrollHeight;
      }
    }
  }
  if (near) side.scrollTop = side.scrollHeight;
}

const when = (iso) => (iso ? new Date(iso).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : '');
const runText = (r) => [when(r.startedAt), r.environment ? envShortLabel(r.environment) : ''].filter(Boolean).join(', ');
const envShortLabel = (label) => String(label).split(' (')[0];

/** Hinweise unter einer Antwort: gespeichert, nicht gespeichert, vorhandene Auswertungen mit „Erneut auswerten“. */
function savedHtml(m) {
  let html = '';
  if (m.savedTo) {
    // Nach einer Intensiv-Analyse wird kein weiterer Intensiv-Knopf angeboten.
    const deep = !m.deep ? deepButton(m.savedTo.runId) : '';
    const open = tabLink(analysisHash(m.savedTo.runId), t('chat.saved.open'), 'btn btn-sm btn-link');
    html += `<div class="chat-saved"><p class="hint">${icon('check')}<span>${esc(t(m.deep ? 'chat.saved.toDeep' : 'chat.saved.to', { run: runText(m.savedTo) || m.savedTo.runId.slice(0, 8) }))}</span></p>`
      + `<div class="chat-saved-actions">${deep}${open}</div></div>`;
  } else if (m.notSaved === 'multiple') {
    html += `<div class="chat-saved"><p class="hint">${icon('info')}<span>${esc(t('chat.saved.multiple'))}</span></p></div>`;
  }
  // Mehrere Läufe verglichen: Intensiv-Analyse je auffälligem Lauf anbieten (eine Analyse gilt immer genau einem Lauf).
  if ((m.compared || []).length && !m.deep) {
    const btns = m.compared.map((r) => deepButton(r.runId, runText(r))).join('');
    html += `<div class="chat-saved"><p class="hint">${icon('search')}<span>${esc(t('chat.compared.hint'))}</span></p><div class="chat-saved-actions">${btns}</div></div>`;
  }
  for (const ref of m.savedRefs || []) {
    const label = t('chat.saved.ref', { when: when(ref.entry.createdAt), service: ref.entry.service || '', run: runText(ref) });
    html += `<details class="chat-saved-ref">
      <summary>${icon('history')}<span>${esc(label)}${ref.entry.mode === 'intensive' ? ` · ${esc(t('chat.saved.deep'))}` : ''}</span></summary>
      ${answerHtml(ref.entry.text, testsOf(ref.runId), 'md')}
      ${affectedHtml(ref.runId)}
      <div class="chat-saved-actions">
        <button type="button" class="btn" data-reeval="${esc(ref.runId)}"${chat.busy ? ' disabled' : ''}>${esc(t('chat.saved.reeval'))}</button>
        ${deepButton(ref.runId)}
        ${tabLink(analysisHash(ref.runId), t('chat.saved.open'), 'btn btn-sm btn-link')}
      </div>
    </details>`;
  }
  return html;
}

/** Knopf „Intensiv analysieren“: öffnet den Dialog (Dauer, Datenabfluss, Screenshots). Gesperrt, solange der Testlotse arbeitet oder ein Lauf läuft. */
function deepButton(runId, label = '') {
  const lock = chat.busy || runningChatRun();
  return `<button type="button" class="btn chat-deep-btn" data-deep="${esc(runId)}"${lock ? ' disabled' : ''}>${icon('search')}${esc(t('chat.deep.button'))}${label ? ` (${esc(label)})` : ''}</button>`;
}

const SUGGESTIONS = ['chat.suggest.last', 'chat.suggest.flaky', 'chat.suggest.smoke'];

/** Startbild: Begrüßung mit den Vorschlägen als große Karten (die Eingabe steht direkt darunter). */
function welcomeHtml() {
  const hasEngine = chat.engines.some((e) => e.id === chat.engineId && e.available);
  return `<div class="chat-welcome">
    <h3>${esc(t('chat.welcome.title'))}</h3>
    <p class="hint">${esc(t('chat.welcome.text'))}</p>
    <div class="chat-suggest-grid">${SUGGESTIONS.map((k) =>
    `<button type="button" class="chat-suggest" data-suggest="${k}"${hasEngine && !chat.busy ? '' : ' disabled'}>${esc(t(k))}</button>`).join('')}</div>
  </div>`;
}

/** Laufzeit eines Zugs als „0:42“ (leer ohne Startzeit). */
function elapsedText(startedAt) {
  if (!startedAt) return '';
  const s = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Laufzeit der wartenden Antwort jede Sekunde nachführen (nur der Text, kein Neuzeichnen des Gesprächs).
setInterval(() => {
  for (const el of document.querySelectorAll('[data-live-elapsed]')) {
    const text = elapsedText(Number(el.dataset.liveElapsed));
    if (el.textContent !== text) el.textContent = text;
  }
}, 1000);

function renderLog() {
  const log = $('#chat-log');
  log.classList.toggle('is-empty', !chat.messages.length);
  if (!chat.messages.length) {
    log.innerHTML = welcomeHtml();
    return;
  }
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  log.innerHTML = chat.messages.map((m, i) => {
    if (m.role === 'note') return `<p class="chat-note">${icon('info')}<span>${esc(t(m.key, m.params))}</span></p>`;
    if (m.role === 'user') {
      return `<div class="chat-msg chat-user"><p class="chat-who">${esc(t('chat.you'))}</p><div class="chat-bubble">${esc(m.text)}</div></div>`;
    }
    const { answer, tools, thoughts } = splitAgentOutput(`${m.toolText || ''}${m.text}`);
    const waiting = m.deep ? t('chat.deep.working') : m.auto ? t('chat.run.evaluating') : t('chat.thinking');
    // Antwort zu genau einem Lauf: Testnamen verlinken, darunter die Liste der betroffenen Tests.
    const runOf = !m.pending && m.savedTo?.runId;
    const tests = runOf ? testsOf(runOf) : [];
    // Solange der Zug läuft, steht unten immer eine Zeile mit Drehsymbol und Laufzeit, auch wenn schon Zwischentext da ist.
    const live = m.pending
      ? `<p class="chat-waiting" role="status"><span class="spinner" aria-hidden="true"></span><span>${esc(answer ? t('chat.stillWorking') : waiting)}</span>`
        + `<span class="muted" data-live-elapsed="${esc(String(m.startedAt || ''))}">${esc(elapsedText(m.startedAt))}</span></p>`
      : '';
    const body = `${answer ? `${answerHtml(answer, tests, 'md')}${runOf ? affectedHtml(runOf) : ''}` : ''}${live}`;
    return `<div class="chat-msg chat-agent"><p class="chat-who">${esc(t('chat.agent'))}</p><div class="chat-bubble">
      ${stepsHtml(tools, m, i)}
      ${thoughtsHtml(thoughts, m, i)}
      ${body}
      ${m.error ? `<p class="chat-error" role="alert">${icon('alert')}<span>${esc(m.error)}</span></p>` : ''}
      ${(m.proposals || []).map(proposalRef).join('')}
      ${(m.issueProposals || []).map(issueCardHtml).join('')}
      ${(m.comparisons || []).map(comparisonHtml).join('')}
      ${m.pending ? '' : savedHtml(m)}
    </div></div>`;
  }).join('');
  if (nearBottom || chat.busy) log.scrollTop = log.scrollHeight;
}

/** Karte „Bildvergleich“ (Werkzeug show_image_comparison): je Test Baseline, Aufnahme und Unterschiede nebeneinander, dazu der Link zum eigenen Fenster. */
function comparisonHtml(card) {
  const pane = (url, key) => (url
    ? `<figure class="chat-cmp-pane"><figcaption>${esc(t(`chat.compare.${key}`))}</figcaption><img class="chat-cmp-img" src="${esc(url)}" alt="${esc(t(`chat.compare.${key}`))}" loading="lazy"></figure>`
    : '');
  const items = card.items.map((it) => {
    const facts = [it.pixels !== undefined ? t('chat.compare.pixels', { pixels: it.pixels.toLocaleString(locale()) }) : '', it.flaky ? t('chat.compare.flaky') : ''].filter(Boolean).join(' · ');
    return `<div class="chat-cmp-item"><p class="chat-cmp-title"><strong>${esc(it.title)}</strong>${facts ? `<span class="muted"> · ${esc(facts)}</span>` : ''}</p>
      <div class="chat-cmp-panes">${pane(it.attachments.expected, 'baseline')}${pane(it.attachments.actual, 'actual')}${pane(it.attachments.diff, 'diff')}</div>
      <button type="button" class="btn btn-sm" data-compare-open="${esc(it.key)}" data-run="${esc(card.runId)}">${icon('window')}${esc(t('chat.compare.open'))}</button></div>`;
  }).join('');
  return `<div class="chat-cmp card"><p class="chat-cmp-head">${icon('search')}<strong>${esc(t('chat.compare.title'))}</strong>${card.startedAt ? `<span class="muted"> · ${esc(runText(card))}</span>` : ''}</p>${items}</div>`;
}

/** Öffnet den Bildvergleich eines Tests in einem eigenen Fenster (gleicher Test, gleiches Fenster). */
function openCompare(runId, key) {
  const url = new URL(location.href);
  url.hash = compareHash(runId, key);
  const name = `cockpit-compare-${runId.slice(0, 8)}-${[...key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)}`;
  const win = window.open(url.toString(), name, 'popup=yes,width=1400,height=950,resizable=yes,scrollbars=yes');
  if (!win) toast(t('analysis.popout.blocked'), 'error'); else win.focus();
}

/** Älterer, nicht mehr laufender Eintrag: eingeklappt mit Titel und Status (der Zustand liegt im Modell, `renderSide` zeichnet alles neu). */
function oldEntry(p) {
  const run = p.runId && chat.runs[p.runId];
  const head = run
    ? `<strong>${esc(t('chat.run.title', { env: envName(p.environment) }))}</strong>`
      + ` <span class="chat-run-status st-${esc(run.status)}">${esc(t(`chat.run.status.${run.status}`))}</span>`
    : `<strong>${esc(t('chat.proposal.title'))}</strong> <span class="muted">${esc(envName(p.environment))}</span>`;
  return `<details class="chat-old" data-old="${esc(p.id)}"${chat.oldOpen[p.id] ? ' open' : ''}>
    <summary>${icon('play')}<span>${head}</span></summary>${proposalCard(p)}</details>`;
}

const SIDE_NEAR_END = 80;
const nearEnd = (el) => el.scrollHeight - el.scrollTop - el.clientHeight < SIDE_NEAR_END;
let sideCount = 0;

/**
 * Bereich „Testlauf“ neben dem Gespräch: Vorschläge und Läufe, der neueste unten wie im Gespräch. Ältere beendete Einträge sind
 * eingeklappt. Der Bereich folgt dem Ende, außer der Nutzer hat nach oben gescrollt. Ohne Vorschlag bleibt er ausgeblendet.
 */
function renderSide() {
  const side = $('#chat-side');
  const near = nearEnd(side);
  const proposals = allProposals();
  const on = proposals.length > 0;
  const grew = proposals.length > sideCount;
  sideCount = proposals.length;
  side.hidden = !on;
  $('#chat-layout').dataset.side = on ? 'on' : 'off';
  $('#chat-runs').innerHTML = on ? proposals.map((p, i) => {
    const running = p.runId && chat.runs[p.runId]?.status === 'running';
    return i < proposals.length - 1 && !running ? oldEntry(p) : proposalCard(p);
  }).join('') : '';
  if (near || grew) side.scrollTop = side.scrollHeight;
}

function renderForm() {
  const hasEngine = chat.engines.some((e) => e.id === chat.engineId && e.available);
  const lock = chat.busy || !hasEngine;
  $('#chat-input').disabled = lock;
  $('#chat-send').disabled = lock;
  $('#chat-stop').hidden = !chat.busy;
  $('#chat-engine').disabled = chat.busy || runningChatRun();
  $('#chat-new').disabled = chat.busy || runningChatRun() || !chat.messages.length;
  document.querySelectorAll('.chat-suggest').forEach((b) => { b.disabled = lock; });
  $('#chat-status').textContent = chat.busy ? t('chat.thinking') : '';
}

function renderAll() {
  renderLog();
  renderSide();
  renderForm();
  save();
}

// --- Gespräch ----------------------------------------------------------------------------------------------

async function newConversation() {
  if (chat.sessionId) await api('/api/chat/reset', { sessionId: chat.sessionId });
  chat.sessionId = null;
  chat.messages = [];
  chat.runs = {};
  chat.oldOpen = {};
  renderAll();
}

/** Merge eines Vorschlags aus dem Strom (sofort als `proposal`, am Ende noch einmal in `done`). */
function mergeProposal(reply, p) {
  const existing = reply.proposals.find((x) => x.id === p.id);
  if (existing) Object.assign(existing, { ...p, runId: existing.runId || p.runId });
  else reply.proposals.push({ ...p });
  const merged = reply.proposals.find((x) => x.id === p.id);
  // Direktstart durch den Server: sofort verfolgen, ohne Klick.
  if (merged.runId && !chat.runs[merged.runId]) {
    trackRun(merged.runId);
    const req = proposalRequest(merged, state.environments);
    attachRun(merged.runId, { envLabel: req?.environment?.label || merged.environment, settings: req });
  }
  renderSide();
}

/**
 * Schickt eine Nachricht. `kind: 'auto'` = Auswertung nach einem Lauf (ohne Sprechblase des Menschen); der Server
 * startet in solchen Zügen nie einen Lauf.
 */
async function send(text, { kind = 'human', runId = null, mode = 'normal', images = false } = {}) {
  const message = text.trim();
  if (!message || chat.busy) return;
  const deep = mode === 'intensive';
  chat.busy = true;
  if (kind === 'human') chat.messages.push({ role: 'user', text: message });
  const reply = { role: 'agent', text: '', toolText: '', pending: true, proposals: [], issueProposals: [], comparisons: [], startedAt: Date.now(), auto: kind === 'auto', ...(deep ? { deep: true } : {}) };
  chat.messages.push(reply);
  renderAll();
  chat.controller = new AbortController();
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: chat.sessionId, engine: chat.engineId, message, lang: getLang(), kind, ...(runId ? { runId } : {}),
        ...(deep ? { mode, images: images === true } : {}),
      }),
      signal: chat.controller.signal,
    });
    if (!res.ok || !res.body) {
      let data = {};
      try { data = await res.json(); } catch { /* leer */ }
      reply.error = apiError(data, t('chat.error.generic'));
    } else {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const { items, rest } = takeNdjson(buffer);
        buffer = rest;
        for (const ev of items) {
          if (ev.type === 'session') chat.sessionId = ev.sessionId;
          else if (ev.type === 'chunk') reply.text += ev.text;
          else if (ev.type === 'tool') reply.toolText += ev.text;
          else if (ev.type === 'proposal' && ev.proposal) mergeProposal(reply, ev.proposal);
          else if (ev.type === 'issueProposal' && ev.proposal && !reply.issueProposals.some((x) => x.id === ev.proposal.id)) reply.issueProposals.push({ ...ev.proposal, state: 'open' });
          else if (ev.type === 'comparison' && ev.card && !reply.comparisons.some((x) => x.id === ev.card.id)) reply.comparisons.push(ev.card);
          else if (ev.type === 'done') {
            (ev.proposals || []).forEach((p) => mergeProposal(reply, p));
            if (ev.savedId && runId && chat.runs[runId]) { chat.runs[runId].savedEval = true; if (deep) chat.runs[runId].deepSaved = true; }
            if (ev.savedTo) reply.savedTo = ev.savedTo;
            if (ev.savedRefs) reply.savedRefs = ev.savedRefs;
            if (ev.notSaved) reply.notSaved = ev.notSaved;
            if (ev.compared) reply.compared = ev.compared;
            // Laufkarte im Gespräch: Hinweis „gespeichert“ auch, wenn die Antwort eine eigene Frage war.
            if (ev.savedTo && chat.runs[ev.savedTo.runId]) {
              chat.runs[ev.savedTo.runId].savedEval = true;
              if (deep) chat.runs[ev.savedTo.runId].deepSaved = true;
              patchRun(ev.savedTo.runId);
            }
          }
          else if (ev.type === 'error') {
            reply.error = apiError(ev, t('chat.error.generic'));
            (ev.proposals || []).forEach((p) => mergeProposal(reply, p));
          }
        }
        renderLog();
      }
    }
  } catch (err) {
    reply.error = err.name === 'AbortError' ? t('chat.stopped') : t('net.error', { message: err.message });
  } finally {
    reply.pending = false;
    chat.busy = false;
    chat.controller = null;
    // Die Intensiv-Analyse ist eine zusätzliche Auswertung: Ein Fehler dort setzt die erste Auswertung nicht zurück.
    if (runId && chat.runs[runId] && !deep) chat.runs[runId].evaluation = reply.error ? 'failed' : 'sent';
    renderAll();
    if (kind === 'human') $('#chat-input').focus();
    pump();
  }
}

// --- Intensiv-Analyse -----------------------------------------------------------------------------------------

/** Notiz im Verlauf, dann ein Zug `auto` mit `mode: 'intensive'`. Die Regeln der Analyse hängt der Server an, nicht der Browser. */
function startDeep(runId, images) {
  if (chat.busy) return;
  chat.messages.push({ role: 'note', key: 'chat.deep.note', params: {} });
  send(t('chat.deep.prompt', { id: runId }), { kind: 'auto', runId, mode: 'intensive', images });
}

/** Dialog vor der Intensiv-Analyse (Dauer, Datenabfluss, Screenshots): nur bei Bestätigung geht etwas an die KI. */
async function askDeep(runId) {
  const current = chat.engines.find((e) => e.id === chat.engineId);
  const answer = await confirmDeep(current);
  if (answer) startDeep(runId, answer.images);
}

// --- Läufe ---------------------------------------------------------------------------------------------------

function trackRun(runId) {
  chat.runs[runId] = { status: 'running', elapsed: '', evaluation: 'none', progress: null, listOpen: false, cancelling: false };
  save();
}

async function startProposal(id) {
  const p = allProposals().find((x) => x.id === id);
  const req = p && proposalRequest(p, state.environments);
  if (!req || p.runId) return;
  const r = await startRunRequest(req, { navigate: false });
  if (!r.ok) { toast(r.error, 'error'); return; }
  p.runId = r.id;
  trackRun(r.id);
  renderAll();
}

/** Nach dem Ende: Auswertung anstoßen (nicht nach einem Abbruch), genau einmal je Lauf. */
function requestEvaluation(runId) {
  const run = chat.runs[runId];
  if (!run || run.status === 'cancelled' || run.status === 'running' || ['sending', 'sent', 'failed'].includes(run.evaluation)) return;
  run.evaluation = 'queued';
  save();
  pump();
}

/** Schickt die nächste ausstehende Auswertung, sobald der Assistent frei ist. */
function pump() {
  if (chat.busy || !chat.ready) return;
  const entry = Object.entries(chat.runs).find(([, r]) => r.evaluation === 'queued');
  if (!entry) return;
  const [runId, run] = entry;
  run.evaluation = 'sending';
  chat.messages.push({ role: 'note', key: 'chat.run.evalNote', params: {} });
  patchRun(runId);
  send(t('chat.run.evalPrompt', { id: runId, status: run.status }), { kind: 'auto', runId });
}

async function finishRun(runId, status) {
  const run = chat.runs[runId];
  if (!run) return;
  run.status = status;
  run.cancelling = false;
  if (logs.has(runId)) run.progress = parseRunProgress(logs.get(runId));
  // Kein Log (z. B. nach dem Neuladen schon fertig): Liste aus dem Bericht.
  if ((!run.progress || !run.progress.items.length) && status !== 'cancelled') {
    const r = await api(`/api/run/${runId}/report`);
    if (r.ok) run.progress = progressFromReport(r.data);
  }
  save();
  patchRun(runId);
  renderForm();
  if (status === 'passed' || status === 'failed') requestEvaluation(runId);
}

/** Nach dem Neuladen: Gespräch beim Server prüfen, Läufe wieder anhängen oder ihren Endstand holen. */
async function restore() {
  const saved = load();
  if (saved) {
    chat.sessionId = saved.sessionId || null;
    chat.messages = Array.isArray(saved.messages) ? saved.messages : [];
    chat.runs = saved.runs && typeof saved.runs === 'object' ? saved.runs : {};
    chat.tests = saved.tests && typeof saved.tests === 'object' ? saved.tests : {};
    chat.oldOpen = saved.oldOpen && typeof saved.oldOpen === 'object' ? saved.oldOpen : {};
    if (saved.engineId) chat.engineId = saved.engineId;
    for (const m of chat.messages) {
      if (m.pending) { m.pending = false; m.error = t('chat.reloaded'); }
    }
    // Eine unterbrochene Auswertung wird neu angefordert.
    for (const run of Object.values(chat.runs)) if (run.evaluation === 'sending') run.evaluation = 'queued';
    // Gemeldete Ereignisse fremder Läufe fehlen: verpasste Live-Werte zurücksetzen.
    for (const run of Object.values(chat.runs)) { run.cancelling = false; run.elapsed = run.status === 'running' ? '' : run.elapsed; }
  }
  renderLog();
  renderSide();
  renderForm();
  if (chat.sessionId) {
    const r = await api(`/api/chat/session/${encodeURIComponent(chat.sessionId)}`);
    if (r.ok && r.data.exists === false) {
      chat.sessionId = null;
      chat.messages = [{ role: 'note', key: 'chat.restarted', params: {} }];
      chat.runs = {};
      chat.oldOpen = {};
    }
  }
  const running = Object.entries(chat.runs).filter(([, run]) => run.status === 'running');
  if (running.length) {
    const st = await api('/api/status');
    const runs = await api('/api/runs');
    for (const [runId] of running) {
      if (st.ok && st.data.activeRunId === runId) continue; // läuft noch: results.resumeActiveRun hängt den Strom an
      const meta = (runs.data.runs || []).find((x) => x.id === runId);
      const status = meta?.status === 'passed' ? 'passed' : meta?.status === 'cancelled' ? 'cancelled' : 'failed';
      await finishRun(runId, status);
    }
  }
  chat.ready = true;
  renderAll();
  pump();
}

// --- Start -------------------------------------------------------------------------------------------------

export async function loadEngines() {
  const r = await api('/api/chat/engines');
  chat.engines = r.ok ? r.data.engines || [] : [];
  chat.engineId = pickEngine(chat.engines, chat.engineId || storedEngine())?.id || '';
  renderEngines();
}

/** Lädt die Programme einmalig (Reiter und Einstellungen zeigen die Auswahl). */
export function ensureEngines() {
  return chat.engines.length ? Promise.resolve() : loadEngines().catch(() => {});
}

/** Cursor in die Eingabe, außer die Tastatur steuert gerade die Reiterleiste (Pfeiltasten wandern weiter). */
function focusInput() {
  if ($('#tab-assistent').hidden) return;
  const active = document.activeElement;
  if (active?.closest?.('.tabs') && active.matches(':focus-visible')) return;
  const input = $('#chat-input');
  if (!input.disabled && !(active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) input.focus();
}

export function onShow() {
  ensureEngines().then(focusInput);
}

/** Hinweis unter dem Eingabefeld je nach Sendetaste; die Erstfrage steht nur, solange noch nichts gewählt ist. */
function renderSendHint() {
  const mode = chatSendMode();
  $('#chat-keys').textContent = t(mode === 'button' ? 'chat.input.hint.button' : 'chat.input.hint');
  $('#chat-send-ask').hidden = mode !== null;
}

export function init() {
  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#chat-input');
    const text = input.value;
    input.value = '';
    send(text);
  });
  // Einstellung „Senden im Testlotsen“: Enter sendet (Standard), oder Enter macht eine neue Zeile und nur die Schaltfläche sendet.
  $('#chat-input').addEventListener('keydown', (e) => {
    if (chatSendMode() === 'button') return;
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#chat-form').requestSubmit(); }
  });
  $('#chat-send-ask').addEventListener('click', (e) => {
    const mode = e.target.closest('[data-chat-send]')?.dataset.chatSend;
    if (mode) { saveChatSend(mode); $('#chat-input').focus(); }
  });
  on('chat-send-change', renderSendHint);
  renderSendHint();
  $('#chat-stop').addEventListener('click', () => chat.controller?.abort());
  $('#chat-new').addEventListener('click', () => newConversation());
  $('#chat-engine').addEventListener('change', (e) => {
    chat.engineId = e.target.value;
    try { localStorage.setItem(ENGINE_KEY, chat.engineId); } catch { /* privater Modus */ }
    renderEngines();
    newConversation();
  });
  // Gespräch und Laufbereich liegen beide im Reiter: Klicks und Aufklappen werden hier gesammelt behandelt.
  const root = $('#tab-assistent');
  root.addEventListener('click', (e) => {
    const suggest = e.target.closest('[data-suggest]');
    if (suggest) { send(t(suggest.dataset.suggest)); return; }
    const deep = e.target.closest('[data-deep]');
    if (deep) { if (!chat.busy) askDeep(deep.dataset.deep); return; }
    const cmp = e.target.closest('[data-compare-open]');
    if (cmp) { openCompare(cmp.dataset.run, cmp.dataset.compareOpen); return; }
    const start = e.target.closest('[data-start]');
    if (start) { startProposal(start.dataset.start); return; }
    const issueSave = e.target.closest('[data-issue-save]');
    if (issueSave) { saveCard(allIssueCards().find((x) => x.id === issueSave.dataset.issueSave), () => { save(); renderLog(); }); return; }
    const issueDrop = e.target.closest('[data-issue-drop]');
    if (issueDrop) { dropCard(allIssueCards().find((x) => x.id === issueDrop.dataset.issueDrop), () => { save(); renderLog(); }); return; }
    const reeval = e.target.closest('[data-reeval]');
    if (reeval) {
      if (chat.busy) return;
      const runId = reeval.dataset.reeval;
      chat.messages.push({ role: 'note', key: 'chat.saved.reevalNote', params: {} });
      send(t('chat.saved.reevalPrompt', { id: runId }), { kind: 'auto', runId });
      return;
    }
    const retry = e.target.closest('[data-eval]');
    if (retry) {
      const run = chat.runs[retry.dataset.eval];
      if (run && run.evaluation === 'failed' && !chat.busy) { run.evaluation = 'queued'; save(); patchRun(retry.dataset.eval); pump(); }
      return;
    }
    const cancel = e.target.closest('[data-cancel]');
    if (cancel) {
      const run = chat.runs[cancel.dataset.cancel];
      if (run && run.status === 'running') { run.cancelling = true; patchRun(cancel.dataset.cancel); cancelRun(); }
    }
  });
  // Aufklapp-Zustand der Testliste merken (toggle steigt nicht auf, daher in der Capture-Phase).
  root.addEventListener('toggle', (e) => {
    // Gespeicherte Auswertung aufgeklappt: in den sichtbaren Bereich des Verlaufs scrollen, sonst liegt der Text unterhalb.
    if (e.target?.classList?.contains('chat-saved-ref') && e.target.open) {
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      e.target.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
    }
    const id = e.target?.dataset?.run;
    if (id && chat.runs[id]) { chat.runs[id].listOpen = e.target.open; save(); }
    const old = e.target?.dataset?.old;
    if (old) { chat.oldOpen[old] = e.target.open; save(); }
    const step = chat.messages[Number(e.target?.dataset?.steps)];
    if (step) { step.stepsOpen = e.target.open; save(); }
    const thought = chat.messages[Number(e.target?.dataset?.thoughts)];
    if (thought) { thought.thoughtsOpen = e.target.open; save(); }
  }, true);

  // Merkt, ob der Nutzer in der Testliste nach oben gescrollt hat (dann folgt sie dem Lauf nicht mehr).
  root.addEventListener('scroll', (e) => {
    const ul = e.target;
    const run = ul?.matches?.('[data-part="list"]') && chat.runs[ul.closest('details')?.dataset.run];
    if (run) run.listFree = ul.scrollHeight - ul.scrollTop - ul.clientHeight > 8;
  }, true);

  on('run-log', ({ id, text }) => {
    logs.set(id, (logs.get(id) || '') + text);
    if (chat.runs[id]) patchRun(id);
  });
  on('run-state', (d) => {
    const id = state.activeRunId;
    if (d.running && id && chat.runs[id]) { chat.runs[id].elapsed = d.elapsed; patchRun(id); }
  });
  on('run-done', ({ id, status }) => { finishRun(id, status); });
  on('lang-change', () => { renderEngines(); renderLog(); renderSide(); renderSendHint(); });
  restore().catch(() => { chat.ready = true; renderAll(); });
}
