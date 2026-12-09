// Fehleranalyse: eigene Ansicht unter #/ergebnisse/analyse/<Lauf-ID>.
// Zeigt die fehlgeschlagenen Tests nach Ursache gruppiert, mit Kennzahlen und Bildvergleich.
import { $, $$, esc, icon, api, apiError, emit, on, testTitle, contentLangAttr, toast } from './core.js';
import { t, tn, locale, getLang } from './i18n.js';
import * as setup from './setup.js';
import {
  affectedTests, analysisFocusFromHash, renderMarkdown, analysisSummary, analysisRunFromHash, analysisTestFromHash, compareFromHash, focusEntry, compareHash, compareModes, dominantBand, fmtPercent, sharedSource, stepZoom,
} from './logic.js';
import { affectedHtml, answerHtml } from './evaluations.js';
import { confirmDeep, loadEngine, runDeep } from './deep.js';
import { dropCard, issueCardHtml, saveCard } from './issue-card.js';

const view = {
  runId: '',
  /** idle | loading | ready | error */
  status: 'idle',
  data: null,
  error: '',
  /** Am Lauf gespeicherte KI-Auswertungen, neueste zuerst. */
  saved: [],
  /** Laufende Anfrage an die KI: idle | running | error. */
  ai: { status: 'idle', error: '' },
  /** Id der gerade neu hinzugekommenen Auswertung (wird aufgeklappt). */
  freshId: '',
  /** Vorschläge für die Problem-Sammlung aus der letzten KI-Auswertung (Karten, nur in dieser Ansicht). */
  issueCards: [],
  /** Aufgeklappte bekannte Probleme (`<Testschlüssel>|<PB-Nummer>`). */
  knownOpen: new Set(),
};

/** Einzelner Bildvergleich (eigenes Fenster): { runId, key, status: loading | ready | error, item, error }. */
const cmpView = { runId: '', key: '', status: 'idle', item: null, error: '' };

const num = (n) => new Intl.NumberFormat(locale()).format(n);
const dims = (d) => (d ? `${d.width} × ${d.height}` : '—');

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------
/** Wird bei jedem Hash-Wechsel aufgerufen. Die regelbasierte Auswertung läuft sofort, die KI nur auf Klick. */
export async function onRoute() {
  const single = compareFromHash(location.hash);
  const id = analysisRunFromHash(location.hash);
  // Chip aus der Historie: diese Auswertung aufklappen und hinscrollen (einmal je Aufruf der Adresse).
  view.focus = analysisFocusFromHash(location.hash);
  view.focusPending = !!view.focus;
  // Link auf einen Test aus einer Auswertung: diesen Test aufklappen und hinscrollen.
  view.testFocus = analysisTestFromHash(location.hash);
  $('.res-main').dataset.mode = single ? 'compare' : id ? 'analysis' : '';
  $('#res-compare').hidden = !single;
  $('#res-analysis').hidden = !id;
  if (single) {
    view.runId = '';
    await loadCompare(single);
    return;
  }
  cmpView.runId = '';
  if (!id) {
    view.runId = '';
    return;
  }
  if (view.runId !== id) {
    view.runId = id;
    view.status = 'idle';
    view.data = null;
    view.ai = { status: 'idle', error: '' };
    view.saved = [];
    view.freshId = '';
    view.issueCards = [];
    view.knownOpen = new Set();
    render();
    $('#ana-title').focus({ preventScroll: true });
    if (!setup.aiSettings()) setup.load().then(() => view.runId === id && renderAi());
    // Gespeicherte KI-Auswertungen früherer Aufrufe sofort zeigen, während die regelbasierte Auswertung läuft.
    const r = await api(`/api/run/${id}/analysis/saved`);
    if (view.runId === id && r.ok) {
      view.saved = r.data.saved || [];
      renderSaved();
    }
    await loadRules();
    return;
  }
  render();
}

/** Regelbasierte Auswertung laden (beim Öffnen der Ansicht, ohne KI). */
async function loadRules() {
  const id = view.runId;
  if (!id || view.status === 'loading') return;
  view.status = 'loading';
  render();
  const r = await api(`/api/run/${id}/analysis`);
  if (view.runId !== id) return; // inzwischen eine andere Ansicht
  if (r.ok) {
    view.data = r.data;
    view.saved = r.data.saved || view.saved;
    view.status = 'ready';
  } else {
    view.status = 'error';
    view.error = apiError(r.data, t('net.error', { message: String(r.status) }));
  }
  render();
}

/** Öffnet den Bildvergleich eines Tests in einem eigenen Fenster, dessen Größe der Nutzer ändern kann. */
function openCompareWindow(key) {
  const url = new URL(location.href);
  url.hash = compareHash(view.runId, key);
  // Gleicher Test, gleiches Fenster: Ein zweiter Klick holt es nach vorn, statt ein weiteres zu öffnen.
  const name = `cockpit-compare-${view.runId.slice(0, 8)}-${[...key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)}`;
  const win = window.open(url.toString(), name, 'popup=yes,width=1400,height=950,resizable=yes,scrollbars=yes');
  if (!win) toast(t('analysis.popout.blocked'), 'error');
  else win.focus();
}

