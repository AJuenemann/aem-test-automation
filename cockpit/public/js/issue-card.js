// Karte für einen Vorschlag zur Problem-Sammlung (Testlotse und Fehleranalyse). Geschrieben wird erst durch den Klick des Menschen.
import { api, apiError, esc, icon } from './core.js';
import { t } from './i18n.js';

/** Zustände einer Karte: open | saving | failed | saved | dropped. */
export function issueCardHtml(c) {
  const p = c.preview;
  const d = c.draft || {};
  const title = p.mode === 'update' ? t('chat.issue.titleUpdate', { id: p.id }) : t('chat.issue.titleNew');
  const done = c.state === 'saved' || c.state === 'dropped';
  const actions = c.state === 'saved' ? `<p class="hint">${icon('check')}<span>${esc(t('chat.issue.saved', { id: c.savedId, file: c.savedFile }))}</span></p>`
    : c.state === 'dropped' ? `<p class="hint">${esc(t('chat.issue.dropped'))}</p>`
    : `<div class="tool-actions">
        <button type="button" class="btn btn-primary" data-issue-save="${esc(c.id)}"${c.state === 'saving' ? ' disabled' : ''}>${esc(t(c.state === 'saving' ? 'chat.issue.saving' : 'chat.issue.save'))}</button>
        <button type="button" class="btn" data-issue-drop="${esc(c.id)}"${c.state === 'saving' ? ' disabled' : ''}>${esc(t('chat.issue.drop'))}</button>
      </div>`;
  return `<div class="chat-proposal chat-issue card" data-issue="${esc(c.id)}">
    <p class="chat-proposal-title">${icon('info')}<strong>${esc(title)}</strong> <span class="muted">${esc(d.title || '')}</span></p>
    <p>${esc(t('chat.issue.meta', { status: d.status, cause: d.cause, env: d.env, category: d.category }))}</p>
    <p class="muted">${esc(t('chat.issue.file', { file: p.file }))}</p>
    ${done ? '' : `<details><summary>${esc(t('chat.issue.text'))}</summary><pre class="chat-preview">${esc(p.text)}</pre></details>`}
    ${!done && p.before ? `<details><summary>${esc(t('chat.issue.before'))}</summary><pre class="chat-preview">${esc(p.before)}</pre></details>` : ''}
    ${c.error ? `<p class="chat-error" role="alert">${icon('alert')}<span>${esc(t('chat.issue.failed', { error: c.error }))}</span></p>` : ''}
    ${done ? '' : `<p class="hint">${esc(t('chat.issue.hint'))}</p>`}
    ${actions}
  </div>`;
}

/** Schreibt den Entwurf der Karte (nur nach Klick). Ändert die Karte; `rerender` zeichnet nach jedem Schritt neu. */
export async function saveCard(c, rerender) {
  if (!c || c.state === 'saving' || c.state === 'saved') return;
  c.state = 'saving';
  c.error = '';
  rerender();
  const r = await api('/api/issues', { draft: c.draft });
  if (r.ok) {
    c.state = 'saved';
    c.savedId = r.data.id;
    c.savedFile = r.data.file;
  } else {
    c.state = 'failed';
    // Bei „ungültig“ nennt der Server den genauen Grund im Klartext.
    c.error = r.data?.code === 'issues.invalid' ? `${apiError(r.data)} ${r.data.error}` : apiError(r.data, t('chat.error.generic'));
  }
  rerender();
}

export function dropCard(c, rerender) {
  if (!c || c.state === 'saving' || c.state === 'saved') return;
  c.state = 'dropped';
  rerender();
}
