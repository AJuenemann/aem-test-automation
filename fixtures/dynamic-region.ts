import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { compareWithMask, type Box, type DynamicMask } from './region-compare.js';

/**
 * Seitenvergleich mit einem dynamischen Teil, dessen Inhalt sich von selbst ändert (Meldungen, Termine).
 *
 * - Der Teil MUSS vorhanden sein (Container, Einträge mit Titel und Link, Bilder laden), sein Inhalt wird nicht verglichen.
 * - Der Rest der Seite wird gegen die vorhandene Baseline verglichen (Vorher-Stand bleibt, siehe region-compare.ts).
 *
 * Schreibt wie `toHaveScreenshot` nur fehlende Baselines (Standard) und mit `--update-snapshots` auch vorhandene.
 */
export interface DynamicPart {
  /** Anzeigename in Meldungen, z. B. „Liste der Presseinformationen“. */
  name: string;
  /** CSS-Selektor des Bereichs. */
  container: string;
  /** Ein Eintrag in der Liste (relativ zum Container). */
  item: string;
  /** Titel im Eintrag (Standard `h3`). */
  title?: string;
  /** Link im Eintrag (Standard `a[href]`). */
  link?: string;
  /** `rect`: Bereich hat feste Größe; `zones`: Liste wechselnder Länge. */
  mode: 'rect' | 'zones';
  /** Mindestzahl der Einträge (Standard 1). 0 bei Listen, die legitim leer sein können (z. B. nur künftige Termine). */
  minItems?: number;
}

const stylePathOf = (stylePath: string) => ({ stylePath });

/** Findet, was im dynamischen Teil fehlt, ohne den Inhalt zu bewerten. Leere Liste = in Ordnung. */
export async function presenceProblems(page: Page, part: DynamicPart): Promise<string[]> {
  return page.evaluate(({ name, container, item, title, link, minItems }) => {
    const out: string[] = [];
    const c = document.querySelector(container);
    if (!c) return [`${name}: Bereich nicht gefunden (${container})`];
    const items = Array.from(c.querySelectorAll(item));
    if (items.length < minItems) out.push(minItems === 1 ? `${name}: keine Einträge (${item})` : `${name}: ${items.length} Einträge, erwartet mindestens ${minItems} (${item})`);
    items.forEach((el, i) => {
      if (!(el.querySelector(title)?.textContent ?? '').trim()) out.push(`${name}: Eintrag ${i + 1} ohne Titel`);
      const a = el.matches(link) ? el : el.querySelector(link);
      if (!a || !(a.getAttribute('href') ?? '').trim()) out.push(`${name}: Eintrag ${i + 1} ohne Link`);
    });
    for (const img of Array.from(c.querySelectorAll('img'))) {
      if (!(img.complete && img.naturalWidth > 0)) {
        let path = img.getAttribute('src') ?? '';
        try { path = new URL(path, location.href).pathname; } catch { /* relative Angabe bleibt */ }
        out.push(`${name}: Bild lädt nicht (${path.slice(0, 160)})`);
      }
    }
    return out;
  }, { name: part.name, container: part.container, item: part.item, title: part.title ?? 'h3', link: part.link ?? 'a[href]', minItems: part.minItems ?? 1 });
}

/**
 * Hinweis, wenn eine Liste leer sein darf (`minItems` 0) und es gerade ist. Der Test bleibt grün, weil „leer“ erlaubt ist,
 * aber ein Mensch soll prüfen, ob die Liste wirklich leer sein soll (nicht: es gibt Einträge, sie werden nur nicht angezeigt).
 */
export function emptyListWarning(part: DynamicPart, count: number): string | undefined {
  if ((part.minItems ?? 1) > 0 || count > 0) return undefined;
  return `Warnung: „${part.name}“ ist leer. Das ist erlaubt, bitte aber prüfen, ob es stimmt (gibt es Einträge, die nicht angezeigt werden?).`;
}

const sameBox = (a: Box | null, b: Box | null) =>
  !!a && !!b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;

/** Lage des Bereichs, sobald sie zweimal hintereinander (Abstand 150 ms) gleich ist; höchstens etwa 3 s. */
export async function stableBoxOf(page: Page, selector: string): Promise<Box | null> {
  let last = await boxOf(page, selector);
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(150);
    const now = await boxOf(page, selector);
    if (sameBox(last, now)) return now;
    last = now;
  }
  return last;
}

/** Ober- und Unterkante und Lage des Bereichs in Seitenkoordinaten. */
async function boxOf(page: Page, selector: string): Promise<Box | null> {
  return page.evaluate((sel) => {
    const r = document.querySelector(sel)?.getBoundingClientRect();
    return r ? { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height } : null;
  }, selector);
}

