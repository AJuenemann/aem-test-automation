import { test, expect } from '@playwright/test';
import { PNG } from 'pngjs';
import { GAP_HEIGHT, compareWithMask } from '../../fixtures/region-compare.js';
import { emptyListWarning, presenceProblems, type DynamicPart } from '../../fixtures/dynamic-region.js';

type Rgb = [number, number, number];
const solid = (w: number, h: number, c: Rgb = [255, 255, 255]): PNG => {
  const p = new PNG({ width: w, height: h });
  for (let i = 0; i < p.data.length; i += 4) { p.data[i] = c[0]; p.data[i + 1] = c[1]; p.data[i + 2] = c[2]; p.data[i + 3] = 255; }
  return p;
};
const paint = (p: PNG, x: number, y: number, w: number, h: number, c: Rgb): PNG => {
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) { const i = (yy * p.width + xx) * 4; p.data[i] = c[0]; p.data[i + 1] = c[1]; p.data[i + 2] = c[2]; }
  return p;
};
const RED: Rgb = [255, 0, 0];
const BLUE: Rgb = [0, 0, 255];
const GREEN: Rgb = [0, 160, 0];

/** Seite aus Kopf (100 px, blau), Liste (Höhe `list`, Farbe `listColor`) und Fuß (100 px, grün). */
const page = (list: number, listColor: Rgb): PNG => {
  const p = solid(200, 100 + list + 100);
  paint(p, 0, 0, 200, 100, BLUE);
  paint(p, 0, 100, 200, list, listColor);
  paint(p, 0, 100 + list, 200, 100, GREEN);
  return p;
};

