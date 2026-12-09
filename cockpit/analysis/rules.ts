/**
 * Regelbasierte Fehleranalyse (ohne KI). Reines Modul: kein I/O, unit-testbar.
 *
 * Eingabe sind die Zeilen aus `buildReportView` (report.ts), optional Bildkennzahlen je Test
 * (image.ts). Ausgabe: je fehlgeschlagenem Test eine Ursachenklasse mit Belegen, dazu Gruppen.
 * Die Regeln stehen in `rules.json` (Reihenfolge = Priorität, erste passende gewinnt).
 * Texte (Namen und Empfehlungen der Klassen) stehen im Cockpit-Wörterbuch (`analysis.class.<id>`).
 */
import { stripAnsi, type ReportRow } from '../report.js';

export type ClassId =
  | 'baselineMissing'
  | 'environment'
  | 'sizeChange'
  | 'noise'
  | 'headerFooter'
  | 'layout'
  | 'functional';

export type Band = 'top' | 'middle' | 'bottom';

/** Kennzahlen aus den Bildern eines visuellen Fehlers (siehe image.ts). */
export interface ImageStats {
  expected?: { width: number; height: number };
  actual?: { width: number; height: number };
  /** Bildgrößen weichen ab: Pixelvergleich nicht aussagekräftig. */
  sizeMismatch: boolean;
  /** Anteil abweichender Pixel an der Fläche (0..1), aus dem Diff-Bild. */
  diffRatio?: number;
  /** Anteil der Abweichung je Streifen (Summe 1, nur bei Abweichung). */
  bands?: Record<Band, number>;
  /** Umschließendes Rechteck der Abweichung in Pixeln. */
  bbox?: { x: number; y: number; width: number; height: number };
}

export interface Rule {
  class: ClassId;
  /** Regex (Groß-/Kleinschreibung egal) gegen die volle Fehlermeldung. */
  errorPattern?: string;
  /** Nur Fehler eines Screenshot-Vergleichs. */
  visual?: boolean;
  /** Nur wenn der Pixelanteil höchstens so groß ist. */
  maxRatio?: number;
  /** Nur wenn höchstens so viele Pixel abweichen. */
  maxPixels?: number;
  /** Nur wenn (fast) die ganze Abweichung in diesen Streifen liegt (braucht Bildkennzahlen). */
  bandsOnly?: Band[];
}

export interface RulesConfig {
  /** Anteil der Bildhöhe, den der obere und der untere Streifen einnehmen. */
  stripFraction: number;
  /** Mindestanteil der Abweichung, der in den genannten Streifen liegen muss. */
  stripShare: number;
  rules: Rule[];
}

export interface Evidence {
  pixels?: number;
  ratio?: number;
  /** Toleranz in Pixeln, gegen die verglichen wurde (maxPixels der Regel `noise`). */
  tolerancePixels?: number;
}

export interface AnalysisAttachments {
  expected?: string;
  actual?: string;
  diff?: string;
  trace?: string;
}

export interface AnalysisItem {
  /** Stabiler Schlüssel (Datei, Titel, Projekt, Durchlauf). */
  key: string;
  title: string;
  titleEn?: string;
  file: string;
  project: string;
  suite: string;
  classId: ClassId;
  /** Id der Regel, die gegriffen hat (Nachvollziehbarkeit). */
  ruleIndex: number;
  visual: boolean;
  /** Name des Snapshots, z. B. `teaser.png`. */
  snapshot?: string;
  evidence: Evidence;
  image?: ImageStats;
  errorSummary?: string;
  /** Volle Meldung eines nicht visuellen Fehlers (gekürzt): nennt bei Funktionstests die Einzelbefunde. */
  errorDetail?: string;
  /** Normalisierte Meldung: gleiche Signatur = gleiche Ursache. */
  signature: string;
  /** Anhänge als Pfade (absolut) oder URLs, je nach Aufrufer. */
  attachments: AnalysisAttachments;
  /** Fehlerhafte Bildabrufe während des Tests (Pfad ohne Host, Status 0 = Verbindung gescheitert). */
  failedRequests?: { path: string; status: number }[];
  /** Bekannte Probleme aus `docs/probleme/` (Hypothesen, siehe known-issues.ts). Fehlt, wenn keines passt. */
  knownIssues?: KnownIssueRef[];
}

/** Treffer aus der Problem-Sammlung zu einem Test. */
export interface KnownIssueRef {
  id: string;
  title: string;
  /** `bestätigt` oder `vermutet` (Ursache des Eintrags). */
  cause: string;
  category: string;
  /** Gilt für `dev`, `test` oder `alle`. */
  env: string;
  /** Datum des letzten Auftretens (TT.MM.JJJJ). */
  lastSeen: string;
  /** Kurz und in einfacher Sprache: „Was ist das?“, „Warum?“ und die Schritte aus „Umgang“. */
  what: string;
  why: string;
  steps: string[];
  /** Abschnitt „Umgang“ des Eintrags als Text (gekürzt), für Prompts. */
  action: string;
}