/** Lädt genau einen Test (ohne die übrigen Bilder zu berechnen) und zeigt seinen Bildvergleich. */
async function loadCompare({ runId, itemKey }) {
  if (cmpView.runId === runId && cmpView.key === itemKey && cmpView.status !== 'error') {
    renderCompare();
    return;
  }
  Object.assign(cmpView, { runId, key: itemKey, status: 'loading', item: null, error: '' });
  renderCompare();
  const r = await api(`/api/run/${runId}/analysis?item=${encodeURIComponent(itemKey)}`);
  if (cmpView.runId !== runId || cmpView.key !== itemKey) return;
  const item = r.ok ? r.data.groups?.flatMap((g) => g.items)?.[0] : null;
  if (item) Object.assign(cmpView, { status: 'ready', item });
  else Object.assign(cmpView, { status: 'error', error: r.ok ? t('analysis.compare.notFound') : apiError(r.data, t('net.error', { message: String(r.status) })) });
  renderCompare();
  $('#cmpv-title').focus({ preventScroll: true });
}

function renderCompare() {
  if (!cmpView.runId) return;
  const status = $('#cmpv-status');
  const body = $('#cmpv-body');
  const item = cmpView.item;
  const title = item ? testTitle(item) : '';
  $('#cmpv-title').textContent = item ? title.charAt(0).toUpperCase() + title.slice(1) : t('analysis.compare.title');
  $('#cmpv-title').lang = '';
  $('#cmpv-meta').textContent = item ? (item.snapshot ? `${item.file} · ${item.snapshot}` : item.file) : '';
  body.hidden = cmpView.status !== 'ready';
  if (cmpView.status === 'loading') {
    status.innerHTML = `<p class="muted">${esc(t('analysis.loading'))}</p>`;
  } else if (cmpView.status === 'error') {
    status.innerHTML = `<div class="banner banner-fail" role="alert">${icon('alert')}<div class="banner-text">${esc(cmpView.error)}</div></div>`;
  } else {
    status.innerHTML = '';
    const snap = cmpSnapshot(body);
    body.innerHTML = factsHtml(item) + compareHtml(item, item.key);
    cmpRestore(body, snap);
    document.title = `${t('analysis.compare.title')}: ${title} · ${t('app.title')}`;
  }
}

// ---------------------------------------------------------------------------
// Darstellung
// ---------------------------------------------------------------------------
function compareHtml(item, key) {
  const att = item.attachments;
  const modes = compareModes(att);
  if (!modes.length) return `<p class="muted">${esc(t('analysis.noImages'))}</p>`;
  const first = modes[0];
  const title = testTitle(item);
  const note = item.visual && !att.expected ? `<p class="hint">${esc(t('analysis.noBaseline'))}</p>` : '';
  const buttons = modes.map((m) =>
    `<button type="button" class="filter" data-cmp-mode="${m}" aria-pressed="${m === first}">${esc(t(`analysis.cmp.mode.${m}`))}</button>`).join('');
  const img = (src, cls, role) => (src ? `<img class="${cls}" src="${esc(src)}" alt="${esc(t(`analysis.img.${role}`, { title }))}" loading="lazy" />` : '');
  const rangeLabel = t('analysis.cmp.range.slider');
  const dim = (d) => (d ? ` · ${d.width} × ${d.height}` : '');
  const pane = (src, role, caption) => (src
    ? `<figure class="cmp-pane cmp-pane-${role}"><figcaption>${esc(caption)}</figcaption>` +
      `<div class="cmp-scroll" tabindex="0" role="region" aria-label="${esc(caption)}">${img(src, `cmp-img-${role}`, role)}</div></figure>`
    : '');
  const side = att.expected && att.actual
    ? `<div class="cmp-side">${pane(att.expected, 'expected', t('analysis.side.expected') + dim(item.image?.expected))}` +
      `${pane(att.actual, 'actual', t('analysis.side.actual') + dim(item.image?.actual))}` +
      `${pane(att.diff, 'diff', t('analysis.side.diff'))}</div>`
    : '';
  const withDiff = att.expected && att.actual && att.diff
    ? `<label class="check cmp-withdiff"><input type="checkbox" class="cmp-with-diff" /><span>${esc(t('analysis.side.withDiff'))}</span></label>`
    : '';
  const zoom = `<div class="cmp-zoom" role="group" aria-label="${esc(t('analysis.zoom.group'))}">` +
    `<button type="button" class="btn btn-sm" data-zoom="out" aria-label="${esc(t('analysis.zoom.out'))}">−</button>` +
    `<output class="cmp-zoom-value" aria-live="polite">${esc(t('analysis.zoom.fit'))}</output>` +
    `<button type="button" class="btn btn-sm" data-zoom="in" aria-label="${esc(t('analysis.zoom.in'))}">+</button>` +
    `<button type="button" class="btn btn-sm" data-zoom="fit">${esc(t('analysis.zoom.fit'))}</button>` +
    `<button type="button" class="btn btn-sm" data-zoom="actual">${esc(t('analysis.zoom.actual'))}</button></div>`;
  const usesRange = first === 'slider' || first === 'fade';
  return `${note}<div class="cmp" data-mode="${first}" data-has-expected="${att.expected ? 1 : 0}" data-zoom-level="100" data-key="${esc(key)}" role="group" aria-label="${esc(t('analysis.cmp.aria'))}" style="--pos:50%;--fade:0.5;--zoom:100%">` +
    `<div class="cmp-bar"><div class="cmp-modes">${buttons}</div>` +
    `<label class="cmp-range-label"><span class="sr-only cmp-range-text">${esc(rangeLabel)}</span>` +
    `<input type="range" class="cmp-range" min="0" max="100" value="50" aria-label="${esc(rangeLabel)}"${usesRange ? '' : ' disabled'} /></label>` +
    `${zoom}${withDiff}</div>` +
    `${side}<div class="cmp-stage">${img(att.expected, 'cmp-expected', 'expected')}${img(att.actual, 'cmp-actual', 'actual')}${img(att.diff, 'cmp-diff', 'diff')}</div></div>`;
}

