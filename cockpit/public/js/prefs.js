// Einstellungen: Darstellung und Sprache, Standardwerte für Testläufe.
// Alles liegt im Browser (localStorage) dieses Rechners. Theme und Sprache setzt app.js (Ereignisse pref-theme, pref-lang).
import { $, $$, emit, on, state, savePrefs, toast, loadRunDefaults, saveRunDefaults, autoAnalysisEnabled, saveAutoAnalysis, chatSendMode, saveChatSend } from './core.js';
import { t, LANG_KEY } from './i18n.js';
import { applyRunDefaults, fixedLang, parseRunDefaults, runDefaultsChanged } from './logic.js';

const THEME_KEY = 'aem-cockpit-theme';

const read = (key) => {
  try { return localStorage.getItem(key); } catch { return null; }
};

// ---------------------------------------------------------------------------
// Darstellung und Sprache
// ---------------------------------------------------------------------------
function renderAppearance() {
  const theme = read(THEME_KEY);
  const themeValue = theme === 'light' || theme === 'dark' ? theme : 'system';
  $$('input[name="pref-theme"]').forEach((r) => { r.checked = r.value === themeValue; });
  const lang = fixedLang(read(LANG_KEY)) || 'system';
  $$('input[name="pref-lang"]').forEach((r) => { r.checked = r.value === lang; });
  $('#pref-lang-hint').textContent = t('prefs.lang.hint.system');
  $('#pref-auto-analysis').checked = autoAnalysisEnabled();
  const send = chatSendMode();
  $$('input[name="pref-chat-send"]').forEach((r) => { r.checked = r.value === send; });
  $('#pref-chat-send-hint').textContent = send ? '' : t('prefs.send.hint.unset');
}

// ---------------------------------------------------------------------------
// Standardwerte für Testläufe
// ---------------------------------------------------------------------------
function renderRunDefaults() {
  const d = loadRunDefaults();
  $$('input[name="pref-run-use"]').forEach((r) => { r.checked = r.value === d.use; });
  $$('input[name="pref-run-mode"]').forEach((r) => { r.checked = r.value === d.mode; });
  $('#pref-run-slowmo').value = String(d.slowMo);
  $('#pref-run-repeat').value = String(d.repeatEach);
  $('#pref-run-smoke').checked = d.smokeGate;
  updateRunFields();
  updateSaveButton();
}

/** „Speichern“ nur, wenn das Formular vom gespeicherten Stand abweicht. */
function updateSaveButton() {
  $('#pref-run-save').disabled = !runDefaultsChanged(loadRunDefaults(), readRunDefaults());
}

/** Felder nur bedienbar, wenn feste Standardwerte gelten sollen; das Tempo nur bei „Sichtbar“. */
function updateRunFields() {
  const fixed = $('#pref-run-fixed').checked;
  $('#pref-run-fields').disabled = !fixed;
  const headed = $('input[name="pref-run-mode"]:checked')?.value === 'headed';
  $('#pref-run-slowmo').disabled = !fixed || !headed;
}

function readRunDefaults() {
  return parseRunDefaults({
    use: $('input[name="pref-run-use"]:checked')?.value,
    mode: $('input[name="pref-run-mode"]:checked')?.value,
    slowMo: Number($('#pref-run-slowmo').value),
    repeatEach: Number($('#pref-run-repeat').value),
    smokeGate: $('#pref-run-smoke').checked,
  });
}

function saveRun(event) {
  event.preventDefault();
  const d = readRunDefaults();
  saveRunDefaults(d);
  // Gleich wirksam: Der nächste Testlauf startet mit diesen Werten (laufende Läufe bleiben unberührt).
  if (applyRunDefaults(state, d)) {
    savePrefs();
    emit('run-defaults-applied', {});
  }
  renderRunDefaults();
  toast(t(d.use === 'fixed' ? 'prefs.run.saved.fixed' : 'prefs.run.saved.last'), 'success');
}

/** Einstellungsseite wird gezeigt. */
export function onShow() {
  renderAppearance();
  renderRunDefaults();
}

export function init() {
  $('#pref-appearance').addEventListener('change', (e) => {
    if (e.target.name === 'pref-theme') emit('pref-theme', { value: e.target.value });
    if (e.target.name === 'pref-lang') emit('pref-lang', { value: e.target.value });
    if (e.target.name === 'pref-chat-send') saveChatSend(e.target.value);
    if (e.target.id === 'pref-auto-analysis') saveAutoAnalysis(e.target.checked); // gleich wirksam, kein Speichern-Knopf
  });
  $('#pref-run-form').addEventListener('change', () => { updateRunFields(); updateSaveButton(); });
  // Tippen in „Wiederholungen“ zählt sofort, nicht erst beim Verlassen des Felds.
  $('#pref-run-form').addEventListener('input', updateSaveButton);
  $('#pref-run-form').addEventListener('submit', saveRun);
  on('theme-change', renderAppearance);
  // Sprachwechsel: Auswahl und Hinweis aktualisieren. Die Formularwerte bleiben.
  on('lang-change', renderAppearance);
  renderAppearance();
  renderRunDefaults();
}