export interface AnalysisGroup {
  classId: ClassId;
  items: AnalysisItem[];
  /** Häufigste Signatur, wenn mindestens zwei Tests der Gruppe sie teilen. */
  sharedSignature?: { signature: string; count: number };
}

export interface Analysis {
  failed: number;
  groups: AnalysisGroup[];
}

/** Reihenfolge der Gruppen in der Anzeige (Ursache zuerst, die am ehesten ein echtes Problem ist). */
export const CLASS_ORDER: ClassId[] = [
  'layout', 'sizeChange', 'headerFooter', 'functional', 'baselineMissing', 'environment', 'noise',
];

const CLASS_IDS = new Set<string>(CLASS_ORDER);
const BANDS = new Set<string>(['top', 'middle', 'bottom']);

/** Prüft eine gelesene rules.json und wirft bei Fehlern eine verständliche Meldung. */
export function parseRules(raw: unknown): RulesConfig {
  const cfg = raw as Partial<RulesConfig> | null;
  if (!cfg || typeof cfg !== 'object' || !Array.isArray(cfg.rules) || cfg.rules.length === 0) {
    throw new Error('rules.json: "rules" fehlt oder ist leer.');
  }
  const unit = (v: unknown, name: string): number => {
    if (typeof v !== 'number' || v < 0 || v > 1) throw new Error(`rules.json: "${name}" muss eine Zahl von 0 bis 1 sein.`);
    return v;
  };
  const rules = cfg.rules.map((r, i) => {
    if (!r || !CLASS_IDS.has(r.class)) throw new Error(`rules.json: Regel ${i + 1} hat eine unbekannte Klasse "${String(r?.class)}".`);
    if (r.errorPattern !== undefined) {
      try {
        new RegExp(r.errorPattern, 'i');
      } catch (err) {
        throw new Error(`rules.json: Regel ${i + 1} hat ein ungültiges errorPattern: ${(err as Error).message}`);
      }
    }
    if (r.maxRatio !== undefined) unit(r.maxRatio, `rules[${i}].maxRatio`);
    if (r.maxPixels !== undefined && !(Number.isInteger(r.maxPixels) && r.maxPixels >= 0)) throw new Error(`rules.json: "rules[${i}].maxPixels" muss eine ganze Zahl ab 0 sein.`);
    if (r.bandsOnly !== undefined && (!Array.isArray(r.bandsOnly) || r.bandsOnly.some((b) => !BANDS.has(b)))) {
      throw new Error(`rules.json: Regel ${i + 1} hat ungültige bandsOnly-Werte.`);
    }
    return r;
  });
  return { stripFraction: unit(cfg.stripFraction, 'stripFraction'), stripShare: unit(cfg.stripShare, 'stripShare'), rules };
}

const PIXELS = /(\d+) pixels? \(ratio ([\d.]+) of all image pixels\) (?:is|are) different/i;
const SNAPSHOT = /Snapshot:\s*(\S+\.png)/i;

/** Pixelzahl und Anteil aus der Playwright-Meldung (undefined, wenn keine genannt sind). */
export function parsePixelInfo(message: string): { pixels: number; ratio: number } | undefined {
  const m = PIXELS.exec(stripAnsi(message));
  return m ? { pixels: Number(m[1]), ratio: Number(m[2]) } : undefined;
}