function factsHtml(item) {
  const rows = [];
  const ev = item.evidence || {};
  if (ev.ratio !== undefined) {
    const main = ev.tolerancePixels !== undefined
      ? t('analysis.deviation', { ratio: fmtPercent(ev.ratio), tolerance: num(ev.tolerancePixels) })
      : t('analysis.deviation.plain', { ratio: fmtPercent(ev.ratio) });
    const text = ev.pixels !== undefined ? `${main} · ${t('analysis.pixels', { pixels: num(ev.pixels) })}` : main;
    rows.push([t('analysis.fact.deviation'), text]);
  }
  const img = item.image;
  const dom = dominantBand(img?.bands);
  if (dom && !img.sizeMismatch) {
    rows.push([t('analysis.fact.location'), t('analysis.location', { band: t(`analysis.band.${dom.band}`), share: fmtPercent(dom.share) })]);
  }
  if (img?.bbox && !img.sizeMismatch) rows.push([t('analysis.fact.area'), t('analysis.area', { y: num(img.bbox.y), height: num(img.bbox.height) })]);
  if (img?.expected || img?.actual) {
    const key = img.sizeMismatch ? 'analysis.size.mismatch' : 'analysis.size';
    rows.push([t('analysis.fact.size'), t(key, { expected: dims(img.expected), actual: dims(img.actual) })]);
  }
  return rows.length
    ? `<dl class="akv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`
    : '';
}

/** Schlüssel einer Kategorie der Sammlung (`known.category.<kennung>`); unbekannte zeigen „Sonstiges“. */
const KNOWN_CATEGORIES = new Set(['layout', 'umgebung', 'rauschen', 'fehlende-baseline', 'funktion', 'produktbefund']);
const KNOWN_ENV = { dev: 'known.env.dev', test: 'known.env.test' };
const knownCategoryKey = (c) => {
  const slug = String(c || '').toLowerCase().replace(/[^a-z]+/g, '-');
  return KNOWN_CATEGORIES.has(slug) ? `known.category.${slug}` : 'known.category.other';
};

/**
 * Bekanntes Problem aus der Sammlung (lokal abgeglichen, kein KI-Aufruf). Zugeklappt steht nur eine Zeile (Kennung, Titel, Ursache),
 * aufgeklappt „Was ist das?“, „Warum?“ und die Schritte. Der volle Eintrag wird erst auf Klick geladen. Ein Hinweis, kein Beweis.
 */
