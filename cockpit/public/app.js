// Einstieg des Cockpits: Sprache, Reiter-Routing, Theme, Lauf-Anzeige im Kopf, Beenden.
// Vanilla-JS mit ES-Modulen, kein Build-Schritt.
import { $, $$, on, emit, loadPrefs, applyStoredRunDefaults, api, confirmDialog } from './js/core.js';
import { resolveTheme, resolveLang, compareFromHash, fixedLang, runFromHash } from './js/logic.js';
import { t, setLang, LANG_KEY, LANG_SERVER_KEY } from './js/i18n.js';
import * as testrun from './js/testrun.js';
import * as results from './js/results.js';
import * as history from './js/history.js';
import * as tools from './js/tools.js';
import * as analysis from './js/analysis.js';
import * as setup from './js/setup.js';
import * as prefs from './js/prefs.js';
import * as chat from './js/chat.js';

// ---------------------------------------------------------------------------
// Sprache: dauerhafte Wahl aus den Einstellungen (de, en), sonst Systemsprache (de* -> Deutsch, sonst Englisch).
// Das Setzen von <html lang> vor dem ersten Zeichnen passiert im <head> von index.html.
// ---------------------------------------------------------------------------
function storedLang() {
  try { return fixedLang(localStorage.getItem(LANG_KEY)); } catch { return null; }
}

