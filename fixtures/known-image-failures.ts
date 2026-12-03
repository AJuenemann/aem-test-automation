/**
 * Bekannte Bildabruf-Fehler vom eigenen Server („Bild-Referenz“): Diese Abrufe zählen in den Bildvergleichen nicht als Fehler.
 *
 * Stand 03.12.2026, TEST im Vorher-Stand (52 Publish-Seiten, Chromium): Kein einziger Bildabruf vom eigenen Server schlug fehl.
 * Der einzige Fehler war ein YouTube-Vorschaubild auf einem fremden Server (zählt ohnehin nicht). Die Liste ist deshalb leer.
 *
 * Einen Eintrag nur mit Begründung und Datum ergänzen, wenn ein Fehler vor dem Upgrade schon bestand und nicht zur Migration gehört.
 */
export interface KnownImageFailure {
  /** Regulärer Ausdruck gegen den Pfad des Abrufs (ohne Host und Abfrage). */
  pathPattern: string;
  /** Nur auf Seiten, deren Pfad dies enthält (leer: überall). */
  page?: string;
  /** Nur bei diesem Status (0 = abgebrochen; leer: jeder). */
  status?: number;
  reason: string;
}

export const KNOWN_IMAGE_FAILURES: KnownImageFailure[] = [];