function knownHtml(item) {
  const list = item.knownIssues ?? [];
  if (!list.length) return '';
  return list.map((k) => {
    const assumed = k.cause === 'vermutet';
    const open = view.knownOpen.has(`${item.key}|${k.id}`);
    const chips = [
      ['', t(knownCategoryKey(k.category))],
      ['', t(KNOWN_ENV[k.env] ?? 'known.env.all')],
      ['', t('known.lastSeen', { date: k.lastSeen })],
    ];
    return `<section class="known" data-known="${esc(k.id)}" data-known-key="${esc(item.key)}">` +
      `<button type="button" class="known-toggle" aria-expanded="${open}" title="${esc(t('known.hint'))}">` +
      `<mark class="known-ref">${esc(k.id)}</mark><strong class="known-title">${esc(t('known.title'))}: ${esc(k.title)}</strong>` +
      `<span class="known-chip known-chip-${assumed ? 'warn' : 'ok'}">${esc(t(assumed ? 'known.assumed' : 'known.confirmed'))}</span>` +
      `<span class="known-toggle-label">${esc(t(open ? 'known.hide' : 'known.show'))}</span></button>` +
      `<div class="known-body"${open ? '' : ' hidden'}>` +
      `<ul class="known-chips">${chips.map(([, text]) => `<li class="known-chip">${esc(text)}</li>`).join('')}</ul>` +
      `<p class="known-label">${esc(t('known.what'))}</p><p>${esc(k.what)}</p>` +
      `<p class="known-label">${esc(t('known.why'))}</p><p>${esc(k.why)}</p>` +
      `<p class="known-label">${esc(t('known.steps'))}</p><ul class="known-steps">${(k.steps || []).map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` +
      `<button type="button" class="known-full-btn" data-known-full="${esc(k.id)}" aria-expanded="false">${esc(t('known.full'))}</button>` +
      `<div class="known-full-body md" hidden></div>` +
      `<p class="known-hint">${esc(t('known.hint'))}</p></div></section>`;
  }).join('');
}

/** Klappt den Block eines bekannten Problems auf oder zu und merkt sich den Zustand (er übersteht das Neuzeichnen). */
function toggleKnown(button) {
  const section = button.closest('.known');
  const open = button.getAttribute('aria-expanded') !== 'true';
  button.setAttribute('aria-expanded', String(open));
  section.querySelector('.known-body').hidden = !open;
  button.querySelector('.known-toggle-label').textContent = t(open ? 'known.hide' : 'known.show');
  const key = `${section.dataset.knownKey}|${section.dataset.known}`;
  if (open) view.knownOpen.add(key); else view.knownOpen.delete(key);
}

/** Zeigt oder verbirgt den vollen Eintrag; geladen wird beim ersten Öffnen (Text wird maskiert, kein HTML). */
async function toggleKnownFull(button) {
  const body = button.nextElementSibling;
  const open = button.getAttribute('aria-expanded') !== 'true';
  button.setAttribute('aria-expanded', String(open));
  body.hidden = !open;
  if (!open || button.dataset.loaded === '1') return;
  body.textContent = t('known.fullLoading');
  const r = await api(`/api/issues/${encodeURIComponent(button.dataset.knownFull)}`);
  if (r.ok && typeof r.data?.body === 'string') {
    body.innerHTML = renderMarkdown(r.data.body);
    button.dataset.loaded = '1';
  } else {
    body.textContent = t('known.fullError');
  }
}

function itemHtml(item, open) {
  const shown = testTitle(item);
  const title = shown.charAt(0).toUpperCase() + shown.slice(1);
  const ratio = item.evidence?.ratio;
  // Ohne Prozentwert ein leerer Platzhalter, damit die Fenster-Schaltflächen aller Tests bündig stehen.
  const badge = ratio !== undefined ? `<span class="badge badge-fail">${esc(fmtPercent(ratio))}</span>` : '<span class="badge badge-empty" aria-hidden="true"></span>';
  const sub = item.snapshot ? `${item.file} · ${item.snapshot}` : item.file;
  // In der Kopfzeile des Tests, damit der Vergleich auch zugeklappt direkt im eigenen Fenster aufgeht.
  const popout = compareModes(item.attachments).length
    ? `<button type="button" class="btn btn-sm cmp-popout" data-popout-compare="${esc(item.key)}" title="${esc(t('analysis.popout.title'))}">${icon('window')}${esc(t('analysis.popout'))}</button>`
    : '';
  let body = knownHtml(item) + factsHtml(item);
  if (item.errorSummary && !item.visual) body += `<p class="err-summary"${contentLangAttr()}>${esc(item.errorSummary)}</p>`;
  if (item.visual || item.attachments.expected || item.attachments.actual || item.attachments.diff) body += compareHtml(item, item.key);
  if (item.attachments.trace) {
    const href = `https://trace.playwright.dev/?trace=${window.location.origin}${item.attachments.trace}`;
    body += `<div class="artifacts"><a class="artifact" href="${esc(href)}" target="_blank" rel="noopener">${icon('activity')}${esc(t('artifact.trace'))}</a></div>`;
  }
  return `<details class="trow st-failed" data-key="${esc(item.key)}"${open ? ' open' : ''}>` +
    `<summary><span class="st-ico">${icon('x')}</span>` +
    `<span class="trow-title"><span${contentLangAttr(!!item.titleEn)}>${esc(title)}</span><small>${esc(sub)}</small></span>` +
    `${(item.knownIssues ?? []).map((k) => `<mark class="known-ref known-ref-row" title="${esc(t('known.title'))}: ${esc(k.title)}">${esc(k.id)}</mark>`).join('')}` +
    `${popout}${badge}${icon('chevron', 'chev')}</summary><div class="trow-body">${body}</div></details>`;
}

