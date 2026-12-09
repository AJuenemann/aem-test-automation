// Gemeinsame Darstellung einer KI-Auswertung (Fehleranalyse und Testlotse): Antworttext mit verlinkten Testnamen und
// die Liste „Betroffene Tests“. Die Rahmen (Eintrag in der Analyse, Sprechblase im Chat) bauen die Module selbst.
import { t, getLang } from './i18n.js';
import { affectedTestsHtml, highlightKnown, linkTestNames, renderMarkdown } from './logic.js';

/** Texte der Liste „Betroffene Tests“. `moreHref`: Ziel von „… und n weitere“ (leer: nur Text). */
const labels = (moreHref) => ({
  title: t('tests.affected', { n: '{n}' }), compare: t('chat.run.compare'), more: t('tests.more', { n: '{n}' }), moreHref,
  className: (id) => t(`analysis.class.${id}.name`),
});

/** Liste „Betroffene Tests“ (leer, wenn es keine gibt). */
export const affectedHtml = (tests, { moreHref = '', max = 10 } = {}) =>
  affectedTestsHtml(tests, labels(moreHref), { max, lang: getLang() });

/** Antworttext der KI als Markdown; die Namen der fehlgeschlagenen Tests werden zu Links (Analyse bzw. Bildvergleich). */
export const answerHtml = (text, tests, cls = 'ai-answer md') => `<div class="${cls}">${highlightKnown(linkTestNames(renderMarkdown(text || ''), tests))}</div>`;
