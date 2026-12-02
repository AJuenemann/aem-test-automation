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
  type Analysis, type AnalysisAttachments, type ImageStats, type RulesConfig,
} from './rules.js';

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
    groups: analysis.groups.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, attachments: mapUrls(i.attachments) })) })),
  };
}
