import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import { VISUAL_TOLERANCE } from './fixtures/visual-tolerance.js';

// Die Konfiguration selbst validiert die Env NICHT hart: so laufen
// `--list`/`--help` und das credential-freie `unit`-Projekt ohne AEM-Zugang.
// Die eigentliche Validierung (mit klarer MissingEnvError) passiert in
// `tests/auth.setup.ts`, das als Dependency jedes AEM-Laufs ausgeführt wird.
function resolveBaseUrl(): string {
  const raw = process.env.AEM_BASE_URL?.trim();
  return raw ? raw.replace(/\/+$/, '') : 'http://localhost';
}

// Umgebungsname für die Snapshot-Trennung (test | dev | legacy).
const envName = process.env.AEM_ENV?.trim().toLowerCase() || 'test';

// Baselines einer anderen Umgebung als Vergleich (BASELINE_FROM=test|dev|legacy), z. B. DEV nach dem Upgrade gegen den
// Vorher-Stand von TEST. Nur lesen: Mit Update-Flag bricht der Start ab, sonst überschriebe der Lauf die fremden Baselines.
const baselineFrom = (process.env.BASELINE_FROM ?? '').trim().toLowerCase();
if (baselineFrom && !['dev', 'test', 'legacy'].includes(baselineFrom)) {
  throw new Error(`Ungültiger Wert für BASELINE_FROM: "${baselineFrom}". Erlaubt sind: dev | test | legacy.`);
}
const baselineEnv = baselineFrom || envName;
const argv = process.argv;
const updatesSnapshots = argv.some((a, i) =>
  a === '-u' || (a === '--update-snapshots' ? argv[i + 1] !== 'none' : /^--update-snapshots=(?!none$)/.test(a)));
if (baselineEnv !== envName && updatesSnapshots) {
  throw new Error(`BASELINE_FROM=${baselineFrom} ist nur zum Vergleichen. Mit Update-Flag würden die Baselines von ${baselineFrom.toUpperCase()} überschrieben.`);
}

// Optionale Verlangsamung (ms pro Aktion) für den sichtbaren Lauf, damit man
// im Headed-Modus mitverfolgen kann, was passiert. 0 = aus. Wird von der
// Cockpit über PWA_SLOWMO gesetzt; hat ohne --headed kaum sichtbaren Effekt.
const slowMo = Math.max(0, Number(process.env.PWA_SLOWMO) || 0);

// Smoketest als Vorstufe (Gate) für `chromium`. Standard an (npm test, CI).
// SMOKE_GATE=0 schaltet ihn ab: Dann laufen nur die ausgewählten Tests plus
// Login. Abhängigkeiten laufen in Playwright sonst immer vollständig mit,
// auch bei Datei-/Grep-Filter. Das Cockpit setzt den Wert über ihren Schalter.
const smokeGate = process.env.SMOKE_GATE !== '0';

// Firefox-Bildvergleiche nur mit vorhandenem Vorher-Stand dieser Umgebung (sonst „snapshot doesn't exist").
// FIREFOX_BASELINES=1 erzwingt sie zum erstmaligen Erfassen (nur vor dem Upgrade, mit --update-snapshots=missing).
// Das Projekt läuft nur auf Wunsch (FIREFOX=1 oder --project=firefox): Firefox startet aus Kiro nicht (27.11.2026),
// ein Gesamtlauf würde sonst wegen des Browsers rot.
const withFirefox = process.env.FIREFOX === '1' || process.argv.some((a) => a.includes('firefox'));
// Die Worker-Prozesse laden die Config erneut, aber ohne die Kommandozeile des Hauptprozesses. Ohne diese Zeile fehlt
// ihnen das Projekt („Project firefox not found in the worker process", 30.11.2026). Sie erben die Umgebung.
if (withFirefox) process.env.FIREFOX = '1';
const firefoxBaselines =
  process.env.FIREFOX_BASELINES === '1' || fs.existsSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'tests', '__snapshots__', baselineEnv, 'firefox'));
// Wie oben: Der Worker soll dieselbe Testliste sehen, auch wenn der Lauf den Ordner erst anlegt.
if (firefoxBaselines) process.env.FIREFOX_BASELINES = '1';

// Der UI-Mode hakt ohne gespeicherte Wahl nur das erste Projekt der Config an (Playwright 1.65), hier also `unit`
// oder `setup` mit nur einem Test (30.11.2026). Im UI-Mode steht `chromium` deshalb vorn. Worker wie oben über die Umgebung.
const uiMode = process.env.PW_UI_MODE === '1' || process.argv.includes('--ui');
if (uiMode) process.env.PW_UI_MODE = '1';

