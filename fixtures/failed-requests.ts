import type { Page } from '@playwright/test';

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
export function addFailure(list: FailedRequest[], url: string, status: number): void {
  const path = pathOf(url);
  if (!path || list.length >= MAX_ENTRIES) return;
  if (list.some((e) => e.path === path && e.status === status)) return;
  list.push({ path, status });
}

/** Hört auf Bildabrufe der Seite; `entries()` liefert die Fehlschläge bis jetzt. */
export function trackFailedImages(page: Page): { entries: () => FailedRequest[] } {
  const list: FailedRequest[] = [];
  page.on('response', (res) => {
    const req = res.request();
    if (res.status() >= 400 && isImageRequest(req.resourceType(), req.url())) addFailure(list, req.url(), res.status());
  });
  page.on('requestfailed', (req) => {
    if (isImageRequest(req.resourceType(), req.url())) addFailure(list, req.url(), 0);
  });
  return { entries: () => [...list] };
}
