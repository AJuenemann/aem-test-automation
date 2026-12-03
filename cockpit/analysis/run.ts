/**
 * Analyse eines Laufs: Regeln laden, Bildkennzahlen der visuellen Fehler berechnen, Anhänge in URLs übersetzen.
 * Ergebnis des Endpunkts `GET /api/run/:id/analysis`. Die Regeln werden bei jedem Aufruf gelesen,
 * eine Änderung in `rules.json` wirkt also ohne Neustart.
 */
import { promises as fs } from 'node:fs';
import type { ReportView } from '../report.js';
import { imageStatsFor } from './image.js';
import {
  analysisKey, analyzeRows, parseRules, pickAttachments,
  type Analysis, type AnalysisAttachments, type AnalysisItem, type ImageStats, type RulesConfig,
} from './rules.js';
import { FAILED_REQUESTS_FILE } from '../../fixtures/failed-requests.js';

export async function loadRules(file: string): Promise<RulesConfig> {
  return parseRules(JSON.parse(await fs.readFile(file, 'utf-8')));
}

/** Übersetzt einen absoluten Pfad in eine abrufbare URL (undefined: nicht freigegeben). */
export type UrlMapper = (absPath: string) => string | undefined;

export async function analyzeRun(view: ReportView, cfg: RulesConfig, toUrl: UrlMapper): Promise<Analysis> {
  const stats = new Map<string, ImageStats>();
  for (const row of view.rows) {
    if (row.status !== 'failed' && row.status !== 'timedOut') continue;
    const att = pickAttachments(row);
    if (!att.expected && !att.actual && !att.diff) continue;
    const s = await imageStatsFor(att, cfg.stripFraction);
    if (s) stats.set(analysisKey(row), s);
  }
  // Fehlerhafte Bildabrufe, die der Test mitgeschrieben hat (fixtures/failed-requests.ts).
  const failedByKey = new Map<string, NonNullable<AnalysisItemFailed>>();
  for (const row of view.rows) {
    if (row.status !== 'failed' && row.status !== 'timedOut') continue;
    const file = row.attachments.find((a) => a.name === FAILED_REQUESTS_FILE)?.path;
    const list = file ? await readFailedRequests(file) : [];
    if (list.length) failedByKey.set(analysisKey(row), list);
  }
  const analysis = analyzeRows(view.rows, cfg, stats);
  const mapUrls = (att: AnalysisAttachments): AnalysisAttachments => {
    const out: AnalysisAttachments = {};
    for (const [role, abs] of Object.entries(att) as [keyof AnalysisAttachments, string][]) {
      const url = toUrl(abs);
      if (url) out[role] = url;
    }
    return out;
  };
  return {
    ...analysis,
    groups: analysis.groups.map((g) => ({
      ...g,
      items: g.items.map((i) => ({
        ...i,
        attachments: mapUrls(i.attachments),
        ...(failedByKey.has(i.key) ? { failedRequests: failedByKey.get(i.key) } : {}),
      })),
    })),
  };
}

type AnalysisItemFailed = NonNullable<AnalysisItem['failedRequests']>;

/** Liest `failed-requests.json`; eine fehlende oder defekte Datei ergibt eine leere Liste. Die Form wird geprüft. */
async function readFailedRequests(file: string): Promise<AnalysisItemFailed> {
  try {
    const raw = JSON.parse(await fs.readFile(file, 'utf-8')) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((e): e is { path: string; status: number } => typeof e?.path === 'string' && Number.isInteger(e?.status) && !e?.external)
      .slice(0, 30)
      .map((e) => ({ path: e.path.slice(0, 300), status: e.status }));
  } catch {
    return [];
  }
}
