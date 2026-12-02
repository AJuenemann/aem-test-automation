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

const safe = async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await fn();
  } catch {
    return undefined; // Datei fehlt oder ist kein lesbares PNG: Kennzahl entfällt
  }
};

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