function groupHtml(g, openKeys, single) {
  const id = g.classId;
  const shared = g.sharedSignature
    ? `<p class="agroup-shared muted">${esc(t(g.sharedSignature.signature.startsWith('visual:') ? 'analysis.shared.visual' : 'analysis.shared.message', { n: g.sharedSignature.count, source: sharedSource(g.sharedSignature.signature) }))}</p>`
    : '';
  return `<section class="rgroup agroup" data-class="${id}" aria-labelledby="ana-g-${id}">` +
    `<div class="rgroup-head"><h3 id="ana-g-${id}">${esc(t(`analysis.class.${id}.name`))}</h3><span class="muted">${esc(tn('count.tests', g.items.length))}</span></div>` +
    `<p class="agroup-desc">${esc(t(`analysis.class.${id}.desc`))}</p>` +
    // Sind alle Tests der Gruppe ein bekanntes Problem, sagen deren Hinweise schon, was zu tun ist: keine allgemeine Empfehlung daneben.
    (g.items.every((i) => i.knownIssues?.length) ? '' : `<p class="agroup-rec"><strong>${esc(t('analysis.recommendation'))}:</strong> ${esc(t(`analysis.class.${id}.rec`))}</p>`) + shared +
    g.items.map((i) => itemHtml(i, openKeys.has(i.key) || (single && g.items.length === 1))).join('') + '</section>';
}

function render() {
  renderCore();
  renderAi();
  applyTestFocus();
}

function renderCore() {
  if (!view.runId) return;
  const status = $('#ana-status');
  const groupsEl = $('#ana-groups');
  $('#ana-summary').hidden = true;
  const openKeys = new Set($$('#ana-groups details[open]').map((d) => d.dataset.key));
  $('#ana-back').setAttribute('href', '#/ergebnisse');
  if (view.status === 'loading' || view.status === 'idle') {
    status.innerHTML = `<p class="muted">${esc(t('analysis.loading'))}</p>`;
    groupsEl.innerHTML = '';
    $('#ana-meta').textContent = '';
    return;
  }
  if (view.status === 'error') {
    status.innerHTML = `<div class="banner banner-fail" role="alert">${icon('alert')}<div class="banner-text">${esc(view.error)}</div></div>`;
    groupsEl.innerHTML = '';
    $('#ana-meta').textContent = '';
    return;
  }
  status.innerHTML = '';
  const { failed, groups } = view.data;
  if (!failed) {
    status.innerHTML = `<p class="muted">${esc(t('analysis.none'))}</p>`;
    groupsEl.innerHTML = '';
    $('#ana-meta').textContent = '';
    return;
  }
  $('#ana-meta').textContent = tn('analysis.summary', failed, { groups: tn('analysis.groups', groups.length) });
  renderSummary(view.data);
  const snap = cmpSnapshot(groupsEl);
  if (view.testFocus) openKeys.add(view.testFocus);
  groupsEl.innerHTML = groups.map((g) => groupHtml(g, openKeys, failed <= 3)).join('');
  cmpRestore(groupsEl, snap);
}

/** Zusammenfassung oben: nur gezählt aus der regelbasierten Auswertung, kein KI-Aufruf. */
function renderSummary(data) {
  const sum = analysisSummary(data);
  const card = $('#ana-summary');
  card.hidden = !sum.failed;
  if (card.hidden) return;
  const name = (g) => t(`analysis.class.${g.classId}.name`);
  $('#ana-summary-lead').textContent = sum.groups.length === 1
    ? t('analysis.sum.top.all', { name: name(sum.top) })
    : t('analysis.sum.top.most', { n: sum.top.count, name: name(sum.top) });
  const items = sum.groups.map((g) => `${name(g)}: ${tn('count.tests', g.count)}`);
  if (sum.visual) items.push(tn('analysis.sum.visual', sum.visual));
  if (sum.shared) items.push(t(sum.shared.visual ? 'analysis.shared.visual' : 'analysis.shared.message', { n: sum.shared.n, source: sum.shared.source }));
  $('#ana-summary-list').innerHTML = items.map((x) => `<li>${esc(x)}</li>`).join('');
}

/**
 * Sprung zu einem Test (`?test=`): erst nach dem ganzen Zeichnen, weil die gespeicherten Auswertungen darüber die Seite
 * noch verlängern. Dann hinscrollen, Fokus setzen und kurz hervorheben.
 */
function applyTestFocus() {
  if (!view.testFocus || view.status !== 'ready') return;
  const el = $(`#ana-groups details[data-key="${CSS.escape(view.testFocus)}"]`);
  view.testFocus = '';
  if (!el) return;
  el.scrollIntoView({ block: 'start' });
  el.querySelector('summary')?.focus({ preventScroll: true });
  flash(el);
}