export default defineConfig({
  testDir: './tests',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 1,
  // Seriell: die UI-Tests teilen sich eine Author-Instanz; paralleler Zugriff
  // macht die ohnehin UI-abhängigen Flows flaky. Bewusst auch lokal workers=1.
  workers: 1,

  // Globaler Test-Timeout: 90s statt der Playwright-Standard-30s. Die AEM-UI-
  // Flows sind mehrstufig (Konsole/Editor, networkidle, zustandsbasierte
  // Waits) und unter Last träge -> 30s reichen nicht verlässlich (real bis
  // ~53s beobachtet). Einzelne lange Flows erhöhen zusätzlich per
  // test.setTimeout. Unit-Tests (schnell) stört der höhere Default nicht.
  timeout: 90_000,

  // Reporter: HTML-Report + knappe Liste im Terminal.
  reporter: [['html', { open: 'never' }], ['list']],

  // Baselines pro logischer Umgebung trennen, damit der Vorher-/Nachher-
  // Vergleich (alt vs. neu) nicht kollidiert. Beispiel-Ergebnis:
  //   tests/__snapshots__/test/tests/basics/visual-regression.spec.ts/rendered-page-chromium.png
  snapshotPathTemplate:
    '{testDir}/__snapshots__/' + baselineEnv + '/{testFilePath}/{arg}{ext}',

  // Nie still Baselines schreiben (04.12.2026): Playwrights Standard `missing` legte eine fehlende Baseline aus der aktuellen
  // Aufnahme an. Nach dem Upgrade wurde so der Nach-Stand zum „Vorher-Stand“ (DEV, link/teasermixed/teaseroverview, 01.12. und
  // 04.12.2026). Fehlt eine Baseline, ist der Test jetzt rot. Schreiben nur ausdrücklich: --update-snapshots=… (Cockpit
  // „Baselines aktualisieren“, npm run baseline:visual / baseline:firefox / update-snapshots).
  updateSnapshots: 'none',

  use: {
    baseURL: resolveBaseUrl(),
    // Sichtbaren Lauf optional verlangsamen (PWA_SLOWMO ms pro Aktion).
    launchOptions: { slowMo },
    // Diagnose-Hilfen: Trace/Screenshot/Video bei Fehlern.
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    // AEM-TLS kann in TEST/DEV mit internen Zertifikaten laufen.
    ignoreHTTPSErrors: true,
    actionTimeout: 15_000,
    // AEM-Author kann unter Last träge antworten; großzügiger Navigations-
    // Timeout vermeidet Flakes beim Seitenaufbau.
    navigationTimeout: 60_000,
  },

  expect: {
    // Toleranz für die visuelle Regression. Font-/Icon-Anti-Aliasing erzeugt
    // auch ohne echte Änderung Sub-Pixel-Rauschen an Kanten (real beobachtet:
    // ~1100 Pixel = 0,01 der Fläche, rein an Textkanten). maxDiffPixels 100 war
    // dafür zu streng. maxDiffPixelRatio begrenzt relativ zur Bildgröße, sodass
    // echte Layout-/Inhaltsänderungen (viele zusammenhängende Pixel) weiterhin
    // auffallen.
    toHaveScreenshot: { ...VISUAL_TOLERANCE },
  },

  projects: [
    // 0) Unit-nahe Tests ohne AEM/Login (z.B. Pfad-Guard).
    {
      name: 'unit',
      testDir: './tests/unit',
    },
    // 1) Setup: einmaliger Login, speichert storageState.
    {
      name: 'setup',
      testMatch: /.*\.setup\.ts/,
    },
    // 2) Smoketest als Vorstufe (Gate): schlägt er fehl, überspringt Playwright
    //    das Projekt chromium komplett (Umgebung kaputt -> keine Folgefehler).
    //    Nur bei aktivem Gate (siehe SMOKE_GATE oben).
    {
      name: 'smoke',
      testMatch: /[\\/]tests[\\/]smoke\.spec\.ts$/,
      use: {
        ...devices['Desktop Chrome'],
        storageState: 'playwright/.auth/user.json',
      },
      dependencies: ['setup'],
    },
    // 3) Funktionale/visuelle Tests, nutzen den gespeicherten Login.
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        storageState: 'playwright/.auth/user.json',
      },
      dependencies: smokeGate ? ['smoke'] : ['setup'],
      // Weder Setup, Smoke noch Unit-Tests hier erneut ausführen.
      testIgnore: [/.*\.setup\.ts/, /tests\/unit\//, /[\\/]tests[\\/]smoke\.spec\.ts$/],
    },
    // 4) Zweiter Browser (MAN-03, 27.11.2026): Firefox hat eine eigene Engine (Gecko). Nur lesende Prüfungen:
    //    Smoketest (Redaktionsoberfläche lädt) und Bildvergleiche auf Publish. Eigene Baselines unter
    //    __snapshots__/<env>/firefox/, die Chrome-Baselines bleiben unberührt. Die Bildvergleiche laufen nur, wenn
    //    für die Umgebung Firefox-Baselines existieren (Vorher-Stand nur auf TEST, DEV war beim Erfassen im Upgrade).
    ...(withFirefox ? [
      {
        name: 'firefox',
        use: {
          ...devices['Desktop Firefox'],
          storageState: 'playwright/.auth/user.json',
        },
        dependencies: smokeGate ? ['smoke'] : ['setup'],
        snapshotPathTemplate: '{testDir}/__snapshots__/' + baselineEnv + '/firefox/{testFilePath}/{arg}{ext}',
        testMatch: [
          /[\\/]tests[\\/]smoke\.spec\.ts$/,
          ...(firefoxBaselines
            ? [/components[\\/]visual-publish\.spec\.ts$/, /regression[\\/]real-pages-visual\.spec\.ts$/, /regression[\\/]error-pages\.spec\.ts$/]
            : []),
        ],
      },
    ] : []),
  ].sort((a, b) => Number(uiMode && b.name === 'chromium') - Number(uiMode && a.name === 'chromium')),
});
