// Intensiv-Analyse: Vorwarndialog und Start, gemeinsam für den Testlotsen (Gespräch) und die Fehleranalyse (Einzelzug).
// Es geht nie etwas ohne Klick und Bestätigung im Dialog an die KI.
import { $, api, apiError } from './core.js';
import { t, getLang } from './i18n.js';
import { takeNdjson } from './logic.js';

/** Das im Testlotsen gewählte KI-Programm (gemeinsam, damit Fehleranalyse und Testlotse dasselbe nutzen). */
export const ENGINE_KEY = 'aem-cockpit-chat-engine';

export const storedEngine = () => { try { return localStorage.getItem(ENGINE_KEY) || ''; } catch { return ''; } };

/** Wahl: das gespeicherte, sonst das erste geprüfte, sonst irgendein verfügbares Programm. */
export function pickEngine(engines, wanted) {
  const avail = (engines || []).filter((e) => e.available);
  return avail.find((e) => e.id === wanted) || avail.find((e) => e.verified) || avail[0];
}

/** Verfügbares Programm laden; undefined, wenn keins gefunden wurde. */
export async function loadEngine() {
  const r = await api('/api/chat/engines');
  return r.ok ? pickEngine(r.data.engines, storedEngine()) : undefined;
}

/**
 * Dialog vor der Intensiv-Analyse: Dauer und Datenabfluss stehen dort, Screenshots nur per Haken (Standard aus) und nur,
 * wenn das KI-Programm Bilder unterstützt. Abbrechen oder Esc schickt nichts. Antwort: `{ images }` oder null.
 */
export function confirmDeep(engine) {
  const dlg = $('#chat-deep-dialog');
  const supported = engine?.images === true;
  const box = $('#chat-deep-images');
  box.checked = false;
  box.disabled = !supported;
  $('#chat-deep-data').textContent = t('chat.deep.data', { engine: engine?.label || '' });
  $('#chat-deep-images-hint').textContent = supported ? t('chat.deep.images.hint', { engine: engine.label }) : t('chat.deep.images.unsupported');
  dlg.returnValue = 'cancel';
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok' ? { images: supported && box.checked } : null), { once: true });
    dlg.showModal();
  });
}

/**
 * Einzelzug ohne Gespräch (Fehleranalyse): schickt die Intensiv-Analyse an den Testlotsen-Endpunkt und wartet auf das Ende.
 * Der Server legt die Auswertung am Lauf ab. Ergebnis: `{ ok: true, savedId }` oder `{ ok: false, error }`.
 */
export async function runDeep(runId, engine, images) {
  let res;
  try {
    res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ engine: engine.id, message: t('chat.deep.prompt', { id: runId }), lang: getLang(), kind: 'auto', runId, mode: 'intensive', images: images === true }),
    });
  } catch (err) {
    return { ok: false, error: t('net.error', { message: err.message }) };
  }
  if (!res.ok || !res.body) {
    let data = {};
    try { data = await res.json(); } catch { /* leer */ }
    return { ok: false, error: apiError(data, t('chat.error.generic')) };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let savedId = '';
  let sessionId = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { items, rest } = takeNdjson(buffer);
    buffer = rest;
    for (const ev of items) {
      if (ev.type === 'session') sessionId = ev.sessionId;
      if (ev.type === 'error') return { ok: false, error: apiError(ev, t('chat.error.generic')) };
      if (ev.type === 'done' && ev.savedId) savedId = ev.savedId;
    }
  }
  // Der Einzelzug braucht das Gespräch nicht weiter (der Server behält es sonst bis zum Neustart).
  if (sessionId) api('/api/chat/reset', { sessionId }).catch(() => {});
  return savedId ? { ok: true, savedId } : { ok: false, error: t('chat.error.generic') };
}