/** Kurze Hervorhebung des Sprungziels, damit das Auge es findet (CSS `.is-flash`, ohne Bewegung bei reduzierter Animation). */
function flash(el) {
  el.classList.remove('is-flash');
  void el.offsetWidth; // Animation auch beim zweiten Sprung auf dasselbe Ziel neu starten
  el.classList.add('is-flash');
  el.addEventListener('animationend', () => el.classList.remove('is-flash'), { once: true });
}

// ---------------------------------------------------------------------------
// KI-Einschätzung (optional, nur auf Klick)
// ---------------------------------------------------------------------------
/** KI-Karte: erscheint erst, wenn das regelbasierte Ergebnis steht und mindestens ein Test fehlgeschlagen ist. */
function renderAi() {
  if (!view.runId) return;
  const done = view.status === 'ready' && view.data?.failed > 0;
  const download = $('#ana-download');
  download.hidden = !done;
  if (done) download.setAttribute('href', `/api/run/${view.runId}/analysis/export?lang=${getLang()}`);
  renderSaved();
  const card = $('#ana-ai');
  card.hidden = !done;
  if (!done) return;
  const ready = setup.aiReady();
  const s = setup.aiSettings();
  const running = view.ai.status === 'running';
  const deepRunning = running && view.ai.kind === 'deep';
  // Vorab sagen, was an wen geht, oder dass der Klick erst die Einrichtung öffnet.
  $('#ana-ai-hint').textContent = ready
    ? `${t('analysis.ai.sends', { service: setup.serviceName(s) })}${s.sendImages ? ` ${t(s.provider === 'cli' ? 'analysis.ai.sends.images.cli' : 'analysis.ai.sends.images')}` : setup.imagesPossible() ? ` ${t('analysis.ai.sends.noImages')}` : ''}`
    : t('analysis.ai.notReady');
  const button = $('#ana-ai-run');
  button.disabled = running;
  button.setAttribute('aria-busy', String(running && !deepRunning));
  button.textContent = t(running && !deepRunning ? 'analysis.ai.running' : 'analysis.ai.run');
  const deep = $('#ana-deep-run');
  deep.disabled = running;
  deep.setAttribute('aria-busy', String(deepRunning));
  $('#ana-deep-label').textContent = t(deepRunning ? 'analysis.deep.running' : 'chat.deep.button');
  $('#ana-ai-result').innerHTML = view.ai.status === 'error'
    ? `<div class="banner banner-fail" role="alert">${icon('alert')}<div class="banner-text">${esc(view.ai.error)}</div></div>`
    : deepRunning ? `<p class="chat-waiting" role="status"><span class="spinner" aria-hidden="true"></span>${esc(t('analysis.deep.waiting'))}</p>`
      : (view.issueCards || []).map(issueCardHtml).join('');
}