export async function expectPageMatchesWithDynamicPart(
  page: Page,
  testInfo: TestInfo,
  snapshot: string,
  part: DynamicPart,
  stylePath: string,
  opt: { maxPixels?: number; threshold?: number } = {},
): Promise<void> {
  // 1) Vorhanden? Das gilt immer, auch wenn der Vergleich danach nicht möglich ist.
  const problems = await presenceProblems(page, part);
  expect(problems, `Dynamischer Teil „${part.name}“ unvollständig (Inhalt wird nicht verglichen):`).toEqual([]);
  const warning = emptyListWarning(part, await page.locator(part.container).first().locator(part.item).count());
  if (warning) {
    testInfo.annotations.push({ type: 'Warnung', description: warning });
    console.warn(warning); // erscheint im Live-Log des Cockpits
  }

  // 2) Rest der Seite gegen die Baseline. Lage erst messen, wenn sie sich nicht mehr ändert: Die Newsbox gleicht die Zeilenhöhen
  //    per Script an. Ändert sie sich während der Aufnahme, wird neu aufgenommen (sonst sitzt die Maske daneben).
  let box: Box | null = null;
  let png: Buffer | undefined;
  for (let attempt = 0; attempt < 3 && !png; attempt++) {
    box = await stableBoxOf(page, part.container);
    if (!box) throw new Error(`Bereich „${part.name}“ nicht gefunden.`);
    const shot = await page.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide', scale: 'css', ...stylePathOf(stylePath) });
    if (sameBox(box, await boxOf(page, part.container))) png = shot;
  }
  if (!png || !box) throw new Error(`Bereich „${part.name}“ verändert sich laufend, ein Vergleich ist nicht möglich.`);
  const baselinePath = testInfo.snapshotPath(snapshot);
  const mode = testInfo.config.updateSnapshots; // 'all' | 'changed' | 'missing' | 'none' (Standard: missing)
  let expectedBuf: Buffer | undefined;
  try {
    expectedBuf = await fs.readFile(baselinePath);
  } catch { /* fehlt */ }
  const write = async (note: string) => {
    await fs.mkdir(path.dirname(baselinePath), { recursive: true });
    await fs.writeFile(baselinePath, png);
    testInfo.annotations.push({ type: 'baseline', description: `${snapshot}: ${note}` });
  };
  if (!expectedBuf) {
    // Wie toHaveScreenshot: ohne Baseline nie vergleichen, je nach Modus schreiben.
    if (mode === 'none') throw new Error(`A snapshot doesn't exist at ${baselinePath}.\n  Snapshot: ${snapshot}`);
    await write('geschrieben (fehlte)');
    if (mode === 'missing') throw new Error(`A snapshot doesn't exist at ${baselinePath}, writing actual.\n  Snapshot: ${snapshot}`);
    return;
  }
  if (mode === 'all') {
    await write('überschrieben (--update-snapshots=all)');
    return;
  }

  const mask: DynamicMask = part.mode === 'rect'
    ? { kind: 'rect', box }
    : { kind: 'zones', top: box.y, bottom: box.y + box.height };
  const res = compareWithMask(PNG.sync.read(expectedBuf), PNG.sync.read(png), mask, opt);
  if (res.ok) return;
  if (mode === 'changed') {
    await write('überschrieben (--update-snapshots=changed)');
    return;
  }

  const base = snapshot.replace(/\.png$/i, '');
  const attach = async (suffix: string, img: PNG | undefined) => {
    if (!img) return;
    const file = testInfo.outputPath(`${base}-${suffix}.png`);
    await fs.writeFile(file, PNG.sync.write(img));
    await testInfo.attach(`${base}-${suffix}.png`, { path: file, contentType: 'image/png' });
  };
  await attach('expected', res.expected);
  await attach('actual', res.actual);
  await attach('diff', res.diff);
  const why = res.problem === 'size' ? 'Die Seite hat eine andere Größe als die Baseline.'
    : res.problem === 'width' ? 'Die Seite ist anders breit als die Baseline.'
      : res.problem === 'short' ? 'Die Baseline ist kürzer als der feste Teil der Seite.'
        : `${res.pixels} pixels (ratio ${res.ratio.toFixed(2)} of all image pixels) are different.`;
  throw new Error(`Screenshot comparison failed (ohne „${part.name}“, dessen Inhalt nicht verglichen wird): ${why}\n  Snapshot: ${snapshot}`);
}
