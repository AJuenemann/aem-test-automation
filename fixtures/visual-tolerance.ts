/**
 * Toleranz der Bildvergleiche (eine Quelle für `playwright.config.ts`, den Vergleich mit dynamischem Teil und die
 * Fehleranalyse des Cockpits, dort als `noise` in `cockpit/analysis/rules.json`; ein Unit-Test hält beides gleich).
 *
 * Absolute Pixelzahl statt Anteil (03.12.2026): Eine Messung auf TEST im Vorher-Stand (Chromium und Firefox, Toleranz 0)
 * zeigte 42 von 46 bzw. 53 von 58 Vergleiche pixelgenau gleich, der Rest mit 54 bis 152 Pixeln (Zufallscode im Formular).
 * 300 Pixel lassen den doppelten Abstand dazu, fangen aber ein fehlendes Foto (über 20.000 Pixel) und ein 32-px-Icon (~1.000).
 * Ein Anteil von 2 % ließ rund 120.000 Pixel einer Seite durch, ein ganzes Foto.
 *
 * `VISUAL_MAX_DIFF_PIXELS` überschreibt den Wert (z. B. `0` für eine Messung des Rauschens).
 */
const fromEnv = Number(process.env.VISUAL_MAX_DIFF_PIXELS);
export const DEFAULT_MAX_DIFF_PIXELS = 300;
export const VISUAL_TOLERANCE = {
  maxDiffPixels: process.env.VISUAL_MAX_DIFF_PIXELS !== undefined && Number.isInteger(fromEnv) && fromEnv >= 0 ? fromEnv : DEFAULT_MAX_DIFF_PIXELS,
  threshold: 0.2,
};
