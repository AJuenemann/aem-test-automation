/**
 * Auswertungen über mehrere Läufe für den Testlotsen: Messverlauf eines Tests und Vergleich zweier Läufe.
 * Reine Funktionen ohne Dateizugriff (der Server liest die Läufe und übergibt sie), damit sie ohne Cockpit testbar sind.
 */
import { stripAnsi, type ReportRow } from '../report.js';
import type { PreviousRun } from './evidence.js';
import { analysisKey, parsePixelInfo } from './rules.js';

export type RowState = 'passed' | 'flaky' | 'failed' | 'skipped' | 'interrupted';

const stateOf = (r: ReportRow): RowState => (r.status === 'failed' || r.status === 'timedOut' ? 'failed'
  : r.status === 'skipped' ? 'skipped'
    : r.status === 'interrupted' ? 'interrupted'
      : r.flaky ? 'flaky' : 'passed');

/** Bildabweichung aus der Meldung (auch bei instabilen Tests: Meldung des fehlgeschlagenen Versuchs). */
const pixelsOf = (r: ReportRow) => {
  const msg = r.errorDetail ?? r.errorSummary;
  return msg ? parsePixelInfo(stripAnsi(msg)) : undefined;
};

const clip = (s: string | undefined, n: number) => (s && s.length > n ? `${s.slice(0, n)} …` : s);
const MAX_LIST = 40;

// --- Messverlauf -----------------------------------------------------------------------------------------

export interface MetricPoint {
  runId: string;
  startedAt: string;
  state: RowState;
  durationMs: number;
  retries: number;
  pixels?: number;
  ratio?: number;
  message?: string;
}

export interface MetricSeries {
  title: string;
  file: string;
  project: string;
  /** Läufe, in denen der Test lief (neueste zuerst). */
  points: MetricPoint[];
  summary: {
    runs: number;
    failed: number;
    flaky: number;
    /** Verschiedene Pixelzahlen der Abweichungen (höchstens 10). */
    distinctPixels: number[];
    /** Alle Abweichungen haben dieselbe Pixelzahl: Hinweis auf eine feste Ursache (Inhalt, Layout), nicht auf Zeit oder Zufall. */
    samePixelsEveryTime: boolean;
    firstSeen?: string;
    lastPassed?: string;
  };
}

/**
 * Verlauf der Messgrößen (Pixelzahl, Dauer, Zustand) der Tests, deren Titel das Fragment enthält (oder deren Schlüssel es ist),
 * über die übergebenen Läufe (neueste zuerst). Höchstens 5 Tests.
 */
export function metricHistory(fragment: string, runs: PreviousRun[]): { matched: number; series: MetricSeries[] } {
  const needle = fragment.trim().toLowerCase();
  const byKey = new Map<string, { row: ReportRow; points: MetricPoint[] }>();
  for (const run of runs) {
    for (const row of run.rows) {
      const key = analysisKey(row);
      if (!(row.title.toLowerCase().includes(needle) || (row.titleEn ?? '').toLowerCase().includes(needle) || key === fragment)) continue;
      const state = stateOf(row);
      if (state === 'skipped' || state === 'interrupted') continue;
      const px = pixelsOf(row);
      const entry = byKey.get(key) ?? { row, points: [] };
      entry.points.push({
        runId: run.runId, startedAt: run.startedAt, state, durationMs: row.durationMs, retries: row.retryCount,
        ...(px ? { pixels: px.pixels, ratio: px.ratio } : {}),
        ...(state !== 'passed' && row.errorSummary ? { message: clip(stripAnsi(row.errorSummary), 200) } : {}),
      });
      byKey.set(key, entry);
    }
  }
  const series = [...byKey.values()].slice(0, 5).map(({ row, points }): MetricSeries => {
    const withPx = points.filter((p) => p.pixels !== undefined).map((p) => p.pixels as number);
    const distinct = [...new Set(withPx)];
    const bad = points.filter((p) => p.state === 'failed' || p.state === 'flaky');
    return {
      title: row.title, file: row.file, project: row.project, points,
      summary: {
        runs: points.length,
        failed: points.filter((p) => p.state === 'failed').length,
        flaky: points.filter((p) => p.state === 'flaky').length,
        distinctPixels: distinct.slice(0, 10),
        samePixelsEveryTime: withPx.length >= 2 && distinct.length === 1,
        ...(bad.length ? { firstSeen: bad[bad.length - 1].startedAt } : {}),
        ...(points.find((p) => p.state === 'passed') ? { lastPassed: points.find((p) => p.state === 'passed')!.startedAt } : {}),
      },
    };
  });
  return { matched: byKey.size, series };
}

