// Einrichtung der KI-Analyse: Dialog beim ersten Start und in den Einstellungen.
// Alle Angaben speichert der Dienst lokal (Standard: .env im Projekt, oder ein eigener Pfad).
// Der Schlüssel verlässt den Dienst nie: Der Browser sieht nur eine Maske.
import { $, esc, api, apiError, emit, on, toast, confirmDialog } from './core.js';
import { t, getLang, locale } from './i18n.js';
import {
  analysisTarget, argsFromText, argsToText, buildSetupPatch, presetKind, validateSetup,
} from './logic.js';

const store = {
  /** Antwort von GET /api/settings/analysis (oder null, solange sie fehlt). */
  data: null,
  /** Der Dialog wurde beim ersten Start geöffnet (zeigt „Später“). */
  first: false,
  /** Ein Aufruf des Verbindungstests läuft. */
  testing: false,
};

const presets = () => store.data?.presets || [];
const presetById = (id) => presets().find((p) => p.id === id);
/** Text der Voreinstellung in der aktiven Sprache (`label`/`labelEn`, `hint`/`hintEn`). */
const pick = (p, key) => (getLang() === 'en' && p[`${key}En`]) || p[key];
const presetLabel = (p) => pick(p, 'label');
const presetHint = (p) => pick(p, 'hint');

/** Aktuelle Einstellungen des Dienstes (ohne Schlüssel) oder null. */
export const aiSettings = () => store.data?.settings || null;
/** KI ist vollständig eingerichtet und die Einwilligung gilt für das aktuelle Ziel. */
export const aiReady = () => !!store.data?.settings?.ready;

/** Der gewählte Dienst kann Screenshots bekommen (API-Dienste immer, Programme nur mit `imageFiles`). */
export const imagesPossible = () => {
  const s = store.data?.settings;
  if (!s?.provider) return false;
  return s.provider !== 'cli' || presetById(s.preset)?.imageFiles === true;
};

// ---------------------------------------------------------------------------
// Laden und Status
// ---------------------------------------------------------------------------
export async function load() {
  const r = await api('/api/settings/analysis');
  if (!r.ok) return false;
  store.data = r.data;
  renderStatus();
  emit('ai-settings', { ready: aiReady() });
  return true;
}

/** Übersicht der gespeicherten Angaben auf der Einstellungsseite (ohne Schlüssel, nur dessen Maske). */
function renderSummary() {
  const dl = $('#ai-summary');
  const s = store.data?.settings;
  const loc = store.data?.location;
  const revoke = $('#ai-consent-revoke');
  revoke.hidden = !s?.consentAt;
  if (!s || !s.provider) {
    dl.hidden = !loc;
    dl.innerHTML = loc ? `<dt>${esc(t('prefs.ai.location'))}</dt><dd><code>${esc(loc.path)}</code></dd>` : '';
    return;
  }
  const rows = [[t('setup.provider'), serviceName(s)]];
  if (s.provider === 'cli') {
    rows.push([t('setup.cli.command'), [s.cliCommand, ...s.cliArgs].join(' ')]);
  } else {
    rows.push([t('setup.baseUrl'), s.baseUrl || '—'], [t('setup.model'), s.model || '—'], [t('setup.apiKey'), s.hasApiKey ? s.apiKeyHint : t('prefs.ai.none')]);
    rows.push([t('prefs.ai.images'), t(s.sendImages ? 'prefs.ai.yes' : 'prefs.ai.no')]);
  }
  rows.push([t('prefs.ai.timeout'), t('prefs.ai.seconds', { n: s.timeoutSec })]);
  const consent = s.consentValid
    ? t('prefs.ai.consentSince', { when: new Date(s.consentAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) })
    : t('prefs.ai.consentMissing');
  rows.push([t('setup.consent.legend'), consent]);
  if (loc) rows.push([t('prefs.ai.location'), loc.path]);
  dl.hidden = false;
  dl.innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
}

