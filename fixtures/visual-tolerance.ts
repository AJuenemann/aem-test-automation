/**
 * Toleranz der Bildvergleiche (eine Quelle für `playwright.config.ts`, den Vergleich mit dynamischem Teil und die
 * Fehleranalyse des Cockpits, dort als `noise` in `cockpit/analysis/rules.json`; ein Unit-Test hält beides gleich).
 *
 * `VISUAL_MAX_DIFF_RATIO` überschreibt den Anteil abweichender Pixel (z. B. `0` für eine Messung des Rauschens).
 */
const fromEnv = Number(process.env.VISUAL_MAX_DIFF_RATIO);
export const DEFAULT_MAX_DIFF_RATIO = 0.02;
export const VISUAL_TOLERANCE = {
  maxDiffPixelRatio: process.env.VISUAL_MAX_DIFF_RATIO !== undefined && Number.isFinite(fromEnv) && fromEnv >= 0 ? fromEnv : DEFAULT_MAX_DIFF_RATIO,
  threshold: 0.2,
};