test.describe('Vergleich mit ausgenommenem dynamischem Teil', { tag: '@unit' }, () => {
  test('rect: Änderung im Rechteck ist egal, außerhalb zählt, andere Größe lässt sich nicht vergleichen', () => {
    const mask = { kind: 'rect' as const, box: { x: 50, y: 100, width: 100, height: 100 } };
    const expected = page(100, RED);
    expect(compareWithMask(expected, page(100, RED), mask).ok).toBe(true);
    // Inhalt im Rechteck komplett anders: kein Unterschied
    const inside = page(100, RED);
    paint(inside, 50, 100, 100, 100, [10, 200, 10]);
    const r = compareWithMask(expected, inside, mask);
    expect(r.ok).toBe(true);
    expect(r.pixels).toBe(0);
    // Änderung neben dem Rechteck (innerhalb der Liste, aber außerhalb des Rechtecks): zählt
    const outside = page(100, RED);
    paint(outside, 0, 100, 40, 100, [10, 200, 10]);
    const o = compareWithMask(expected, outside, mask);
    expect(o.ok).toBe(false);
    expect(o.pixels).toBe(40 * 100);
    // Änderung im Fuß zählt
    const foot = page(100, RED);
    paint(foot, 0, 200, 200, 100, BLUE);
    expect(compareWithMask(expected, foot, mask).ok).toBe(false);
    // Andere Größe
    expect(compareWithMask(expected, page(150, RED), mask).problem).toBe('size');
  });

  test('zones: längere oder kürzere Liste stört nicht, Änderung über oder unter der Liste schon', () => {
    const expected = page(100, RED);
    const mask = (list: number) => ({ kind: 'zones' as const, top: 100, bottom: 100 + list });
    // Liste doppelt so lang und anders gefüllt
    const longer = compareWithMask(expected, page(300, [10, 200, 10]), mask(300));
    expect(longer.ok).toBe(true);
    expect(longer.pixels).toBe(0);
    // Liste kürzer
    expect(compareWithMask(expected, page(40, BLUE), mask(40)).ok).toBe(true);
    // Verglichenes Bild: oben + grauer Streifen + unten, gleich groß in beiden
    expect(longer.expected!.height).toBe(100 + GAP_HEIGHT + 100);
    expect(longer.actual!.height).toBe(100 + GAP_HEIGHT + 100);
    // Änderung im Kopf
    const head = page(100, RED);
    paint(head, 0, 0, 200, 100, GREEN);
    const h = compareWithMask(expected, head, mask(100));
    expect(h.ok).toBe(false);
    expect(h.pixels).toBe(200 * 100);
    // Änderung im Fuß (bei längerer Liste, also von unten gezählt)
    const foot = page(300, RED);
    paint(foot, 0, 400, 200, 100, BLUE);
    expect(compareWithMask(expected, foot, mask(300)).ok).toBe(false);
  });

  test('zones: andere Breite und zu kurze Baseline lassen sich nicht vergleichen', () => {
    const wide = solid(300, 300);
    const base = page(100, RED);
    expect(compareWithMask(base, wide, { kind: 'zones', top: 100, bottom: 200 }).problem).toBe('width');
    // Baseline kürzer als Kopf + Fuß der Aufnahme
    const tiny = solid(200, 150);
    expect(compareWithMask(tiny, page(100, RED), { kind: 'zones', top: 100, bottom: 200 }).problem).toBe('short');
  });

  test('Toleranz: kleine Abweichung bleibt grün, große nicht; das Diff-Bild zeigt nur Abweichungen in Rot', () => {
    const mask = { kind: 'rect' as const, box: { x: 0, y: 0, width: 1, height: 1 } };
    const expected = page(100, RED);
    const small = page(100, RED);
    paint(small, 0, 250, 20, 10, BLUE); // 200 von 60.000 Pixeln = 0,3 %
    const s = compareWithMask(expected, small, mask);
    expect(s.pixels).toBe(200);
    expect(s.ok).toBe(true);
    const big = page(100, RED);
    paint(big, 0, 200, 200, 100, BLUE); // 1/3 der Fläche
    const b = compareWithMask(expected, big, mask);
    expect(b.ok).toBe(false);
    expect(b.ratio).toBeCloseTo(1 / 3, 2);
    const red = (i: number) => b.diff!.data[i] === 255 && b.diff!.data[i + 1] === 0 && b.diff!.data[i + 2] === 0;
    let reds = 0;
    for (let i = 0; i < b.diff!.data.length; i += 4) if (red(i)) reds++;
    expect(reds).toBe(b.pixels);
    // Eigene Schwelle: mit 30.000 erlaubten Pixeln ist dieselbe Abweichung in Ordnung
    expect(compareWithMask(expected, big, mask, { maxPixels: 30000 }).ok).toBe(true);
    // Grenze: 300 Pixel gelten noch als gleich, 301 nicht (Standard)
    const edge = (n: number) => { const p = page(100, RED); paint(p, 0, 250, n, 1, BLUE); return p; };
    expect(compareWithMask(expected, edge(200), mask).ok).toBe(true);
    const at300 = page(100, RED); paint(at300, 0, 250, 200, 1, BLUE); paint(at300, 0, 251, 100, 1, BLUE);
    const at301 = page(100, RED); paint(at301, 0, 250, 200, 1, BLUE); paint(at301, 0, 251, 101, 1, BLUE);
    expect(compareWithMask(expected, at300, mask).pixels).toBe(300);
    expect(compareWithMask(expected, at300, mask).ok).toBe(true);
    expect(compareWithMask(expected, at301, mask).pixels).toBe(301);
    expect(compareWithMask(expected, at301, mask).ok).toBe(false);
    // Kaum sichtbarer Farbunterschied liegt unter der Farbschwelle
    const faint = page(100, RED);
    paint(faint, 0, 100, 200, 100, [250, 5, 5]);
    expect(compareWithMask(expected, faint, mask).pixels).toBe(0);
  });
});

const PART: DynamicPart = { name: 'Liste', container: '.list', item: '.entry', mode: 'zones' };
const OK_IMG = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const BROKEN_IMG = 'data:image/png;base64,AAAA';

