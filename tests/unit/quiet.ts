import type { Page } from '@playwright/test';

/**
 * Ruhezeit für Prüfungen auf „es passiert nichts mehr“ (z. B. keine zweite Auswertung, kein weiteres Fenster).
 * Dafür gibt es kein Ereignis, auf das man warten könnte. Immer direkt vor einem `expect`, das den Ruhezustand prüft,
 * nie, um auf etwas zu warten, das passieren soll (dort zustandsbasiert mit `expect`/`expect.poll` warten).
 */
export const quiet = (page: Page, ms = 300): Promise<void> => page.waitForTimeout(ms);
