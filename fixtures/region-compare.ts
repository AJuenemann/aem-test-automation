import { PNG } from 'pngjs';

/**
 * Bildvergleich mit ausgenommenem dynamischem Bereich (z. B. eine Liste mit Meldungen, die sich von selbst ändert).
 *
 * Der Vorher-Stand (Baseline) bleibt unverändert: Der Bereich wird erst beim Vergleich aus BEIDEN Bildern entfernt.
 * Zwei Arten:
 * - `rect`: Rechteck mit fester Größe (z. B. eine Kachel). Beide Bilder müssen gleich groß sein, das Rechteck wird grau.
 * - `zones`: Liste mit wechselnder Länge. Verglichen wird der Teil über der Liste (von oben gezählt) und der Teil darunter
 *   (von unten gezählt), dazwischen ein grauer Streifen. So stört eine längere oder kürzere Liste den Rest nicht.
 *   Spalten neben der Liste gehören nicht zum Vergleich.
 *
 * Die Farbabweichung folgt Playwrights `toHaveScreenshot` (YIQ-Abstand, `threshold`). Anders als dort werden Kantenpixel
 * (Anti-Aliasing) mitgezählt, das kann bei Text knapp mehr Pixel ergeben.
 */
export interface Box { x: number; y: number; width: number; height: number }

export type DynamicMask =
  | { kind: 'rect'; box: Box }
  /** `top`/`bottom`: Ober- und Unterkante der Liste in Seitenkoordinaten der Aufnahme. */
  | { kind: 'zones'; top: number; bottom: number };

export interface CompareOptions {
  /** Farbschwelle wie bei Playwright (0..1). */
  threshold?: number;
  /** Höchste Zahl abweichender Pixel, die noch als gleich gilt. */
  maxPixels?: number;
}

export interface CompareResult {
  ok: boolean;
  /** Gesetzt, wenn die Bilder sich nicht vergleichen lassen (Größe passt nicht). */
  problem?: 'size' | 'width' | 'short';
  pixels: number;
  /** Anteil abweichender Pixel an allen verglichenen Pixeln. */
  ratio: number;
  total: number;
  /** Die tatsächlich verglichenen Bilder (mit grauem Bereich) und die Abweichungen in Rot. */
  expected?: PNG;
  actual?: PNG;
  diff?: PNG;
}

export const GAP_HEIGHT = 40;
const GRAY = 200;

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

function blank(width: number, height: number): PNG {
  const p = new PNG({ width, height });
  p.data.fill(GRAY);
  for (let i = 3; i < p.data.length; i += 4) p.data[i] = 255;
  return p;
}

function copyRows(src: PNG, from: number, count: number, dst: PNG, dstY: number): void {
  if (count > 0) PNG.bitblt(src, dst, 0, from, src.width, count, 0, dstY);
}

/** Beide Bilder vorbereiten. Gibt bei unpassender Größe den Grund zurück. */
function prepare(expected: PNG, actual: PNG, mask: DynamicMask): { e: PNG; a: PNG } | 'size' | 'width' | 'short' {
  if (mask.kind === 'rect') {
    if (expected.width !== actual.width || expected.height !== actual.height) return 'size';
    const grey = (img: PNG) => {
      const out = new PNG({ width: img.width, height: img.height });
      img.data.copy(out.data);
      const x0 = clamp(Math.round(mask.box.x), 0, img.width);
      const y0 = clamp(Math.round(mask.box.y), 0, img.height);
      const x1 = clamp(Math.round(mask.box.x + mask.box.width), 0, img.width);
      const y1 = clamp(Math.round(mask.box.y + mask.box.height), 0, img.height);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * img.width + x) * 4;
          out.data[i] = out.data[i + 1] = out.data[i + 2] = GRAY;
          out.data[i + 3] = 255;
        }
      }
      return out;
    };
    return { e: grey(expected), a: grey(actual) };
  }
  if (expected.width !== actual.width) return 'width';
  const top = clamp(Math.round(mask.top), 0, actual.height);
  const bottomLen = clamp(actual.height - Math.round(mask.bottom), 0, actual.height - top);
  if (expected.height < top + bottomLen) return 'short';
  const stack = (img: PNG) => {
    const out = blank(img.width, top + GAP_HEIGHT + bottomLen);
    copyRows(img, 0, top, out, 0);
    copyRows(img, img.height - bottomLen, bottomLen, out, top + GAP_HEIGHT);
    return out;
  };
  return { e: stack(expected), a: stack(actual) };
}

/** Wie pixelmatch: Abstand im YIQ-Farbraum, Alpha gegen Weiß gemischt. */
function colorDelta(a: Buffer, b: Buffer, i: number): number {
  const mix = (c: number, alpha: number) => 255 + (c - 255) * alpha;
  const aa = a[i + 3] / 255;
  const ba = b[i + 3] / 255;
  const r1 = mix(a[i], aa), g1 = mix(a[i + 1], aa), b1 = mix(a[i + 2], aa);
  const r2 = mix(b[i], ba), g2 = mix(b[i + 1], ba), b2 = mix(b[i + 2], ba);
  const y = (r1 * 0.29889531 + g1 * 0.58662247 + b1 * 0.11448223) - (r2 * 0.29889531 + g2 * 0.58662247 + b2 * 0.11448223);
  const iq = (r1 * 0.59597799 - g1 * 0.2741761 - b1 * 0.32180189) - (r2 * 0.59597799 - g2 * 0.2741761 - b2 * 0.32180189);
  const q = (r1 * 0.21147017 - g1 * 0.52261711 + b1 * 0.31114694) - (r2 * 0.21147017 - g2 * 0.52261711 + b2 * 0.31114694);
  return 0.5053 * y * y + 0.299 * iq * iq + 0.1957 * q * q;
}

export function compareWithMask(expected: PNG, actual: PNG, mask: DynamicMask, opt: CompareOptions = {}): CompareResult {
  const threshold = opt.threshold ?? 0.2;
  const maxPixels = opt.maxPixels ?? 300;
  const prepared = prepare(expected, actual, mask);
  if (typeof prepared === 'string') return { ok: false, problem: prepared, pixels: 0, ratio: 1, total: 0 };
  const { e, a } = prepared;
  const diff = new PNG({ width: a.width, height: a.height });
  const maxDelta = 35215 * threshold * threshold;
  let pixels = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (colorDelta(e.data, a.data, i) > maxDelta) {
      pixels++;
      diff.data[i] = 255; diff.data[i + 1] = 0; diff.data[i + 2] = 0; diff.data[i + 3] = 255;
    } else {
      // Unverändertes blass im Hintergrund, damit man die roten Stellen im Zusammenhang sieht.
      const g = 255 - Math.round((255 - (a.data[i] * 0.3 + a.data[i + 1] * 0.59 + a.data[i + 2] * 0.11)) * 0.15);
      diff.data[i] = diff.data[i + 1] = diff.data[i + 2] = g;
      diff.data[i + 3] = 255;
    }
  }
  const total = a.width * a.height;
  const ratio = total ? pixels / total : 0;
  return { ok: pixels <= maxPixels, pixels, ratio, total, expected: e, actual: a, diff };
}