// --- Laufvergleich ---------------------------------------------------------------------------------------

interface TestRef {
  title: string;
  file: string;
  project: string;
  pixelsFrom?: number;
  pixelsTo?: number;
  messageFrom?: string;
  messageTo?: string;
  /** Beide Meldungen sind (ohne Zahlen) gleich: dieselbe Ursache. */
  sameCause?: boolean;
}

const sig = (r: ReportRow) => stripAnsi(r.errorSummary ?? '').replace(/\d+(?:\.\d+)?/g, '#').slice(0, 160);

/**
 * Vergleicht zwei Läufe test für test: neu rot, wieder grün, weiter rot (mit gleicher oder anderer Ursache), neu oder nicht mehr instabil,
 * nur in einem der beiden Läufe ausgeführt. `from` ist der Ausgangslauf, `to` der Lauf, den man mit ihm vergleicht.
 */
export function compareRuns(from: PreviousRun, to: PreviousRun) {
  const a = new Map(from.rows.map((r) => [analysisKey(r), r]));
  const b = new Map(to.rows.map((r) => [analysisKey(r), r]));
  const lists = { newlyFailed: [] as TestRef[], fixed: [] as TestRef[], stillFailed: [] as TestRef[], becameFlaky: [] as TestRef[], noLongerFlaky: [] as TestRef[] };
  const onlyFrom: string[] = [];
  const onlyTo: string[] = [];
  let unchanged = 0;
  const ref = (ra: ReportRow | undefined, rb: ReportRow | undefined): TestRef => {
    const base = (rb ?? ra) as ReportRow;
    const pa = ra ? pixelsOf(ra) : undefined;
    const pb = rb ? pixelsOf(rb) : undefined;
    return {
      title: base.title, file: base.file, project: base.project,
      ...(pa ? { pixelsFrom: pa.pixels } : {}), ...(pb ? { pixelsTo: pb.pixels } : {}),
      ...(ra?.errorSummary ? { messageFrom: clip(stripAnsi(ra.errorSummary), 200) } : {}),
      ...(rb?.errorSummary ? { messageTo: clip(stripAnsi(rb.errorSummary), 200) } : {}),
      ...(ra && rb && ra.errorSummary && rb.errorSummary ? { sameCause: sig(ra) === sig(rb) } : {}),
    };
  };
  for (const [key, rb] of b) {
    const ra = a.get(key);
    if (!ra) { onlyTo.push(rb.title); continue; }
    const sa = stateOf(ra);
    const sb = stateOf(rb);
    if (sa === 'skipped' || sb === 'skipped' || sa === 'interrupted' || sb === 'interrupted') continue;
    if (sa !== 'failed' && sb === 'failed') lists.newlyFailed.push(ref(ra, rb));
    else if (sa === 'failed' && sb !== 'failed') lists.fixed.push(ref(ra, rb));
    else if (sa === 'failed' && sb === 'failed') lists.stillFailed.push(ref(ra, rb));
    else if (sa === 'passed' && sb === 'flaky') lists.becameFlaky.push(ref(ra, rb));
    else if (sa === 'flaky' && sb === 'passed') lists.noLongerFlaky.push(ref(ra, rb));
    else unchanged++;
  }
  for (const [key, ra] of a) if (!b.has(key)) onlyFrom.push(ra.title);
  const cap = <T>(l: T[]) => ({ count: l.length, items: l.slice(0, MAX_LIST), ...(l.length > MAX_LIST ? { more: l.length - MAX_LIST } : {}) });
  return {
    from: { runId: from.runId, startedAt: from.startedAt },
    to: { runId: to.runId, startedAt: to.startedAt },
    unchanged,
    newlyFailed: cap(lists.newlyFailed),
    fixed: cap(lists.fixed),
    stillFailed: cap(lists.stillFailed),
    becameFlaky: cap(lists.becameFlaky),
    noLongerFlaky: cap(lists.noLongerFlaky),
    onlyInFrom: cap(onlyFrom),
    onlyInTo: cap(onlyTo),
  };
}
