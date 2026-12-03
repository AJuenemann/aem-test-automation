/**
 * Markdown-Bericht zu einem Lauf: zuerst die neueste gespeicherte KI-Auswertung, danach die regelbasierte Auswertung als Detail.
 * Die Texte kommen aus den Wörterbüchern des Cockpits (eine Quelle für Oberfläche und Bericht).
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import type { Analysis, AnalysisItem, Band } from './rules.js';
import type { SavedAi } from './store.js';

export type Dict = Record<string, string>;
export type Lang = 'de' | 'en';

const I18N_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'js', 'i18n');

/** Wörterbuch der Oberfläche (de.js/en.js sind reines JavaScript ohne Typen). */
export async function loadDict(lang: Lang): Promise<Dict> {
  const mod = (await import(pathToFileURL(path.join(I18N_DIR, `${lang}.js`)).href)) as { default: Dict };
  return mod.default;
}

const fill = (text: string, params: Record<string, string | number> = {}) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));

export interface ExportInput {
  runId: string;
  environment: string;
  startedAt: string;
  summary?: { total?: number; passed?: number; failed?: number };
  analysis: Analysis;
  saved: SavedAi[];
  lang: Lang;
  dict: Dict;
  now?: Date;
  /** Schwärzt lokale Pfade usw. im fertigen Text. */
  redact?: (text: string) => string;
}

const cell = (s: string) => s.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();

export function buildMarkdown(i: ExportInput): string {
  const { dict: d, lang } = i;
  const t = (k: string, p?: Record<string, string | number>) => fill(d[k] ?? k, p);
  const locale = lang === 'en' ? 'en-US' : 'de-DE';
  const num = (n: number) => new Intl.NumberFormat(locale).format(n);
  const pct = (r: number) => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: r >= 0.1 ? 0 : 1 }).format(r);
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const plural = (key: string, n: number, p: Record<string, string | number> = {}) =>
    t(`${key}.${new Intl.PluralRules(locale).select(n) === 'one' ? 'one' : 'other'}`, { n, ...p });

  const facts = (it: AnalysisItem): string => {
    const parts: string[] = [];
    if (it.evidence.ratio !== undefined) {
      parts.push(it.evidence.pixels !== undefined ? `${pct(it.evidence.ratio)} (${t('analysis.pixels', { pixels: num(it.evidence.pixels) })})` : pct(it.evidence.ratio));
    }
    const bands = it.image?.bands;
    if (bands && !it.image?.sizeMismatch) {
      const [band, share] = (Object.entries(bands) as [Band, number][]).sort((a, b) => b[1] - a[1])[0];
      if (share > 0) parts.push(t('analysis.location', { band: t(`analysis.band.${band}`), share: pct(share) }));
    }
    if (it.image?.sizeMismatch) parts.push(t('analysis.size.mismatch', { expected: dim(it.image.expected), actual: dim(it.image.actual) }));
    if (!it.visual && it.errorSummary) parts.push(it.errorSummary);
    return cell(parts.join(' · ')) || '—';
  };
  const dim = (x?: { width: number; height: number }) => (x ? `${x.width} × ${x.height}` : '—');

  const lines: string[] = [];
  const sum = i.summary;
  lines.push(`# ${t('analysis.title')}`, '');
  lines.push(`- ${t('export.run')}: \`${i.runId}\``);
  lines.push(`- ${t('export.environment')}: ${i.environment || '—'}`);
  lines.push(`- ${t('export.started')}: ${when(i.startedAt)}`);
  if (sum?.total !== undefined) lines.push(`- ${t('export.result')}: ${t('export.resultValue', { failed: sum.failed ?? 0, total: sum.total })}`);
  lines.push(`- ${t('export.created')}: ${when((i.now ?? new Date()).toISOString())}`, '');

  // Zuerst die neueste KI-Auswertung (für Leser ohne Technikwissen), die regelbasierten Tabellen folgen als Detail.
  lines.push(`## ${t('export.ai')}`, '');
  const latest = i.saved[0];
  if (!latest) {
    lines.push(t('export.aiNone'), '');
  } else {
    const meta = [when(latest.createdAt), latest.service, latest.model, latest.images ? plural('analysis.ai.images', latest.images) : ''].filter(Boolean).join(' · ');
    lines.push(`_${meta}_`, '', demote(latest.text), '', `_${t('analysis.ai.disclaimer')}_`, '');
  }

  lines.push(`## ${t('export.rules')}`, '');
  if (!i.analysis.failed) {
    lines.push(t('analysis.none'), '');
  } else {
    lines.push(plural('analysis.summary', i.analysis.failed, { groups: plural('analysis.groups', i.analysis.groups.length) }) + '.', '');
    for (const g of i.analysis.groups) {
      lines.push(`### ${t(`analysis.class.${g.classId}.name`)} (${plural('count.tests', g.items.length)})`, '');
      lines.push(t(`analysis.class.${g.classId}.desc`), '');
      lines.push(`**${t('analysis.recommendation')}:** ${t(`analysis.class.${g.classId}.rec`)}`, '');
      if (g.sharedSignature) {
        const visual = g.sharedSignature.signature.startsWith('visual:');
        lines.push(t(visual ? 'analysis.shared.visual' : 'analysis.shared.message', { n: g.sharedSignature.count, source: g.sharedSignature.signature.replace(/^visual:\s*/, '') }), '');
      }
      lines.push(`| ${t('export.col.test')} | ${t('export.col.file')} | ${t('export.col.facts')} |`, '| --- | --- | --- |');
      for (const it of g.items) {
        lines.push(`| ${cell((lang === 'en' && it.titleEn) || it.title)} | \`${cell(it.snapshot ? `${it.file} · ${it.snapshot}` : it.file)}\` | ${facts(it)} |`);
      }
      lines.push('');
    }
  }

  const text = lines.join('\n');
  return i.redact ? i.redact(text) : text;
}

/** Überschriften der KI-Antwort unter die Berichtsüberschrift stellen, damit die Gliederung stimmt. */
const demote = (text: string) => text.replace(/^(#{1,5})(\s)/gm, '$1#$2');

/** Dateiname des Berichts: `fehleranalyse_<umgebung>_<JJJJMMTT-HHMM>_<Lauf-ID kurz>.md` (nur sichere Zeichen). */
export function exportFileName(environment: string, startedAt: string, runId: string, lang: Lang): string {
  const env = (environment.split(' ')[0] || 'lauf').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'lauf';
  const d = new Date(startedAt);
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = Number.isNaN(d.getTime()) ? 'unbekannt' : `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  return `${lang === 'en' ? 'failure-analysis' : 'fehleranalyse'}_${env}_${stamp}_${runId.slice(0, 8)}.md`;
}