/** Übersetzt alle Elemente mit data-i18n, data-i18n-title, -aria-label und -placeholder. */
function applyStatic() {
  $$('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  const attrs = [['title', 'i18nTitle'], ['aria-label', 'i18nAriaLabel'], ['placeholder', 'i18nPlaceholder']];
  for (const [attr, key] of attrs) {
    $$(`[data-i18n-${attr}]`).forEach((el) => el.setAttribute(attr, t(el.dataset[key])));
  }
}

/** Sprache setzen und die Oberfläche neu beschriften. Die Module zeichnen sich über `lang-change` neu. */
function applyLang(lang) {
  setLang(lang);
  document.documentElement.lang = lang;
  applyStatic();
  updateTitle();
  renderPill();
  emit('lang-change', { lang });
}

const systemLanguages = () => navigator.languages || [navigator.language];

function initLang() {
  try { localStorage.removeItem(LANG_SERVER_KEY); } catch { /* Rest der früheren Neustart-Regel */ }
  applyLang(resolveLang(storedLang(), systemLanguages()));
  // Sprache aus den Einstellungen: 'system' | 'de' | 'en'. Gilt dauerhaft, auch nach einem Neustart.
  on('pref-lang', ({ value }) => {
    try {
      if (fixedLang(value)) localStorage.setItem(LANG_KEY, value);
      else localStorage.removeItem(LANG_KEY);
    } catch { /* privater Modus */ }
    applyLang(resolveLang(storedLang(), systemLanguages()));
  });
}

// ---------------------------------------------------------------------------
// Theme: gespeicherte Wahl, sonst Systemeinstellung. Das Setzen vor dem ersten
// Zeichnen passiert im <head> von index.html.
// ---------------------------------------------------------------------------
const THEME_KEY = 'aem-cockpit-theme';
const media = window.matchMedia('(prefers-color-scheme: dark)');

function storedTheme() {
  try { return localStorage.getItem(THEME_KEY); } catch { return null; }
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  emit('theme-change', { theme, stored: storedTheme() });
}

function initTheme() {
  applyTheme(resolveTheme(storedTheme(), media.matches));
  // Theme aus den Einstellungen: 'system' | 'light' | 'dark'.
  on('pref-theme', ({ value }) => {
    try {
      if (value === 'light' || value === 'dark') localStorage.setItem(THEME_KEY, value);
      else localStorage.removeItem(THEME_KEY);
    } catch { /* privater Modus */ }
    applyTheme(resolveTheme(storedTheme(), media.matches));
  });
  // Ohne eigene Wahl dem System folgen.
  media.addEventListener('change', () => {
    if (!storedTheme()) applyTheme(resolveTheme(null, media.matches));
  });
}

// ---------------------------------------------------------------------------
// Reiter (Hash-Routing: #/assistent, #/testlauf, #/ergebnisse). Der erste ist der Standard beim Start.
// ---------------------------------------------------------------------------
const TABS = ['assistent', 'testlauf', 'ergebnisse'];

function currentTab() {
  const m = location.hash.match(/^#\/([a-z]+)/);
  return m && TABS.includes(m[1]) ? m[1] : TABS[0];
}

/** Einstellungen (Zahnrad im Kopf): eigene Seite, aber kein Reiter. */
const isSettings = () => /^#\/einstellungen\/?$/.test(location.hash);

/** Eigenes Fenster mit einem einzelnen Bildvergleich: ohne Kopfleiste und Historie. */
const isPopup = () => compareFromHash(location.hash) !== null;

function updateTitle() {
  const compareWindow = isPopup();
  document.documentElement.classList.toggle('popup', compareWindow);
  const name = compareWindow ? t('analysis.compare.title') : isSettings() ? t('prefs.title') : t(`tab.${currentTab()}`);
  document.title = `${name} · ${t('app.title')}`;
}

function route() {
  const settings = isSettings();
  const tab = currentTab();
  $('#tab-einstellungen').hidden = !settings;
  const gear = $('#settings-link');
  if (settings) gear.setAttribute('aria-current', 'page'); else gear.removeAttribute('aria-current');
  for (const name of TABS) {
    const selected = !settings && name === tab;
    $(`#tab-${name}`).hidden = !selected;
    const link = $(`#tab-btn-${name}`);
    link.setAttribute('aria-selected', String(selected));
    // Auf der Einstellungsseite ist kein Reiter gewählt; der erste Reiter bleibt per Tab erreichbar.
    link.tabIndex = selected || (settings && name === TABS[0]) ? 0 : -1;
  }
  updateTitle();
  if (settings) { setup.onShow(); prefs.onShow(); tools.onShow(); chat.ensureEngines(); }
  if (tab === 'testlauf') testrun.onShow();
  if (!settings && runFromHash(location.hash)) results.openRunById(runFromHash(location.hash)).catch(() => {});
  if (!settings && tab === 'assistent') chat.onShow();
  analysis.onRoute();
}

function initTabs() {
  $('.tabs').addEventListener('keydown', (e) => {
    const keys = { ArrowRight: 1, ArrowLeft: -1 };
    if (!(e.key in keys) && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const i = TABS.indexOf(currentTab());
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1
      : (i + keys[e.key] + TABS.length) % TABS.length;
    location.hash = `#/${TABS[next]}`;
    $(`#tab-btn-${TABS[next]}`).focus();
  });
  window.addEventListener('hashchange', route);
}

// ---------------------------------------------------------------------------
// Lauf-Anzeige im Kopf (unabhängig vom offenen Reiter)
// ---------------------------------------------------------------------------
let pillState = { running: false, elapsed: '' };

function renderPill() {
  const pill = $('#run-pill');
  pill.hidden = !pillState.running;
  if (pillState.running) {
    $('#run-pill-text').textContent = t('top.runPill.elapsed', { elapsed: pillState.elapsed || '0:00' });
  }
}

function initRunIndicators() {
  const pill = $('#run-pill');
  const dot = $('#tab-dot');
  pill.addEventListener('click', () => { location.hash = '#/ergebnisse'; });
  on('run-state', (d) => {
    pillState = { running: !!d.running, elapsed: d.elapsed };
    renderPill();
    const known = ['running', 'passed', 'failed', 'flaky'];
    dot.hidden = !known.includes(d.status);
    dot.dataset.status = d.status;
  });
}

// ---------------------------------------------------------------------------
// Beenden
// ---------------------------------------------------------------------------
function initShutdown() {
  $('#shutdown').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: t('shutdown.dialog.title'),
      message: t('shutdown.dialog.message'),
      confirmLabel: t('shutdown.dialog.confirm'),
      danger: true,
    });
    if (!ok) return;
    await api('/api/shutdown', {});
    const note = document.createElement('p');
    note.style.cssText = 'padding:48px;text-align:center;font-family:system-ui;color:#5f6166';
    note.textContent = t('shutdown.done');
    document.body.replaceChildren(note);
  });
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
async function main() {
  initLang();
  initTheme();
  loadPrefs();
  applyStoredRunDefaults();
  testrun.init();
  results.init();
  analysis.init();
  setup.init();
  prefs.init();
  history.init();
  tools.init();
  chat.init();
  initTabs();
  initRunIndicators();
  initShutdown();
  route();

  // Laufenden Lauf nach Reload wiedererkennen und zur Ergebnisansicht wechseln.
  results.resumeActiveRun().then((resumed) => {
    if (resumed && !location.hash) location.hash = '#/ergebnisse';
  }).catch(() => {});

  await testrun.loadEnvironments();
  await testrun.loadCatalog();
  // Beim allerersten Start die optionale KI-Einrichtung anbieten (überspringbar).
  // Im eigenen Bildvergleich-Fenster stört der Erststart-Dialog.
  if (!isPopup()) await setup.maybeOpenOnStart();
}

main();
