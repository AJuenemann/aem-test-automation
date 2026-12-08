/**
 * Bildkennzahlen zu einem fehlgeschlagenen Screenshot-Vergleich.
 *
 * Playwright zeichnet im Diff-Bild jeden abweichenden Pixel rein rot (255,0,0), geprüft am
 * 02.12.2026 an `teaser-diff.png` (974189 rote Pixel, genau die Zahl aus der Fehlermeldung).
 * Daraus entstehen Anteil, Lage (Streifen oben, Mitte, unten) und umschließendes Rechteck.
 * Bildgrößen von Baseline und Ist stehen im PNG-Kopf, die Bilder müssen dafür nicht dekodiert werden.
 */
import { promises as fs } from 'node:fs';
import { PNG } from 'pngjs';
import type { AnalysisAttachments, Band, ImageStats } from './rules.js';

interface Raster {
  width: number;
  height: number;
  data: Uint8Array | Buffer;
}

/** Zählt rote Pixel des Diff-Bildes (rein, ohne Rundung) und verteilt sie auf die Streifen. */
export function diffStatsFromRaster(img: Raster, stripFraction: number): Pick<ImageStats, 'diffRatio' | 'bands' | 'bbox'> {
  const { width, height, data } = img;
  const topEnd = Math.floor(height * stripFraction);
  const bottomStart = Math.ceil(height * (1 - stripFraction));
  const counts: Record<Band, number> = { top: 0, middle: 0, bottom: 0 };
  let total = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const band: Band = y < topEnd ? 'top' : y >= bottomStart ? 'bottom' : 'middle';
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i] === 255 && data[i + 1] === 0 && data[i + 2] === 0) {
        counts[band]++;
        total++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const area = width * height;
  if (total === 0 || area === 0) return { diffRatio: 0 };
  return {
    diffRatio: total / area,
    bands: { top: counts.top / total, middle: counts.middle / total, bottom: counts.bottom / total },
    bbox: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
  };
}

/** Breite und Höhe aus dem PNG-Kopf (IHDR, Bytes 16 bis 23). Undefined, wenn kein PNG. */
export async function readPngSize(file: string): Promise<{ width: number; height: number } | undefined> {
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(24);
    const { bytesRead } = await fh.read(buf, 0, 24, 0);
    if (bytesRead < 24 || buf.readUInt32BE(0) !== 0x89504e47) return undefined;
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  } finally {
    await fh.close();
  }
}

/**
 * Richtung einer Bildabweichung, gemessen und nicht geschätzt (Anlass 08.12.2026: Eine KI-Auswertung beschrieb einen neuen
 * Bereich als weggefallen). `removed` = geänderte Stellen enthalten Inhalt nur in der Baseline, `added` = nur in der Aufnahme,
 * `changed` = beides etwa gleich (verschoben, ersetzt). Der Rest liegt in den Zahlen (Inhalt in beiden = verschoben oder anders).
 */
export interface ImageChange {
  direction: 'removed' | 'added' | 'changed';
  pixelsOnlyInBaseline: number;
  pixelsOnlyInCapture: number;
  pixelsInBoth: number;
}

/** Helligkeitsunterschied im Fenster, ab dem ein Pixel „Inhalt“ ist (Kante, Text, Symbol). Flächen ohne Kante zählen als leer. */
const CONTENT_RANGE = 24;
/** Halbe Fensterbreite (2 = 5 x 5 Pixel). */
const WINDOW = 2;
/** Eine Seite überwiegt, wenn sie mindestens doppelt so viele einseitige Inhaltspixel hat wie die andere. */
const DIRECTION_FACTOR = 2;
/** Höchstens so viele rote Pixel werden gezählt (gleichmäßig gewählt), damit große Seiten schnell bleiben. */
const MAX_SAMPLES = 200_000;

/** Hat die Umgebung des Pixels eine Kante? Hängt nicht von der Hintergrundfarbe ab (weiß, blau, grau). */
function hasContent(img: Raster, x: number, y: number): boolean {
  let min = 255;
  let max = 0;
  for (let yy = Math.max(0, y - WINDOW); yy <= Math.min(img.height - 1, y + WINDOW); yy++) {
    for (let xx = Math.max(0, x - WINDOW); xx <= Math.min(img.width - 1, x + WINDOW); xx++) {
      const i = (yy * img.width + xx) * 4;
      const luma = 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
      if (luma < min) min = luma;
      if (luma > max) max = luma;
    }
  }
  return max - min > CONTENT_RANGE;
}

