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
  /** Adresse des Cockpits (z. B. `http://cockpit.localhost:4321/`): Testnamen werden dorthin verlinkt. Leer = keine Links. */
  baseUrl?: string;
}

/** Ein fehlgeschlagener Test mit Linkzielen im Cockpit (wie `affectedTests` in public/js/logic.js). */
interface ReportTest { title: string; titleEn?: string; href: string; compare?: string }

function reportTests(runId: string, analysis: Analysis, baseUrl: string): ReportTest[] {
  const base = baseUrl.replace(/\/?$/, '/');
  const seen = new Set<string>();
  const out: ReportTest[] = [];
  for (const it of analysis.groups.flatMap((g) => g.items)) {
    if (seen.has(it.title)) continue;
    seen.add(it.title);
    out.push({
      title: it.title, ...(it.titleEn ? { titleEn: it.titleEn } : {}),
      href: `${base}#/ergebnisse/analyse/${runId}?test=${encodeURIComponent(it.key)}`,
      ...(it.visual && it.attachments.expected && it.attachments.actual ? { compare: `${base}#/ergebnisse/vergleich/${runId}?item=${encodeURIComponent(it.key)}` } : {}),
    });
  }
  return out;
}

/** Markdown-Linktext: Klammern maskieren, damit der Name den Link nicht beendet. */
const mdLabel = (s: string) => s.replace(/([[\]\\])/g, '\\$1');

/**
 * Verlinkt die Namen fehlgeschlagener Tests im Markdown der KI (wörtlich und mit „…“/“…” statt "…"). Längere Namen zuerst,
 * jede Stelle einmal; Bildtests zum Bildvergleich, die übrigen zur Stelle in der Fehleranalyse.
 */
export function linkTestNamesMd(text: string, tests: ReportTest[]): string {
  const variants = tests.flatMap((x) => [x.title, x.titleEn].filter((v): v is string => !!v).flatMap((s) => {
    const q = (o: string, c: string) => s.replace(/"([^"]*)"/g, `${o}$1${c}`);
    return [...new Set([s, q('„', '“'), q('“', '”'), q('»', '«')])].map((v) => ({ v, x }));
  })).filter((e) => e.v.length >= 4).sort((a, b) => b.v.length - a.v.length);
  const marks: string[] = [];
  let out = text;
  for (const { v, x } of variants) {
    if (!out.includes(v)) continue;
    const mark = `\u0001${marks.push(`[${mdLabel(v)}](${x.compare ?? x.href})`) - 1}\u0001`;
    // Nur ganze Wörter und nicht in `Code`-Abschnitten (ungerade Teile beim Teilen an Backticks).
    const word = new RegExp(`(?<![\\p{L}\\p{N}])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu');
    out = out.split('`').map((part, i) => (i % 2 === 1 ? part : part.replace(word, mark))).join('`');
  }
  // Platzhalter mit Steuerzeichen: kommen in KI-Text nicht vor und können keinen Testnamen treffen.
  // eslint-disable-next-line no-control-regex
  return out.replace(/\u0001(\d+)\u0001/g, (_, n: string) => marks[Number(n)]);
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
  /** Bekannte Probleme einer Gruppe, je Eintrag einmal mit Zahl der betroffenen Tests (Hypothesen aus der Problem-Sammlung). */
  const knownLines = (items: AnalysisItem[]): string[] => {
    const byId = new Map<string, { ref: NonNullable<AnalysisItem['knownIssues']>[number]; n: number }>();
    for (const it of items) for (const ref of it.knownIssues ?? []) byId.set(ref.id, { ref, n: (byId.get(ref.id)?.n ?? 0) + 1 });
    if (!byId.size) return [];
    const out: string[] = [];
    for (const { ref, n } of byId.values()) {
      out.push(`**${t('known.title')} ${ref.id}:** ${cell(ref.title)} (${plural('count.tests', n)}${ref.cause === 'vermutet' ? `, ${t('known.assumed')}` : ''})`, '');
      out.push(`**${t('known.what')}** ${cell(ref.what)}`, '', `**${t('known.why')}** ${cell(ref.why)}`, '', `**${t('known.steps')}**`, '');
      out.push(...ref.steps.map((s) => `- ${cell(s)}`), '');
    }
    out.push(`_${t('known.hint')}_`, '');
    return out;
  };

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
    const meta = [
      latest.mode === 'intensive' ? t('history.deep') : '', when(latest.createdAt), latest.service, latest.model,
      latest.images ? plural('analysis.ai.images', latest.images) : '',
    ].filter(Boolean).join(' · ');
    const tests = i.baseUrl ? reportTests(i.runId, i.analysis, i.baseUrl) : [];
    lines.push(`_${meta}_`, '', demote(tests.length ? linkTestNamesMd(latest.text, tests) : latest.text), '');
    // Betroffene Tests unabhängig davon, wie die KI sie nennt.
    if (tests.length) {
      lines.push(`**${t('tests.affected', { n: tests.length })}**`, '');
      for (const x of tests) {
        const name = (lang === 'en' && x.titleEn) || x.title;
        lines.push(`- [${mdLabel(name)}](${x.href})${x.compare ? ` · [${t('chat.run.compare')}](${x.compare})` : ''}`);
      }
      lines.push('', `_${t('export.tests.hint')}_`, '');
    }
    lines.push(`_${t('analysis.ai.disclaimer')}_`, '');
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
      lines.push(...knownLines(g.items));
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
