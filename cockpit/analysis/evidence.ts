/**
 * Belegdaten zu einem Lauf für die Intensiv-Analyse des Testlotsen: alle fehlgeschlagenen Tests mit voller Meldung, Bildmessungen,
 * fehlerhaften Bildabrufen und dem Verlauf desselben Tests in früheren Läufen. Reine Funktionen (ohne Dateizugriff): Der Server
 * liest Berichte und Läufe und übergibt sie hier, damit alles ohne Cockpit testbar bleibt.
 */
import { stripAnsi, type ReportRow } from '../report.js';
import { analysisKey, type Analysis, type AnalysisItem, type ImageStats } from './rules.js';

/** So viele frühere Läufe derselben Umgebung gehen in den Verlauf ein. */
export const HISTORY_RUNS = 10;
/** Höchstens so viele Tests in der Antwort; der Rest steht als Zahl da. */
export const MAX_EVIDENCE_TESTS = 40;
/** Volle Fehlermeldung, gekürzt. */
export const MAX_DETAIL = 4000;
const MAX_FAILED_REQUESTS = 30;

/** Ein früherer Lauf mit seinen Testzeilen (neueste zuerst, derselbe Umgebungstyp, schon beendet). */
export interface PreviousRun {
  runId: string;
  startedAt: string;
  rows: ReportRow[];
}

/**
 * Wie sich ein Test über die früheren Läufe verhielt:
 * - `noHistory`: in keinem früheren Lauf ausgeführt (neu oder nie gelaufen)
 * - `new`: bisher in allen früheren Läufen grün, jetzt rot
 * - `always`: in jedem früheren Lauf, in dem er lief, rot
 * - `recurring`: in einem Teil der früheren Läufe rot
 * - `flaky`: früher nur instabil (erst im Retry grün), nie rot
 */
export type HistoryVerdict = 'noHistory' | 'new' | 'always' | 'recurring' | 'flaky';

export interface TestHistory {
  verdict: HistoryVerdict;
  /** Frühere Läufe, in denen der Test ausgeführt wurde (übersprungen oder abgebrochen zählt nicht). */
  ran: number;
  failed: number;
  flaky: number;
  lastPassed?: { runId: string; startedAt: string };
}

const isFailed = (r: ReportRow) => r.status === 'failed' || r.status === 'timedOut';

/** Verlauf eines Tests (Schlüssel wie `analysisKey`) über die früheren Läufe (neueste zuerst). */
export function testHistory(key: string, previous: PreviousRun[]): TestHistory {
  let ran = 0;
  let failed = 0;
  let flaky = 0;
  let lastPassed: TestHistory['lastPassed'];
  for (const run of previous) {
    const row = run.rows.find((r) => analysisKey(r) === key);
    if (!row || row.status === 'skipped' || row.status === 'interrupted') continue;
    ran++;
    if (isFailed(row)) failed++;
    else if (row.flaky) flaky++;
    else if (!lastPassed) lastPassed = { runId: run.runId, startedAt: run.startedAt };
  }
  const verdict: HistoryVerdict = ran === 0 ? 'noHistory'
    : failed === ran ? 'always'
      : failed > 0 ? 'recurring'
        : flaky > 0 ? 'flaky'
          : 'new';
  return { verdict, ran, failed, flaky, ...(lastPassed ? { lastPassed } : {}) };
}

const clip = (s: string | undefined, n: number): string | undefined => (s !== undefined && s.length > n ? `${s.slice(0, n)} …` : s);

const imageOf = (img: ImageStats | undefined) => (img ? {
  ...(img.expected ? { baselineSize: img.expected } : {}),
  ...(img.actual ? { captureSize: img.actual } : {}),
  sizeMismatch: img.sizeMismatch,
  ...(img.diffRatio !== undefined ? { diffRatio: Number(img.diffRatio.toFixed(4)) } : {}),
  ...(img.bands ? { shareByBand: img.bands } : {}),
  ...(img.bbox ? { differenceBox: img.bbox } : {}),
} : undefined);

export interface EvidenceInput {
  runId: string;
  startedAt?: string;
  environment?: string;
  rows: ReportRow[];
  analysis: Analysis;
  previous: PreviousRun[];
}

function testEvidence(classId: string, item: AnalysisItem, rowByKey: Map<string, ReportRow>, previous: PreviousRun[]) {
  const row = rowByKey.get(item.key);
  const detail = row?.errorDetail ? stripAnsi(row.errorDetail).trim() : item.errorDetail;
  return {
    title: item.title,
    file: item.file,
    project: item.project,
    suite: item.suite,
    cause: classId,
    visual: item.visual,
    ...(item.snapshot ? { snapshot: item.snapshot } : {}),
    evidence: item.evidence,
    ...(imageOf(item.image) ? { image: imageOf(item.image) } : {}),
    ...(item.errorSummary ? { errorSummary: clip(item.errorSummary, 400) } : {}),
    ...(detail ? { errorDetail: clip(detail, MAX_DETAIL) } : {}),
    ...(item.failedRequests?.length ? { failedImageRequests: item.failedRequests.slice(0, MAX_FAILED_REQUESTS) } : {}),
    ...(item.knownIssues?.length ? { knownIssues: item.knownIssues } : {}),
    ...(row && row.retryCount > 0 ? { retries: row.retryCount } : {}),
    history: testHistory(item.key, previous),
  };
}

/** Alle fehlgeschlagenen Tests eines Laufs mit Belegen (siehe Werkzeug `get_run_evidence`). */
export function buildEvidence(input: EvidenceInput) {
  const rowByKey = new Map(input.rows.map((r) => [analysisKey(r), r]));
  const all = input.analysis.groups.flatMap((g) => g.items.map((item) => ({ classId: g.classId, item })));
  const shown = all.slice(0, MAX_EVIDENCE_TESTS);
  return {
    runId: input.runId,
    ...(input.startedAt ? { startedAt: input.startedAt } : {}),
    ...(input.environment ? { environment: input.environment } : {}),
    failedTotal: all.length,
    shown: shown.length,
    moreTests: all.length - shown.length,
    /** Zahl früherer Läufe derselben Umgebung, auf die sich `history` stützt (höchstens `HISTORY_RUNS`). */
    historyRuns: input.previous.length,
    tests: shown.map(({ classId, item }) => testEvidence(classId, item, rowByKey, input.previous)),
  };
}