/**
 * Zählt an den roten Stellen des Diffs, ob Inhalt (Kanten, Text, Symbole) nur in der Baseline, nur in der Aufnahme oder in beiden
 * steht. Stellen ohne Inhalt in beiden Bildern (gleichmäßige Fläche, nur andere Farbe) zählen nicht.
 * shortcut: Inhalt mit weniger als 24 Helligkeitsstufen Kontrast gilt als leer, bei Bedarf `CONTENT_RANGE` senken.
 */
export function changeFromRasters(expected: Raster, actual: Raster, diff: Raster): ImageChange | undefined {
  const same = (r: Raster) => r.width === diff.width && r.height === diff.height;
  if (!same(expected) || !same(actual)) return undefined;
  const red: number[] = [];
  for (let i = 0; i < diff.width * diff.height; i++) {
    const p = i * 4;
    if (diff.data[p] === 255 && diff.data[p + 1] === 0 && diff.data[p + 2] === 0) red.push(i);
  }
  const step = Math.max(1, Math.ceil(red.length / MAX_SAMPLES));
  let onlyBase = 0;
  let onlyCapture = 0;
  let both = 0;
  for (let k = 0; k < red.length; k += step) {
    const x = red[k] % diff.width;
    const y = Math.floor(red[k] / diff.width);
    const e = hasContent(expected, x, y);
    const a = hasContent(actual, x, y);
    if (e && a) both++;
    else if (e) onlyBase++;
    else if (a) onlyCapture++;
  }
  const total = onlyBase + onlyCapture + both;
  if (!total) return undefined;
  // Inhalt in beiden Bildern (z. B. ein verschobenes Feld) entscheidet nicht über die Richtung, nur das Einseitige.
  const direction = onlyBase > 0 && onlyBase >= DIRECTION_FACTOR * onlyCapture ? 'removed'
    : onlyCapture > 0 && onlyCapture >= DIRECTION_FACTOR * onlyBase ? 'added' : 'changed';
  // Bei Stichprobe auf die ganze Menge hochgerechnet, damit die Zahlen zur Pixelzahl des Vergleichs passen.
  return { direction, pixelsOnlyInBaseline: onlyBase * step, pixelsOnlyInCapture: onlyCapture * step, pixelsInBoth: both * step };
}

const safe = async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await fn();
  } catch {
    return undefined; // Datei fehlt oder ist kein lesbares PNG: Kennzahl entfällt
  }
};

/** Richtung der Abweichung aus den drei Bildern eines Tests. Undefined, wenn eines fehlt, die Größen nicht passen oder nichts zu zählen ist. */
export async function changeFromFiles(att: AnalysisAttachments): Promise<ImageChange | undefined> {
  if (!att.expected || !att.actual || !att.diff) return undefined;
  const { expected, actual, diff } = att;
  return safe(async () => {
    const [e, a, d] = await Promise.all([expected, actual, diff].map(async (f) => PNG.sync.read(await fs.readFile(f))));
    return changeFromRasters(e, a, d);
  });
}

/** Bildkennzahlen zu den Anhängen eines Tests. Undefined, wenn keine Bilder vorliegen. */
export async function imageStatsFor(att: AnalysisAttachments, stripFraction: number): Promise<ImageStats | undefined> {
  const [expected, actual] = await Promise.all([
    att.expected ? safe(() => readPngSize(att.expected!)) : undefined,
    att.actual ? safe(() => readPngSize(att.actual!)) : undefined,
  ]);
  const diff = att.diff
    ? await safe(async () => diffStatsFromRaster(PNG.sync.read(await fs.readFile(att.diff!)), stripFraction))
    : undefined;
  if (!expected && !actual && !diff) return undefined;
  const sizeMismatch = !!expected && !!actual && (expected.width !== actual.width || expected.height !== actual.height);
  return { ...(expected ? { expected } : {}), ...(actual ? { actual } : {}), sizeMismatch, ...diff };
}