async function revokeConsent() {
  const ok = await confirmDialog({
    title: t('prefs.ai.revoke'),
    message: t('prefs.ai.revoke.message'),
    confirmLabel: t('prefs.ai.revoke'),
    danger: true,
  });
  if (!ok) return;
  const r = await api('/api/settings/analysis', { consent: false }, 'PUT');
  if (!r.ok) return toast(apiError(r.data, t('setup.error.save')), 'error');
  store.data = r.data;
  renderStatus();
  emit('ai-settings', { ready: aiReady() });
  toast(t('prefs.ai.revoked'), 'success');
}

/** Einstellungsseite wird gezeigt: aktuellen Stand vom Dienst holen (eine andere Registerkarte kann ihn geändert haben). */
export async function onShow() {
  await load();
}

/** Anzeigename des gespeicherten Dienstes. */
/** Anzeigename einer Voreinstellung in der aktiven Sprache; leer, wenn sie nicht (mehr) existiert. */
export function presetName(id) {
  const p = presetById(id);
  return p ? presetLabel(p) : '';
}

export function serviceName(s) {
  const p = presetById(s.preset);
  return p ? presetLabel(p) : s.provider;
}

function renderStatus() {
  const el = $('#ai-status');
  const s = store.data?.settings;
  if (!el || !s) return;
  renderSummary();
  if (!s.provider) {
    el.textContent = t(s.setup === 'done' ? 'setup.status.none' : 'setup.status.off');
    return;
  }
  const name = serviceName(s);
  if (!s.complete) el.textContent = t('setup.status.incomplete', { name });
  else if (!s.consentValid) el.textContent = t('setup.status.noConsent', { name });
  else el.textContent = t('setup.status.ready', { name, model: s.model ? ` · ${s.model}` : '' });
}

// ---------------------------------------------------------------------------
// Dialog
// ---------------------------------------------------------------------------
const dlg = () => $('#ai-setup-dialog');
const val = (sel) => $(sel).value;

function renderPresetOptions(selected) {
  const select = $('#ai-preset');
  const groups = { api: [], local: [], cli: [] };
  for (const p of presets()) groups[presetKind(p)].push(p);
  const opt = (p) => `<option value="${esc(p.id)}">${esc(presetLabel(p))}</option>`;
  select.innerHTML = `<option value="">${esc(t('setup.provider.none'))}</option>` +
    ['api', 'local', 'cli'].filter((k) => groups[k].length)
      .map((k) => `<optgroup label="${esc(t(`setup.group.${k}`))}">${groups[k].map(opt).join('')}</optgroup>`).join('');
  select.value = selected;
}

/** Felder des gewählten Dienstes zeigen und mit Voreinstellung oder gespeicherten Werten füllen. */
function applyPreset(id, { fill }) {
  const p = presetById(id);
  const s = store.data.settings;
  const sameAsStored = !!p && s.preset === id && s.provider === p.type;
  const type = p ? p.type : '';
  $('#ai-api-fields').hidden = !p || type === 'cli';
  $('#ai-cli-fields').hidden = !p || type !== 'cli';
  $('#ai-common-fields').hidden = !p;
  $('#ai-preset-hint').textContent = p ? presetHint(p) || '' : '';
  // Programme (CLI) bekommen Bilder nur, wenn ihre Voreinstellung das vorsieht (imageFiles).
  const canImages = !!p && (type !== 'cli' || p.imageFiles === true);
  $('#ai-images-row').hidden = !canImages;
  $('#ai-images-hint').hidden = !canImages;
  $('#ai-images-hint').textContent = t(type === 'cli' ? 'setup.images.hint.cli' : 'setup.images.hint');
  if (p && fill) {
    if (type === 'cli') {
      $('#ai-cli-command').value = sameAsStored ? s.cliCommand : p.command || '';
      $('#ai-cli-args').value = argsToText(sameAsStored ? s.cliArgs : p.args);
    } else {
      $('#ai-base-url').value = sameAsStored ? s.baseUrl : p.baseUrl || '';
      $('#ai-model').value = sameAsStored ? s.model : '';
      $('#ai-api-key').value = '';
      $('#ai-key-clear').checked = false;
    }
    $('#ai-images').checked = canImages && sameAsStored ? s.sendImages : false;
    $('#ai-timeout').value = String(sameAsStored ? s.timeoutSec : s.timeoutSec || 120);
  }
  if (p && type !== 'cli') {
    $('#ai-base-url').placeholder = p.baseUrlPlaceholder || '';
    const optional = p.keyRequired === false;
    $('#ai-key-optional').hidden = !optional;
    $('#ai-key-optional').textContent = optional ? ` (${t('setup.optional')})` : '';
    const stored = sameAsStored && s.hasApiKey;
    $('#ai-key-stored').hidden = !stored;
    $('#ai-key-stored').textContent = stored ? t('setup.apiKey.stored', { hint: s.apiKeyHint }) : '';
    $('#ai-key-clear-row').hidden = !stored;
  }
  updateConsent();
}

