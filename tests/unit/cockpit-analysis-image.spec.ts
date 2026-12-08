import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { changeFromRasters, diffStatsFromRaster, imageStatsFor, readPngSize } from '../../cockpit/analysis/image.js';

/** PNG mit weißem Grund; `red` färbt Rechtecke rein rot (Playwright-Markierung). */
function makePng(width: number, height: number, red: { x: number; y: number; w: number; h: number }[] = []): PNG {
  const png = new PNG({ width, height });
  png.data.fill(255);
  for (const r of red) {
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        const i = (y * width + x) * 4;
        png.data[i] = 255;
        png.data[i + 1] = 0;
        png.data[i + 2] = 0;
      }
    }
  }
  return png;
}

test.describe('Cockpit: Bildkennzahlen der Fehleranalyse', { tag: '@unit' }, () => {
  test('Abweichung unten: Anteil, Streifen und Rechteck stimmen', () => {
    // 100x100, rote Fläche 50x10 ganz unten (y 90..99) = 500 Pixel = 5 %
    const s = diffStatsFromRaster(makePng(100, 100, [{ x: 10, y: 90, w: 50, h: 10 }]), 0.2);
    expect(s.diffRatio).toBeCloseTo(0.05);
    expect(s.bands).toEqual({ top: 0, middle: 0, bottom: 1 });
    expect(s.bbox).toEqual({ x: 10, y: 90, width: 50, height: 10 });
  });

  test('Abweichung in mehreren Streifen verteilt sich anteilig', () => {
    const s = diffStatsFromRaster(makePng(100, 100, [{ x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 40, w: 10, h: 30 }]), 0.2);
    expect(s.bands!.top).toBeCloseTo(100 / 400);
    expect(s.bands!.middle).toBeCloseTo(300 / 400);
    expect(s.bands!.bottom).toBe(0);
  });

  test('Ohne rote Pixel gibt es keine Lage', () => {
    expect(diffStatsFromRaster(makePng(10, 10), 0.2)).toEqual({ diffRatio: 0 });
  });

  test('Dateien: Größen aus dem PNG-Kopf, Größenabweichung und Diff-Kennzahlen', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'analysis-img-'));
    try {
      const write = (name: string, png: PNG) => {
        const file = path.join(dir, name);
        writeFileSync(file, PNG.sync.write(png));
        return file;
      };
      const expected = write('a-expected.png', makePng(40, 100));
      const actual = write('a-actual.png', makePng(40, 120));
      const diff = write('a-diff.png', makePng(40, 100, [{ x: 0, y: 0, w: 40, h: 5 }]));
      expect(await readPngSize(expected)).toEqual({ width: 40, height: 100 });

      const s = await imageStatsFor({ expected, actual, diff }, 0.2);
      expect(s?.sizeMismatch).toBe(true);
      expect(s?.expected).toEqual({ width: 40, height: 100 });
      expect(s?.actual).toEqual({ width: 40, height: 120 });
      expect(s?.bands?.top).toBe(1);

      const same = await imageStatsFor({ expected, actual: write('b-actual.png', makePng(40, 100)) }, 0.2);
      expect(same?.sizeMismatch).toBe(false);
      expect(same?.diffRatio).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('Fehlende oder defekte Dateien ergeben keine Kennzahlen, aber keinen Fehler', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'analysis-img-'));
    try {
      const broken = path.join(dir, 'x-diff.png');
      writeFileSync(broken, 'kein png');
      expect(await imageStatsFor({ diff: broken, expected: path.join(dir, 'fehlt.png') }, 0.2)).toBeUndefined();
      expect(await imageStatsFor({}, 0.2)).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /** Weißes Bild; `ink` malt ein blaues Rechteck (Symbol), `red` markiert die Abweichung wie Playwright. */
  const raster = (ink: { x: number; y: number; w: number; h: number }[] = [], red: { x: number; y: number; w: number; h: number }[] = []) => {
    const png = makePng(60, 40, red);
    for (const r of ink) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      const i = (y * 60 + x) * 4;
      png.data[i] = 30; png.data[i + 1] = 130; png.data[i + 2] = 190;
    }
    return png;
  };
  const box = { x: 10, y: 10, w: 20, h: 20 };

  test('Richtung der Abweichung: nur in der Baseline = removed, nur in der Aufnahme = added', () => {
    const diff = raster([], [box]);
    // Symbol steht in der Baseline, in der Aufnahme fehlt es (Xing im Fußbereich).
    // Gezählt werden Kanten und Inhalt, nicht die gleichmäßige Fläche im Inneren.
    expect(changeFromRasters(raster([box]), raster(), diff)).toMatchObject({ direction: 'removed', pixelsOnlyInCapture: 0, pixelsInBoth: 0 });
    expect(changeFromRasters(raster([box]), raster(), diff)!.pixelsOnlyInBaseline).toBeGreaterThan(0);
    // Umgekehrt: neuer Bereich in der Aufnahme (Block „Folgen Sie uns“ auf der Testseite).
    expect(changeFromRasters(raster(), raster([box]), diff)).toMatchObject({ direction: 'added', pixelsOnlyInBaseline: 0 });
  });

  test('Richtung der Abweichung: Inhalt in beiden Bildern oder gemischt = changed, unpassende Größe = nichts', () => {
    const moved = { x: 20, y: 10, w: 20, h: 20 };
    // Verschoben: je Seite die Hälfte nur dort, die Mitte in beiden.
    const r = changeFromRasters(raster([box]), raster([moved]), raster([], [{ x: 10, y: 10, w: 30, h: 20 }]));
    expect(r?.direction).toBe('changed');
    expect(r!.pixelsInBoth).toBeGreaterThan(0);
    expect(changeFromRasters(raster([box]), raster(), makePng(30, 30, [{ x: 0, y: 0, w: 5, h: 5 }]))).toBeUndefined();
    // Kein roter Pixel: nichts zu zählen.
    expect(changeFromRasters(raster([box]), raster(), raster())).toBeUndefined();
  });
});
