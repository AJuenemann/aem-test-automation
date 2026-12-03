import { Page, expect } from '@playwright/test';
import { getPublishConfig, PublishConfig } from '../config/env.js';
import { blockingFailures, trackFailedImages, type FailedRequest } from '../fixtures/failed-requests.js';
import { KNOWN_IMAGE_FAILURES } from '../fixtures/known-image-failures.js';

/**
 * Page Object für die AEM Publish-Instanz.
 *
 * Grundlage der visuellen Regression: Laut JET-Antwort ist die visuelle
 * Regression nur auf der Publish-Seite relevant (fertig gerenderte Webseiten).
 * Die Publish-URL kommt aus AEM_PUBLISH_URL (Fallback: Ableitung aus der
 * Author-URL, author->publish1). Ist keine URL verfügbar, liefert
 * `availability()` den Grund, damit der Test sich sauber per test.skip
 * ausklinken kann (statt als Funktionsfehler zu scheitern).
 *
 * Publish ist nicht eingeloggt/öffentlich — hier wird KEIN storageState
 * gebraucht; die Seiten werden anonym gerendert.
 */
export class PublishPage {
  readonly page: Page;
  private readonly tracker: { entries: () => FailedRequest[] };
  private currentPath = '';

  constructor(page: Page) {
    this.page = page;
    // Fehlerhafte Bildabrufe von Anfang an mitschreiben (siehe expectNoFailedImages und den Anhang am Test).
    this.tracker = trackFailedImages(page);
  }

  /** Alle bisher fehlgeschlagenen Bildabrufe (auch von fremden Servern). */
  failedImageRequests(): FailedRequest[] {
    return this.tracker.entries();
  }

  /**
   * Kein Bildabruf vom EIGENEN Server darf fehlschlagen (HTTP ab 400 oder abgebrochen), unabhängig von der Toleranz des
   * Bildvergleichs. Fremde Server zählen nicht, bekannte Fälle stehen in `known-image-failures.ts`. Weich: Der Bildvergleich
   * läuft trotzdem weiter und liefert seine Bilder.
   */
  expectNoFailedImages(): void {
    const bad = blockingFailures(this.failedImageRequests(), this.currentPath, KNOWN_IMAGE_FAILURES);
    expect.soft(bad.map((f) => `${f.status === 0 ? 'abgebrochen' : `HTTP ${f.status}`}: ${f.path}`), 'Bildabrufe vom eigenen Server fehlgeschlagen').toEqual([]);
  }

  /**
   * Hält Owl-Karussells an und setzt sie auf ihre Startposition. Sie laufen sonst endlos weiter (auch bei reduzierter Bewegung),
   * und der Bildvergleich hinge von der Zeit seit dem Laden ab (Startseite „Strategische Forschungsfelder“, in Firefox
   * zwei Einträge weiter, 03.12.2026). Seiten ohne jQuery oder Karussell bleiben unberührt.
   */
  async freezeCarousels(): Promise<void> {
    await this.page.evaluate(async () => {
      interface Wrapped {
        length: number;
        not(selector: string): Wrapped;
        each(fn: (this: Element) => void): void;
        data(key: string): { options?: { startPosition?: number } } | undefined;
        trigger(name: string, args?: unknown[]): void;
      }
      const $ = (window as unknown as { jQuery?: (s: string | Element) => Wrapped }).jQuery;
      if (!$) return;
      // Das Karussell baut sich nach dem Laden auf.
      for (let i = 0; i < 30 && $('.owl-carousel').not('.owl-loaded').length > 0; i++) await new Promise((r) => setTimeout(r, 100));
      $('.owl-carousel').each(function (this: Element) {
        const c = $(this);
        const start = c.data('owl.carousel')?.options?.startPosition ?? 0;
        c.trigger('stop.owl.autoplay');
        c.trigger('to.owl.carousel', [start, 0]);
      });
    });
  }

  /** Publish-Konfiguration (URL + ggf. Skip-Grund). */
  config(): PublishConfig {
    return getPublishConfig();
  }

  /**
   * Liefert null, wenn Publish verfügbar ist, sonst den Skip-Grund.
   * Nutzung im Test: `test.skip(publish.unavailableReason() !== null, reason)`.
   */
  unavailableReason(): string | null {
    const cfg = this.config();
    return cfg.url === '' ? cfg.reason : null;
  }

  /**
   * Öffnet die gerenderte Publish-Seite zum angegebenen Inhaltspfad.
   * `contentPath` ohne `.html` (wird angehängt). networkidle, weil Publish
   * (anders als der Author-Editor) keine Dauerverbindungen hält.
   */
  async openRendered(contentPath: string): Promise<void> {
    const cfg = this.config();
    if (cfg.url === '') {
      throw new Error(`PublishPage: keine Publish-URL verfügbar (${cfg.reason}).`);
    }
    this.currentPath = contentPath;
    await this.page.goto(`${cfg.url}${contentPath}.html`, { waitUntil: 'networkidle' });
    // Grundgerüst muss da sein, bevor ein Screenshot sinnvoll ist.
    await expect(this.page.locator('body')).toBeVisible({ timeout: 20_000 });
    // Hover-Artefakte aus dem Screenshot halten.
    await this.page.mouse.move(-1, -1);
    await this.freezeCarousels();
  }
}