/** Meldung ohne Zahlen, Pfade und Farbcodes: gleiche Ursache ergibt gleiche Signatur. */
export function signatureOf(message: string): string {
  const first = stripAnsi(message).split('\n').map((l) => l.trim()).find((l) => l !== '') ?? '';
  return first
    // Pfade mit Leerzeichen (iCloud-Ordner) enden an der Dateiendung, andere am nächsten Leerzeichen.
    .replace(/(?:\/[^/\n"']+)+\.[a-z]{1,5}\b/gi, '<pfad>')
    .replace(/(?:\/[^\s"')]+)+/g, '<pfad>')
    .replace(/\d+(?:\.\d+)?/g, '#')
    .slice(0, 200);
}

const snapshotOf = (row: ReportRow, message: string): string | undefined => {
  const fromName = row.attachments.find((a) => /-(?:expected|actual|diff)\.png$/i.test(a.name))?.name;
  return fromName?.replace(/-(?:expected|actual|diff)\.png$/i, '.png') ?? SNAPSHOT.exec(message)?.[1];
};

/** Anhänge eines Tests nach Rolle (Pfade unverändert). */
export function pickAttachments(row: ReportRow): AnalysisAttachments {
  const out: AnalysisAttachments = {};
  for (const a of row.attachments) {
    if (!a.path) continue;
    if (/-expected\.png$/i.test(a.name)) out.expected = a.path;
    else if (/-actual\.png$/i.test(a.name)) out.actual = a.path;
    else if (/-diff\.png$/i.test(a.name)) out.diff = a.path;
    else if (/trace/i.test(a.name)) out.trace = a.path;
  }
  return out;
}

/** Zeichen der vollen Meldung, die ein Test mitführt. */
const MAX_DETAIL = 2000;

const isFailed = (row: ReportRow) => row.status === 'failed' || row.status === 'timedOut';

const itemKey = (row: ReportRow) =>
  [row.file, row.title, row.project, row.repeatIndex ?? ''].join('|');

/** Liegt (fast) die ganze Abweichung in den genannten Streifen? */
function inBands(stats: ImageStats | undefined, only: Band[], cfg: RulesConfig): boolean {
  if (!stats?.bands || stats.sizeMismatch) return false;
  const share = only.reduce((sum, b) => sum + stats.bands![b], 0);
  return share >= cfg.stripShare;
}

function matches(rule: Rule, ctx: { message: string; visual: boolean; ratio?: number; pixels?: number; image?: ImageStats }, cfg: RulesConfig): boolean {
  if (rule.errorPattern !== undefined && !new RegExp(rule.errorPattern, 'i').test(ctx.message)) return false;
  if (rule.visual !== undefined && rule.visual !== ctx.visual) return false;
  if (rule.maxRatio !== undefined && (ctx.ratio === undefined || ctx.ratio > rule.maxRatio)) return false;
  if (rule.maxPixels !== undefined && (ctx.pixels === undefined || ctx.pixels > rule.maxPixels)) return false;
  if (rule.bandsOnly !== undefined && !inBands(ctx.image, rule.bandsOnly, cfg)) return false;
  return true;
}

/**
 * Ordnet jedem fehlgeschlagenen Test eine Ursachenklasse zu und gruppiert.
 * `imageStats` ist nach `key` (siehe `analysisKey`) indiziert; fehlt ein Eintrag, greifen nur
 * Regeln ohne Bildkennzahlen.
 */
export function analyzeRows(rows: ReportRow[], cfg: RulesConfig, imageStats: Map<string, ImageStats> = new Map()): Analysis {
  const failedRows = rows.filter(isFailed);
  const noiseRule = cfg.rules.find((r) => r.class === 'noise');
  const items: AnalysisItem[] = failedRows.map((row) => {
    const message = stripAnsi(row.errorDetail ?? row.errorSummary ?? '');
    const attachments = pickAttachments(row);
    const visual = /toHaveScreenshot|pixels? \(ratio/i.test(message) || attachments.diff !== undefined;
    const px = parsePixelInfo(message);
    const key = itemKey(row);
    const image = imageStats.get(key);
    // Der Fehlertext nennt den Pixelanteil immer; das Diff-Bild dient als Rückfall.
    const ratio = px?.ratio ?? image?.diffRatio;
    const idx = cfg.rules.findIndex((r) => matches(r, { message, visual, ratio, pixels: px?.pixels, image }, cfg));
    const rule = cfg.rules[idx];
    return {
      key,
      title: row.title,
      ...(row.titleEn ? { titleEn: row.titleEn } : {}),
      file: row.file,
      project: row.project,
      suite: row.suite,
      classId: rule?.class ?? 'functional',
      ruleIndex: idx,
      visual,
      ...(snapshotOf(row, message) ? { snapshot: snapshotOf(row, message) } : {}),
      evidence: {
        ...(px ? { pixels: px.pixels } : {}),
        ...(ratio !== undefined ? { ratio } : {}),
        ...(noiseRule?.maxPixels !== undefined ? { tolerancePixels: noiseRule.maxPixels } : {}),
      },
      ...(image ? { image } : {}),
      ...(row.errorSummary ? { errorSummary: row.errorSummary } : {}),
      ...(!visual && message ? { errorDetail: message.slice(0, MAX_DETAIL) } : {}),
      // Alle Screenshot-Fehler beginnen gleich: gleiche Datei gilt hier als gleiche Quelle.
      signature: visual ? `visual: ${row.file}` : signatureOf(message),
      attachments,
    };
  });

  const groups: AnalysisGroup[] = CLASS_ORDER
    .map((classId): AnalysisGroup => ({ classId, items: items.filter((i) => i.classId === classId) }))
    .filter((g) => g.items.length > 0);
  for (const g of groups) {
    const counts = new Map<string, number>();
    for (const i of g.items) counts.set(i.signature, (counts.get(i.signature) ?? 0) + 1);
    const [signature, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    if (count >= 2 && signature) g.sharedSignature = { signature, count };
  }
  return { failed: items.length, groups };
}

/** Schlüssel, unter dem Bildkennzahlen zu einer Zeile abgelegt werden. */
export const analysisKey = itemKey;

/** Ergänzung für Zeilen der Ergebnisansicht: Schlüssel des Tests in der Fehleranalyse, nur bei Fehlschlägen (Link `?test=`). */
export const analysisKeyField = (row: ReportRow): { analysisKey?: string } => (isFailed(row) ? { analysisKey: itemKey(row) } : {});