/** Form → Eingaben für die reine Logik (logic.js). */
function readForm() {
  const id = val('#ai-preset');
  const p = presetById(id);
  const s = store.data.settings;
  const custom = $('#ai-loc-custom').checked;
  const loc = store.data.location;
  const type = p ? p.type : '';
  const sameAsStored = !!p && s.preset === id && s.provider === type;
  return {
    preset: id,
    type,
    baseUrl: val('#ai-base-url'),
    apiKey: val('#ai-api-key'),
    // Der gespeicherte Schlüssel gilt nur für sein Ziel: Bei neuer Adresse verwirft ihn der Dienst.
    hasStoredKey: sameAsStored && s.hasApiKey && analysisTarget(type, val('#ai-base-url'), val('#ai-cli-command')) === analysisTarget(s.provider, s.baseUrl, s.cliCommand),
    clearKey: $('#ai-key-clear').checked,
    keyRequired: p ? p.keyRequired !== false : true,
    authStyle: p?.authStyle,
    model: val('#ai-model'),
    cliCommand: val('#ai-cli-command'),
    cliArgsText: val('#ai-cli-args'),
    timeoutSec: val('#ai-timeout'),
    sendImages: $('#ai-images').checked,
    imageFiles: p?.imageFiles === true,
    consent: $('#ai-consent').checked,
    locationCustom: custom,
    locationPath: val('#ai-loc-path'),
    locationChanged: custom !== !loc.isDefault || (custom && val('#ai-loc-path').trim() !== loc.path),
  };
}

/**
 * Einwilligung: gilt sie für das Ziel im Formular, bleibt der Haken gesetzt. Ändern sich Dienst, Adresse
 * oder Befehl, muss der Nutzer sie erneut bestätigen.
 */
let consentTargetSeen = '';
function updateConsent() {
  const f = readForm();
  if (!f.type) return;
  const target = analysisTarget(f.type, f.baseUrl, f.cliCommand);
  if (target === consentTargetSeen) return;
  const s = store.data.settings;
  const stillValid = s.consentValid && s.consentFor === target;
  $('#ai-consent').checked = stillValid;
  $('#ai-consent-changed').hidden = !(s.consentAt && !stillValid && consentTargetSeen !== '');
  consentTargetSeen = target;
}

function renderLocation() {
  const loc = store.data.location;
  $('#ai-loc-default-text').textContent = t('setup.location.default', { path: loc.defaultPath });
  $('#ai-loc-default').checked = loc.isDefault;
  $('#ai-loc-custom').checked = !loc.isDefault;
  $('#ai-loc-path').value = loc.isDefault ? '' : loc.path;
  $('#ai-loc-path-row').hidden = loc.isDefault;
  for (const sel of ['#ai-loc-default', '#ai-loc-custom', '#ai-loc-path']) $(sel).disabled = loc.fixed;
  const note = $('#ai-loc-note');
  note.hidden = !(loc.fixed || loc.notIgnored);
  note.textContent = loc.fixed ? t('setup.location.fixed', { path: loc.path }) : loc.notIgnored ? t('setup.location.notIgnored') : '';
}

