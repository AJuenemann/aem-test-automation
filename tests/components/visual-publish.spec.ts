import path from 'node:path';
import { test, expect } from '../../fixtures/test-fixtures.js';
import { titleEn, describeEn } from '../../fixtures/titles.js';
import { ALL_COMPONENTS, samplePagePath } from '../../fixtures/samples-components.js';
import { VISUAL_TOLERANCE } from '../../fixtures/visual-tolerance.js';
import { expectPageMatchesWithDynamicPart } from '../../fixtures/dynamic-region.js';

/**
 * Visuelle Regression der gerenderten Komponenten-Beispielseiten auf der
 * PUBLISH-Instanz (JET-Antwort: visuelle Regression nur für Publish relevant).
 *
 * Zweck: Vorher-/Nachher-Vergleich über die Migration. Die Baselines werden
 * JETZT (vor der Migration) als Vorher-Stand erzeugt:
 *   AEM_ENV=<umgebung> AEM_PUBLISH_URL=<publish> npm run update-snapshots -- tests/components/visual-publish.spec.ts
 * Baselines sind pro AEM_ENV getrennt (snapshotPathTemplate).
 *
 * Ist keine Publish-URL verfügbar, überspringt sich der Test sauber (kein
 * Funktionsfehler). Siehe config/env.ts (resolvePublishConfig).
 *
 * Datengetrieben über die priorisierte Komponentenliste. Task 3 pilotierte dies
 * mit Section; Task 8 rollt es über alle priorisierten Komponenten aus (bereits
 * hier abgedeckt, da die Liste iteriert wird).
 */
// Wiederverwendung der bestehenden Screenshot-Masking-CSS (tests/basics).
const stylePath = path.join(import.meta.dirname, '..', 'basics', 'screenshot.css');

test.describe('Komponenten: Visuelle Regression (Publish)', { tag: ['@level2-components', '@visual'], annotation: describeEn('Components: visual regression (publish)') }, () => {
  for (const c of ALL_COMPONENTS.filter((x) => x.visual !== false)) {
    // shortcut: nur die Wall trägt den neuen Titelaufbau (Art der Prüfung vorn), weil WALL-1 sonst verwechselbar ist; die übrigen 34 bleiben, bis das Testteam alle umstellt.
    const wall = c.key === 'socialwall';
    const title = wall ? `${c.label} (Bildvergleich): sieht aus wie vorher` : `Gerenderte Seite "${c.label}" entspricht Baseline`;
    const enTitle = wall ? `${c.label} (image comparison): looks as before` : `Rendered page "${c.label}" matches baseline`;
    test(title, titleEn(enTitle), async ({ publishPage }, testInfo) => {
      const skipReason = publishPage.unavailableReason();
      test.skip(skipReason !== null, skipReason ?? '');

      await publishPage.openRendered(samplePagePath(c));

      publishPage.expectNoFailedImages();
      if (c.dynamic) {
        await expectPageMatchesWithDynamicPart(publishPage.page, testInfo, `${c.key}.png`, c.dynamic, stylePath, { maxPixels: VISUAL_TOLERANCE.maxDiffPixels, threshold: VISUAL_TOLERANCE.threshold });
      } else {
        await expect(publishPage.page).toHaveScreenshot(`${c.key}.png`, {
          fullPage: true,
          stylePath,
        });
      }
    });
  }
});