/** Am Lauf gespeicherte KI-Auswertungen: neueste zuerst, die neueste aufgeklappt. Sichtbar in jedem Modus. */
function renderSaved() {
  const card = $('#ana-saved');
  const list = view.saved || [];
  card.hidden = !(view.runId && list.length > 0);
  if (card.hidden) return;
  // Sprung aus der Historie: nur das Ziel aufklappen (statt der neuesten), danach gilt wieder der Aufklapp-Zustand.
  const target = view.focusPending ? focusEntry(list, view.focus) : undefined;
  const openIds = target ? new Set([target.id]) : new Set($$('#ana-saved-list details[open]').map((d) => d.dataset.id));
  // Fehlgeschlagene Tests verlinken und als Liste unter jede Auswertung stellen (erst, wenn die Auswertung geladen ist).
  const tests = view.status === 'ready' ? affectedTests(view.data, view.runId) : [];
  const affected = affectedHtml(tests, { max: 50 });
  $('#ana-saved-list').innerHTML = list.map((e, i) => {
    const when = new Date(e.createdAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
    const service = setup.presetName(e.preset) || e.service || e.provider;
    const bits = [when, service, e.model, e.images ? tn('analysis.ai.images', e.images) : ''].filter(Boolean).join(' · ');
    const deep = e.mode === 'intensive' ? ` <span class="run-deep">${icon('search')}${esc(t('chat.saved.deep'))}</span>` : '';
    const open = openIds.has(e.id) || e.id === view.freshId || (i === 0 && !openIds.size && !view.freshId);
    return `<details class="trow ai-entry" data-id="${esc(e.id)}"${open ? ' open' : ''}>` +
      `<summary><span class="st-ico">${icon('activity')}</span><span class="trow-title"><span>${esc(bits)}</span>${deep}</span>${icon('chevron', 'chev')}</summary>` +
      `<div class="trow-body">${answerHtml(e.text, tests)}${affected}` +
      `<p class="hint">${esc(t('analysis.ai.disclaimer'))}</p></div></details>`;
  }).join('');
  // Hinscrollen und hervorheben erst, wenn die Ansicht steht: Das Neuzeichnen nach dem Laden würde beides verwerfen.
  if (target && view.status !== 'idle' && view.status !== 'loading') {
    view.focusPending = false;
    const el = $(`#ana-saved-list details[data-id="${CSS.escape(target.id)}"]`);
    el?.scrollIntoView({ block: 'start' });
    el?.querySelector('summary')?.focus({ preventScroll: true });
    if (el) flash(el);
  }
}

async function runAi() {
  if (!setup.aiReady()) {
    await setup.openSetup();
    renderAi();
    return;
  }
  const id = view.runId;
  view.ai = { status: 'running', error: '', kind: 'normal' };
  renderAi();
  const r = await api(`/api/run/${id}/analysis/ai`, { lang: getLang() });
  if (view.runId !== id) return;
  if (r.ok) {
    view.saved = [r.data.entry, ...view.saved];
    view.freshId = r.data.entry.id;
    view.issueCards = (r.data.issueProposals || []).map((p) => ({ ...p, state: 'open' }));
    view.ai = { status: 'idle', error: '' };
    emit('analysis-saved', { id });
  } else {
    view.ai = { status: 'error', error: apiError(r.data, t('net.error', { message: String(r.status) })) };
  }
  renderAi();
  if (r.ok) $('#ana-saved').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/**
 * Intensiv-Analyse aus der Fehleranalyse: erst der Dialog (Dauer, Datenabfluss, Screenshots), dann ein einzelner Zug an das
 * KI-Programm des Testlotsen. Ohne Klick und Bestätigung geschieht nichts.
 */
async function runDeepAnalysis() {
  const id = view.runId;
  if (!id || view.ai.status === 'running') return;
  const engine = await loadEngine();
  if (!engine) {
    view.ai = { status: 'error', error: t('analysis.deep.noEngine'), kind: 'deep' };
    renderAi();
    return;
  }
  const answer = await confirmDeep(engine);
  if (!answer || view.runId !== id) return;
  view.ai = { status: 'running', error: '', kind: 'deep' };
  renderAi();
  const r = await runDeep(id, engine, answer.images);
  if (view.runId !== id) return;
  if (r.ok) {
    const saved = await api(`/api/run/${id}/analysis/saved`);
    if (view.runId !== id) return;
    if (saved.ok) view.saved = saved.data.saved || view.saved;
    view.freshId = r.savedId;
    view.ai = { status: 'idle', error: '' };
    emit('analysis-saved', { id });
  } else {
    view.ai = { status: 'error', error: r.error, kind: 'deep' };
  }
  renderAi();
  if (r.ok) $('#ana-saved').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// ---------------------------------------------------------------------------
// Bildvergleich: Darstellung wechseln, Regler bewegen
// ---------------------------------------------------------------------------
/** Bedienzustand der Bildvergleiche (Darstellung, Zoom, Unterschiede, Regler) vor dem Neuzeichnen merken. */
function cmpSnapshot(root) {
  const snap = new Map();
  for (const c of $$('.cmp', root)) {
    snap.set(c.dataset.key, { mode: c.dataset.mode, zoom: c.dataset.zoomLevel, diff: c.classList.contains('with-diff'), pos: $('.cmp-range', c).value });
  }
  return snap;
}

/** ... und danach wiederherstellen: Ein Neuzeichnen (z. B. Sprachwechsel) setzt Zoom und Auswahl nicht zurück. */
function cmpRestore(root, snap) {
  for (const c of $$('.cmp', root)) {
    const s = snap.get(c.dataset.key);
    if (!s) continue;
    if ($(`[data-cmp-mode="${s.mode}"]`, c)) setMode(c, s.mode);
    setZoom(c, s.zoom === 'actual' ? 'actual' : Number(s.zoom));
    const box = $('.cmp-with-diff', c);
    if (box) { box.checked = s.diff; c.classList.toggle('with-diff', s.diff); }
    $('.cmp-range', c).value = s.pos;
    c.style.setProperty('--pos', `${s.pos}%`);
    c.style.setProperty('--fade', String(s.pos / 100));
  }
}

function setMode(cmp, mode) {
  cmp.dataset.mode = mode;
  $$('[data-cmp-mode]', cmp).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cmpMode === mode)));
  const range = $('.cmp-range', cmp);
  const usesRange = mode === 'slider' || mode === 'fade';
  range.disabled = !usesRange;
  const label = mode === 'fade' ? t('analysis.cmp.range.fade') : t('analysis.cmp.range.slider');
  range.setAttribute('aria-label', label);
  $('.cmp-range-text', cmp).textContent = label;
}

