import type { Page } from '@playwright/test';
import type { KnownImageFailure } from './known-image-failures.js';

/**
 * Fehlerhafte Bildabrufe einer Seite, damit die Fehleranalyse „Bild fehlt“ von „Layout geändert“ trennen kann
 * (Befund 01.12.2026: Renditionen auf DEV-Publish antworteten angeblich mit HTTP 400, die Seiten zeigten keine Bilder).
 *
 * Gespeichert wird nur der Pfad ohne Host und Abfrage (keine Zugangsdaten, keine Tokens), je Pfad und Status einmal.
 */
export interface FailedRequest {
  /** Pfad der Adresse, z. B. `/content/dam/x.img.640.medium.jpg`. */
  path: string;
  /** HTTP-Status; 0 = Verbindung abgebrochen oder gescheitert (kein Status). */
  status: number;
  /** Abruf ging an einen fremden Server (z. B. YouTube): Das ist kein Fehler der Website. */
  external?: true;
}

export const FAILED_REQUESTS_FILE = 'failed-requests.json';
const MAX_ENTRIES = 30;
const IMAGE_PATH = /\.img\.|\.(?:png|jpe?g|gif|webp|svg|avif|ico)$/i;

/** Pfad einer Adresse ohne Host und Abfrage; bei einer ungültigen Adresse leer. */
export const pathOf = (url: string): string => {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
};

/** Bildabruf: Playwright meldet den Ressourcentyp `image`, AEM-Renditionen erkennt man am Pfad (`.img.`). */
export const isImageRequest = (resourceType: string, url: string): boolean =>
  resourceType === 'image' || IMAGE_PATH.test(pathOf(url));

/** Fügt einen Treffer ein (ohne Doppelte, höchstens `MAX_ENTRIES`). */
export function addFailure(list: FailedRequest[], url: string, status: number, ownHost?: string): void {
  const path = pathOf(url);
  if (!path || list.length >= MAX_ENTRIES) return;
  if (list.some((e) => e.path === path && e.status === status)) return;
  let external = false;
  try { external = !!ownHost && new URL(url).host !== ownHost; } catch { /* ungültige Adresse: gilt als eigene */ }
  list.push(external ? { path, status, external: true } : { path, status });
}

/** Fehlgeschlagene Bildabrufe vom eigenen Server, die nicht als bekannt gelten. Nur sie lassen einen Test rot werden. */
export function blockingFailures(entries: FailedRequest[], pagePath: string, known: KnownImageFailure[]): FailedRequest[] {
  return entries.filter((e) => !e.external && !known.some((k) =>
    new RegExp(k.pathPattern).test(e.path) && (!k.page || pagePath.includes(k.page)) && (k.status === undefined || k.status === e.status)));
}

/**
 * Abgebrochene Abrufe (Status 0) entfallen, wenn derselbe Pfad danach erfolgreich lädt. Seiten tauschen eine Platzhalter-Adresse
 * per Script aus (Captcha `?id=123` → zufällige Zahl), der erste Abruf bricht dann mit `net::ERR_ABORTED` ab (TEST, 03.12.2026).
 */
export function withoutSuperseded(list: FailedRequest[], loaded: Set<string>): FailedRequest[] {
  return list.filter((e) => !(e.status === 0 && loaded.has(e.path)));
}

/** Hört auf Bildabrufe der Seite; `entries()` liefert die Fehlschläge bis jetzt. */
export function trackFailedImages(page: Page): { entries: () => FailedRequest[] } {
  const list: FailedRequest[] = [];
  const loaded = new Set<string>();
  const ownHost = () => { try { return new URL(page.url()).host; } catch { return ''; } };
  page.on('response', (res) => {
    const req = res.request();
    if (!isImageRequest(req.resourceType(), req.url())) return;
    if (res.status() >= 400) addFailure(list, req.url(), res.status(), ownHost());
    else if (res.status() < 300) loaded.add(pathOf(req.url()));
  });
  page.on('requestfailed', (req) => {
    if (isImageRequest(req.resourceType(), req.url())) addFailure(list, req.url(), 0, ownHost());
  });
  return { entries: () => withoutSuperseded(list, loaded) };
}