function showResult(text, kind) {
  const el = $('#ai-setup-result');
  el.hidden = !text;
  el.textContent = text;
  el.dataset.kind = kind || '';
}

/** Öffnet den Dialog. `first`: beim ersten Start, dann mit „Später“. */
export async function openSetup({ first = false } = {}) {
  if (!store.data && !(await load())) {
    toast(t('setup.error.unavailable'), 'error');
    return;
  }
  store.first = first;
  const s = store.data.settings;
  consentTargetSeen = '';
  renderPresetOptions(s.provider ? (presetById(s.preset) ? s.preset : (presets().find((p) => p.type === s.provider)?.id ?? '')) : '');
  applyPreset(val('#ai-preset'), { fill: true });
  $('#ai-consent-changed').hidden = true;
  renderLocation();
  showResult('', '');
  $('#ai-skip').hidden = !first;
  dlg().showModal();
}

async function save(event) {
  event.preventDefault();
  const f = readForm();
  const problem = validateSetup(f);
  if (problem) return showResult(t(problem), 'error');
  showResult('', '');
  $('#ai-save').disabled = true;
  const r = await api('/api/settings/analysis', buildSetupPatch(f), 'PUT');
  $('#ai-save').disabled = false;
  if (!r.ok) return showResult(apiError(r.data, t('setup.error.save')), 'error');
  store.data = r.data;
  renderStatus();
  dlg().close();
  toast(t('setup.saved'), 'success');
  emit('ai-settings', { ready: aiReady() });
}

async function skip() {
  const r = await api('/api/settings/analysis', { setup: 'skipped' }, 'PUT');
  if (r.ok) store.data = r.data;
  dlg().close();
  renderStatus();
}

async function testConnection() {
  const f = readForm();
  const problem = validateSetup({ ...f, locationCustom: false });
  if (!f.type) return showResult(t('setup.test.noProvider'), 'error');
  if (problem) return showResult(t(problem), 'error');
  if (store.testing) return;
  store.testing = true;
  $('#ai-test').disabled = true;
  showResult(t('setup.test.running'), 'info');
  const patch = buildSetupPatch(f);
  delete patch.location;
  delete patch.setup;
  const r = await api('/api/settings/analysis/test', patch);
  store.testing = false;
  $('#ai-test').disabled = false;
  if (r.ok) showResult(t('setup.test.ok', { answer: r.data.answer || '—' }), 'ok');
  else showResult(t('setup.test.failed', { message: apiError(r.data, String(r.status)) }), 'error');
}

// ---------------------------------------------------------------------------
// Einstieg
// ---------------------------------------------------------------------------
/** Nach dem Laden des Katalogs: beim allerersten Start den Dialog anbieten (überspringbar). */
export async function maybeOpenOnStart() {
  if (!(await load())) return;
  if (store.data.needsSetup) await openSetup({ first: true });
}

export function init() {
  $('#ai-setup-open').addEventListener('click', () => openSetup());
  $('#ai-consent-revoke').addEventListener('click', revokeConsent);
  $('#ai-setup-form').addEventListener('submit', save);
  $('#ai-cancel').addEventListener('click', () => dlg().close());
  $('#ai-skip').addEventListener('click', skip);
  $('#ai-test').addEventListener('click', testConnection);
  $('#ai-preset').addEventListener('change', () => applyPreset(val('#ai-preset'), { fill: true }));
  for (const sel of ['#ai-base-url', '#ai-cli-command']) $(sel).addEventListener('input', updateConsent);
  $('#ai-loc-default').addEventListener('change', () => { $('#ai-loc-path-row').hidden = true; });
  $('#ai-loc-custom').addEventListener('change', () => { $('#ai-loc-path-row').hidden = false; $('#ai-loc-path').focus(); });
  on('lang-change', () => {
    renderStatus();
    if (dlg().open && store.data) {
      renderPresetOptions(val('#ai-preset'));
      applyPreset(val('#ai-preset'), { fill: false });
      $('#ai-loc-default-text').textContent = t('setup.location.default', { path: store.data.location.defaultPath });
    }
  });
  renderStatus();
}