/** Zoom setzen: pct = Prozent der Feldbreite (100 = einpassen) oder 'actual' (Originalgröße). */
function setZoom(cmp, pct) {
  const actual = pct === 'actual';
  cmp.dataset.zoomLevel = actual ? 'actual' : String(pct);
  cmp.style.setProperty('--zoom', actual ? 'auto' : `${pct}%`);
  cmp.classList.toggle('zoomed', actual || pct !== 100);
  $('.cmp-zoom-value', cmp).textContent = actual ? t('analysis.zoom.actual') : pct === 100 ? t('analysis.zoom.fit') : `${pct} %`;
  const now = actual ? 100 : pct;
  $('[data-zoom="out"]', cmp).disabled = stepZoom(now, -1) === now;
  $('[data-zoom="in"]', cmp).disabled = stepZoom(now, 1) === now;
}

/** Beide Felder des Vergleichs scrollen gemeinsam (anteilig, falls die Bilder verschieden groß sind). */
let syncing = false;
function syncScroll(source) {
  if (syncing) return;
  syncing = true;
  const fx = source.scrollWidth > source.clientWidth ? source.scrollLeft / (source.scrollWidth - source.clientWidth) : 0;
  const fy = source.scrollHeight > source.clientHeight ? source.scrollTop / (source.scrollHeight - source.clientHeight) : 0;
  for (const other of $$('.cmp-scroll', source.closest('.cmp-side'))) {
    if (other === source) continue;
    other.scrollLeft = fx * Math.max(0, other.scrollWidth - other.clientWidth);
    other.scrollTop = fy * Math.max(0, other.scrollHeight - other.clientHeight);
  }
  requestAnimationFrame(() => { syncing = false; });
}

/** Bedienung des Bildvergleichs (Darstellung, Zoom, Regler, gemeinsames Scrollen, Ladefehler) für eine Wurzel. */
function bindCompare(root) {
  root.addEventListener('click', (e) => {
    // Nur die Zoom-Schaltflächen (der Container trägt die Stufe in data-zoom-level).
    const z = e.target.closest('button[data-zoom]');
    if (!z) return;
    const cmp = z.closest('.cmp');
    const cur = cmp.dataset.zoomLevel === 'actual' ? 100 : Number(cmp.dataset.zoomLevel);
    if (z.dataset.zoom === 'fit') setZoom(cmp, 100);
    else if (z.dataset.zoom === 'actual') setZoom(cmp, 'actual');
    else setZoom(cmp, stepZoom(cur, z.dataset.zoom === 'in' ? 1 : -1));
  });
  root.addEventListener('change', (e) => {
    if (e.target.matches('.cmp-with-diff')) e.target.closest('.cmp').classList.toggle('with-diff', e.target.checked);
  });
  // scroll und error bubbeln nicht: im Capture-Modus abfangen.
  root.addEventListener('scroll', (e) => { if (e.target.matches?.('.cmp-scroll')) syncScroll(e.target); }, true);
  root.addEventListener('error', (e) => {
    const img = e.target;
    if (!img.matches?.('.cmp img')) return;
    const p = document.createElement('p');
    p.className = 'cmp-missing';
    p.textContent = t('analysis.img.missing', { label: img.alt });
    img.replaceWith(p);
  }, true);
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cmp-mode]');
    if (btn) setMode(btn.closest('.cmp'), btn.dataset.cmpMode);
  });
  root.addEventListener('input', (e) => {
    const range = e.target.closest('.cmp-range');
    if (!range) return;
    const cmp = range.closest('.cmp');
    cmp.style.setProperty('--pos', `${range.value}%`);
    cmp.style.setProperty('--fade', String(range.value / 100));
  });
}

export function init() {
  bindCompare($('#ana-groups'));
  bindCompare($('#cmpv-body'));
  $('#ana-groups').addEventListener('click', (e) => {
    const toggle = e.target.closest('.known-toggle');
    if (toggle) { toggleKnown(toggle); return; }
    const full = e.target.closest('.known-full-btn');
    if (full) { toggleKnownFull(full); return; }
    const b = e.target.closest('[data-popout-compare]');
    if (!b) return;
    e.preventDefault(); // der Button sitzt im <summary>: nicht zusätzlich auf- oder zuklappen
    openCompareWindow(b.dataset.popoutCompare);
  });
  $('#ana-ai-run').addEventListener('click', runAi);
  $('#ana-ai-result').addEventListener('click', (e) => {
    const save = e.target.closest('[data-issue-save]');
    if (save) { saveCard(view.issueCards.find((c) => c.id === save.dataset.issueSave), renderAi); return; }
    const drop = e.target.closest('[data-issue-drop]');
    if (drop) dropCard(view.issueCards.find((c) => c.id === drop.dataset.issueDrop), renderAi);
  });
  $('#ana-deep-run').addEventListener('click', runDeepAnalysis);
  on('ai-settings', renderAi);
  on('lang-change', () => { render(); renderCompare(); });
}