test.describe('Dynamischer Teil: muss vorhanden sein, Inhalt egal', { tag: '@unit' }, () => {
  test('Vollständige Liste ergibt keine Meldung, beliebiger Inhalt auch nicht', async ({ page: pg }) => {
    await pg.setContent(`<div class="list">
      <div class="entry"><h3><a href="/a">Beliebiger Titel 1</a></h3><img src="${OK_IMG}"></div>
      <div class="entry"><h3><a href="/b">Ganz anderer Titel</a></h3></div></div>`);
    expect(await presenceProblems(pg, PART)).toEqual([]);
  });

  test('Fehlender Bereich, leere Liste, Eintrag ohne Titel oder Link, kaputtes Bild werden gemeldet', async ({ page: pg }) => {
    await pg.setContent('<p>nichts</p>');
    expect(await presenceProblems(pg, PART)).toEqual(['Liste: Bereich nicht gefunden (.list)']);
    await pg.setContent('<div class="list"></div>');
    expect(await presenceProblems(pg, PART)).toEqual(['Liste: keine Einträge (.entry)']);
    await pg.setContent(`<div class="list">
      <div class="entry"><h3> </h3><a href="/x">x</a></div>
      <div class="entry"><h3>Titel</h3></div>
      <div class="entry"><h3><a href="">Titel</a></h3></div>
      <div class="entry"><h3><a href="/ok">Titel</a></h3><img src="${BROKEN_IMG}"></div></div>`);
    expect(await presenceProblems(pg, PART)).toEqual([
      'Liste: Eintrag 1 ohne Titel',
      'Liste: Eintrag 2 ohne Link',
      'Liste: Eintrag 3 ohne Link',
      expect.stringContaining('Liste: Bild lädt nicht'),
    ]);
  });

  test('minItems: eine legitim leere Liste ist in Ordnung, der Bereich muss trotzdem da sein', async ({ page: pg }) => {
    const part: DynamicPart = { ...PART, minItems: 0 };
    await pg.setContent('<div class="list"></div>');
    expect(await presenceProblems(pg, part)).toEqual([]);
    await pg.setContent('<p>kein Bereich</p>');
    expect(await presenceProblems(pg, part)).toEqual(['Liste: Bereich nicht gefunden (.list)']);
    await pg.setContent('<div class="list"><div class="entry"><h3><a href="/a">A</a></h3></div></div>');
    expect(await presenceProblems(pg, { ...PART, minItems: 3 })).toEqual(['Liste: 1 Einträge, erwartet mindestens 3 (.entry)']);
  });

  test('Warnung: nur bei einer leeren Liste, die leer sein darf', () => {
    expect(emptyListWarning({ ...PART, minItems: 0 }, 0)).toContain('„Liste“ ist leer');
    expect(emptyListWarning({ ...PART, minItems: 0 }, 2)).toBeUndefined();
    // Standard (mindestens ein Eintrag): eine leere Liste ist ein Fehler, keine Warnung.
    expect(emptyListWarning(PART, 0)).toBeUndefined();
  });

  test('Eigene Selektoren für Titel und Link gelten (Newsbox der Startseite)', async ({ page: pg }) => {
    const part: DynamicPart = { name: 'Newsbox', container: '.box', item: 'article.ex', title: 'h3.t', link: 'a.l', mode: 'rect' };
    await pg.setContent('<div class="box"><article class="ex"><h3 class="t">Neu</h3><a class="l" href="https://x">mehr Info</a></article></div>');
    expect(await presenceProblems(pg, part)).toEqual([]);
    await pg.setContent('<div class="box"><article class="ex"><h3 class="t">Neu</h3><a href="https://x">mehr Info</a></article></div>');
    expect(await presenceProblems(pg, part)).toEqual(['Newsbox: Eintrag 1 ohne Link']);
  });
});
