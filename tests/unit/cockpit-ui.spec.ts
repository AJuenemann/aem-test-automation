import { test, expect, type Page } from '@playwright/test';
import { servePublic, listenMock, closeMock } from './mock-cockpit.js';
import { createServer, type Server } from 'node:http';

/**
 * Browser-Tests des neuen Cockpits gegen einen kleinen lokalen Server: er liefert
 * cockpit/public aus und beantwortet /api/* mit festen Daten. Kein AEM, kein Login,
 * kein echter Lauf. Gelöscht oder gestartet wird nichts auf einer Umgebung.
 */

const ENVS = [
  { id: 'dev', label: 'DEV (Entwicklung)', env: 'dev', baseUrl: 'https://dev.example' },
  { id: 'test', label: 'TEST (primär)', env: 'test', baseUrl: 'https://test.example' },
];

const mkTest = (title: string, extra: Record<string, unknown> = {}) =>
  ({ title, file: 'basics/a.spec.ts', line: 1, projects: ['chromium'], tags: ['level1'], ...extra });

const CATALOG = {
  groups: [
    {
      label: 'Smoketest', description: 'Umgebung bereit?',
      files: [{ label: 'Smoke', file: 'smoke.spec.ts', tests: [mkTest('Login geht', { file: 'smoke.spec.ts', line: 3, projects: ['smoke'] })] }],
    },
    {
      label: 'Integrationstest', description: 'Zusammenspiel',
      files: [{
        label: 'LDAP', file: 'integration/ldap.spec.ts',
        tests: [mkTest('LDAP-Import', { file: 'integration/ldap.spec.ts', line: 5, tags: ['integration', 'env:test'] })],
      }],
    },
    {
      label: 'Unit', description: 'ohne Browser',
      files: [{ label: 'Pfad-Guard', file: 'unit/guard.spec.ts', tests: [mkTest('Guard blockiert', { file: 'unit/guard.spec.ts', line: 2, projects: ['unit'], tags: ['unit'] })] }],
    },
  ],
};

const RUN = {
  id: '11111111-1111-4111-8111-111111111111', status: 'failed', startedAt: new Date().toISOString(),
  environment: 'DEV (Entwicklung)', sizeBytes: 2048, summary: { passed: 2, failed: 1, skipped: 0, flaky: 0, total: 3 },
  settings: { headed: false, slowMo: 0, repeatEach: 1, workers: 1, smokeGate: false, updateSnapshots: false },
  originalRequest: { tests: [{ file: 'smoke.spec.ts', line: 3, title: 'Login geht' }] },
};
const REPORT = {
  summary: { passed: 2, failed: 1, skipped: 0, flaky: 0, total: 3, durationMs: 4200 },
  rows: [
    { level: 'smoke', title: 'login geht', file: 'smoke.spec.ts', line: 3, project: 'smoke', status: 'passed', durationMs: 900, attachments: [] },
    { level: 'smoke', title: 'seite laden', file: 'smoke.spec.ts', line: 7, project: 'smoke', status: 'failed', durationMs: 3000, retryCount: 1,
      errorSummary: 'Timeout beim Laden', errorDetail: 'Zeile 1\nZeile 2', analysisKey: 'smoke.spec.ts|seite laden|smoke|', attachments: [{ name: 'screenshot', url: '/files/x.png' }] },
    { level: 'smoke', title: 'ende', file: 'smoke.spec.ts', line: 11, project: 'smoke', status: 'passed', durationMs: 300, attachments: [] },
  ],
};

// Das Cockpit wählt ihre Sprache nach der Browser-Sprache. Diese Tests prüfen deutsche Texte.
test.use({ locale: 'de-DE' });

let server: Server;
let base = '';
let posts: string[] = [];
// Körper der Lauf-Anforderungen (POST /api/run) und die Firefox-Kategorie im Katalog.
let runBodies: Array<Record<string, unknown>> = [];
let ffOn = false;
const FF_GROUP = {
  tag: 'firefox', label: 'Firefox', description: 'Zweite Browser-Engine',
  files: [{ label: 'Smoke', file: 'smoke.spec.ts', tests: [mkTest('Login geht', { file: 'smoke.spec.ts', line: 3, projects: ['firefox'], tags: ['firefox'] })] }],
};
const catalogNow = () => (ffOn ? { groups: [...CATALOG.groups, FF_GROUP] } : CATALOG);
let serverStartId = 'srv-1';
// Laufender Lauf: der Stream bleibt offen, bis der Test ihn beendet.
const ACTIVE = { ...RUN, id: '22222222-2222-4222-8222-222222222222', status: 'running', summary: undefined,
  startedAt: new Date(Date.now() + 60_000).toISOString() };
let activeOn = false;
// Eigene Historie für die Neustart-Tests (null = nur RUN); Berichte liefert der Mock für jede dieser Kennungen.
let runsOverride: Array<Record<string, unknown>> | null = null;
let activeStream: import('node:http').ServerResponse | null = null;
// Eigener Bericht für den Lauf RUN (null = REPORT).
let reportOverride: unknown = null;

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://x');
    const json = (data: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (req.method === 'POST') {
      posts.push(url.pathname);
      if (url.pathname === '/api/run') {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        try { runBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf-8'))); } catch { /* kein JSON */ }
      }
    }
    const rep = /^\/api\/run\/([^/]+)\/report$/.exec(url.pathname);
    if (rep && runsOverride?.some((r) => r.id === rep[1])) return json(REPORT);
    switch (url.pathname) {
      case '/api/tests': return json(catalogNow());
      case '/api/environments': return json({ environments: ENVS, serverStartId });
      case '/api/runs':
        return json({ runs: [...(activeOn ? [ACTIVE] : []), ...(runsOverride ?? [RUN])], totalSizeBytes: 2048 });
      case '/api/status':
        return json(activeOn ? { activeRunId: ACTIVE.id, environment: ACTIVE.environment, startedAt: ACTIVE.startedAt } : {});
      case `/api/run/${ACTIVE.id}/report`:
        return json({ summary: { passed: 1, failed: 0, skipped: 0, flaky: 0, total: 1, durationMs: 100 }, rows: [REPORT.rows[0]] });
      case `/api/run/${ACTIVE.id}/stream`:
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        res.write('event: log\ndata: "Aktiv…\\n"\n\n');
        activeStream = res;
        return;
      case '/api/preview': return json({ preview: 'npx playwright test' });
      case '/api/baselines': return json({ environments: [], entries: [] });
      case '/api/cleanup/list':
        return json({ playgrounds: ['/content/fhgtest'], environments: [{ id: 'dev', label: 'DEV', pages: ['level1-x-20261119-101010-abcd'], warnings: [] }] });
      case `/api/run/${RUN.id}/report`: return json(reportOverride ?? REPORT);
      case '/api/run': return json({ id: RUN.id }); // POST: Lauf starten
      case `/api/run/${RUN.id}/stream`:
        // Kurzer Lauf: eine Logzeile, dann „fertig".
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        res.write('event: log\ndata: "Lauf…\\n"\n\n');
        res.end('event: done\ndata: {"status":"failed"}\n\n');
        return;
      default: return servePublic(res, url.pathname);
    }
  });
  base = await listenMock(server);
});
test.afterAll(() => closeMock(server));
// Der Auto-Sprung zur Fehleranalyse ist standardmäßig an. Die übrigen Tests bleiben in „Ergebnisse“; die Tests zum Sprung schalten ihn wieder an.
test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem('aem-cockpit-auto-analysis', 'off')); });
test.beforeEach(() => { posts = []; runBodies = []; ffOn = false; serverStartId = 'srv-1'; activeOn = false; runsOverride = null; reportOverride = null; activeStream?.end(); activeStream = null; });

// Startseite ist der Assistent; diese Tests beginnen im Reiter „Testlauf“.
async function open(page: Page, hash = '#/testlauf') {
  await page.goto(`${base}/${hash}`);
  // Katalog ist geladen (auch wenn ein anderer Reiter sichtbar ist).
  await expect(page.locator('.cat-group')).toHaveCount(catalogNow().groups.length);
}

/** Test per Haken wählen (Kategorie aufklappen, dann Test anhaken). */
async function selectTest(page: Page, group: string, name: RegExp) {
  const g = page.locator('.cat-group', { hasText: group });
  if ((await g.getAttribute('open')) === null) await g.locator('.cat-head').click();
  await g.getByRole('checkbox', { name }).check();
}
const chooseEnv = (page: Page, name: string) => page.locator('#env-cards .choice', { hasText: name }).click();
const step = (page: Page, n: number) => page.locator(`#steps .step[data-step="${n}"]`);

test.describe('Cockpit (neu): Testlauf', { tag: '@unit' }, () => {
  test('Start braucht Test und Umgebung, die Start-Leiste nennt, was fehlt', async ({ page }) => {
    await open(page);
    await expect(page.locator('#run')).toBeDisabled();
    await expect(page.locator('#sb-count')).toHaveText('Noch nichts ausgewählt');
    await expect(page.locator('#count-1')).toBeHidden();
    await selectTest(page, 'Smoketest', /Login geht/);
    await expect(page.locator('#sb-count')).toHaveText('1 Test gewählt');
    await expect(page.locator('#count-1')).toHaveText('1 Test gewählt');
    await expect(page.locator('#sb-detail')).toHaveText('Wähle in Schritt 2 eine Umgebung.');
    await expect(page.locator('#run')).toBeDisabled();
    await page.getByRole('button', { name: 'Umgebung wählen' }).click();
    await chooseEnv(page, 'DEV');
    await expect(page.locator('#run')).toBeEnabled();
    await expect(page.locator('#sb-count')).toHaveText('1 Test bereit');
    await expect(page.locator('#sum-1')).toHaveText('1 Test in 1 Bereich');
  });

  test('Umgebung: nach dem Start keine vorgewählt, Reload behält die Wahl, Neustart des Dienstes nicht', async ({ page }) => {
    await open(page);
    await expect(page.locator('#env-cards .choice[aria-pressed="true"]')).toHaveCount(0);
    await expect(page.locator('#sum-2')).toHaveText('Nicht gewählt');
    await selectTest(page, 'Smoketest', /Login geht/);
    await page.getByRole('button', { name: 'Umgebung wählen' }).click();
    await chooseEnv(page, 'TEST');
    await expect(page.locator('#sum-2')).toHaveText('TEST');
    // Reload mit demselben Dienst: „zuletzt verwendet" gilt.
    await page.reload();
    await expect(page.locator('.cat-group')).toHaveCount(catalogNow().groups.length);
    await expect(page.locator('#sum-2')).toHaveText('TEST');
    // Neustart des Dienstes (neue Start-Kennung): wieder keine Umgebung.
    serverStartId = 'srv-2';
    await page.reload();
    await expect(page.locator('.cat-group')).toHaveCount(catalogNow().groups.length);
    await expect(page.locator('#sum-2')).toHaveText('Nicht gewählt');
    // Nach der ersten Wahl gilt wieder „zuletzt verwendet".
    await selectTest(page, 'Smoketest', /Login geht/);
    await page.getByRole('button', { name: 'Umgebung wählen' }).click();
    await chooseEnv(page, 'DEV');
    await page.reload();
    await expect(page.locator('.cat-group')).toHaveCount(catalogNow().groups.length);
    await expect(page.locator('#sum-2')).toHaveText('DEV');
  });

  test('Assistent: ohne Test geht es nicht weiter, ohne Umgebung nicht zu Schritt 3', async ({ page }) => {
    await open(page);
    const next1 = page.getByRole('button', { name: 'Weiter: Umgebung' });
    await expect(next1).toBeDisabled();
    await expect(page.locator('#hint-next-1')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Umgebung wählen' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Ausführung festlegen' })).toBeDisabled();

    await selectTest(page, 'Smoketest', /Login geht/);
    await expect(next1).toBeEnabled();
    await expect(page.locator('#hint-next-1')).toBeHidden();
    await next1.click();
    await expect(step(page, 2)).toHaveAttribute('data-open', 'true');
    // Schritt 3 braucht zusätzlich eine Umgebung.
    await expect(page.getByRole('button', { name: 'Weiter: Ausführung' })).toBeDisabled();
    await expect(page.locator('#hint-next-2')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ausführung festlegen' })).toBeDisabled();
    await chooseEnv(page, 'DEV');
    await page.getByRole('button', { name: 'Weiter: Ausführung' }).click();
    await expect(step(page, 3)).toHaveAttribute('data-open', 'true');

    // Auswahl leeren: der Assistent springt auf Schritt 1 zurück, die Folgeschritte sind gesperrt.
    await page.getByRole('button', { name: 'Tests auswählen' }).click();
    await page.locator('#reset-selection').click();
    await expect(step(page, 1)).toHaveAttribute('data-open', 'true');
    await expect(page.getByRole('button', { name: 'Umgebung wählen' })).toBeDisabled();
  });

  test('Assistent: nach einem beendeten Lauf steht der Testlauf wieder auf Schritt 1', async ({ page }) => {
    await open(page);
    await selectTest(page, 'Smoketest', /Login geht/);
    await page.getByRole('button', { name: 'Umgebung wählen' }).click();
    await chooseEnv(page, 'DEV');
    await page.getByRole('button', { name: 'Ausführung festlegen' }).click();
    await expect(step(page, 3)).toHaveAttribute('data-open', 'true');
    await page.locator('#run').click();
    await expect(page).toHaveURL(/#\/ergebnisse$/);
    await expect(page.locator('#res-title')).toHaveText('1 von 3 Tests fehlgeschlagen');
    await page.getByRole('tab', { name: 'Testlauf' }).click();
    await expect(step(page, 1)).toHaveAttribute('data-open', 'true');
    await expect(step(page, 3)).toHaveAttribute('data-open', 'false');
    // Auswahl und Umgebung bleiben für einen Wiederholungslauf erhalten.
    await expect(page.locator('#sb-count')).toHaveText('1 Test bereit');
    await expect(page.locator('#sum-2')).toHaveText('DEV');
  });

  test('Alle Schritte: keine Sperre, die Start-Leiste bleibt gesperrt', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Alle Schritte' }).click();
    await expect(page.locator('#steps .step[data-open="true"]')).toHaveCount(3);
    await expect(page.getByRole('button', { name: 'Umgebung wählen' })).toBeEnabled();
    await expect(page.locator('#run')).toBeDisabled();
  });

  test('Schritte: Häkchen erst, wenn der Schritt gesehen wurde (nicht schon wegen der Vorbelegung)', async ({ page }) => {
    await open(page);
    await selectTest(page, 'Smoketest', /Login geht/);
    await expect(step(page, 2)).toHaveAttribute('data-done', 'false');
    await expect(step(page, 3)).toHaveAttribute('data-done', 'false');
    await page.getByRole('button', { name: 'Umgebung wählen' }).click();
    await chooseEnv(page, 'DEV');
    await page.getByRole('button', { name: 'Ausführung festlegen' }).click();
    await expect(step(page, 2)).toHaveAttribute('data-done', 'true');
    await expect(step(page, 2)).toHaveAttribute('data-open', 'false');
    await page.getByRole('button', { name: 'Tests auswählen' }).click();
    await expect(step(page, 3)).toHaveAttribute('data-done', 'true'); // gesehen, jetzt geschlossen
    await expect(step(page, 3)).toHaveAttribute('data-open', 'false');
  });

  test('Schritte: „Alle Schritte" und zurück zum Assistenten hakt Schritt 3 nicht ab', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Alle Schritte' }).click();
    await expect(page.locator('#steps .step[data-open="true"]')).toHaveCount(3);
    await page.getByRole('button', { name: 'Assistent' }).click();
    await expect(step(page, 1)).toHaveAttribute('data-open', 'true');
    await expect(step(page, 2)).toHaveAttribute('data-done', 'false');
    await expect(step(page, 3)).toHaveAttribute('data-done', 'false');
  });

  test('Schritte: genau ein Schritt offen, „Alle Schritte" öffnet alle', async ({ page }) => {
    await open(page);
    const open_ = page.locator('#steps .step[data-open="true"]');
    await expect(open_).toHaveCount(1);
    await selectTest(page, 'Smoketest', /Login geht/);
    await page.getByRole('button', { name: 'Umgebung wählen' }).click();
    await expect(open_).toHaveCount(1);
    await expect(step(page, 2)).toHaveAttribute('data-open', 'true');
    await page.getByRole('button', { name: 'Alle Schritte' }).click();
    await expect(open_).toHaveCount(3);
  });

  test('Schrittmodus: Standard ist „Assistent", die letzte Wahl bleibt nach Reload', async ({ page }) => {
    await open(page);
    const steps = page.locator('#steps .step[data-open="true"]');
    await expect(page.getByRole('button', { name: 'Assistent' })).toHaveAttribute('aria-pressed', 'true');
    await expect(steps).toHaveCount(1);
    await page.getByRole('button', { name: 'Alle Schritte' }).click();
    await expect(steps).toHaveCount(3);
    await page.reload();
    await expect(page.locator('.cat-group')).toHaveCount(catalogNow().groups.length);
    await expect(page.getByRole('button', { name: 'Alle Schritte' })).toHaveAttribute('aria-pressed', 'true');
    await expect(steps).toHaveCount(3);
    await page.getByRole('button', { name: 'Assistent' }).click();
    await page.reload();
    await expect(page.locator('.cat-group')).toHaveCount(catalogNow().groups.length);
    await expect(steps).toHaveCount(1);
  });

  test('Zurücksetzen: leert Auswahl und Suchfeld und klappt die Kategorien zu', async ({ page }) => {
    await open(page);
    const reset = page.locator('#reset-selection');
    await expect(reset).toBeHidden();
    await selectTest(page, 'Smoketest', /Login geht/);
    await page.locator('#catalog-search').fill('login');
    await expect(reset).toBeVisible();
    await reset.click();
    await expect(page.locator('#catalog-search')).toHaveValue('');
    await expect(page.locator('#sb-count')).toHaveText('Noch nichts ausgewählt');
    await expect(page.locator('.cat-group[open]')).toHaveCount(0);
    await expect(page.locator('.cat-group')).toHaveCount(catalogNow().groups.length);
    await expect(reset).toBeHidden();
  });

  test('Umgebung: Test mit env-Tag wird beim Wechsel in eine andere Umgebung entfernt und gemeldet', async ({ page }) => {
    await open(page);
    // Ohne Umgebung ist der Test wählbar; unter TEST bleibt er, unter DEV fällt er heraus.
    await selectTest(page, 'Integrationstest', /LDAP-Import/);
    await page.getByRole('button', { name: 'Umgebung wählen' }).click();
    await chooseEnv(page, 'TEST');
    await expect(page.locator('#sb-count')).toHaveText('1 Test bereit');
    await chooseEnv(page, 'DEV');
    await expect(page.locator('#toast')).toContainText('nicht verfügbar');
    await expect(page.locator('#sb-count')).toHaveText('Noch nichts ausgewählt');
    // Die Auswahl ist leer: der Assistent springt zu Schritt 1, der Test ist dort gesperrt.
    await expect(step(page, 1)).toHaveAttribute('data-open', 'true');
    await expect(page.locator('.cat-group', { hasText: 'Integrationstest' }).getByRole('checkbox', { name: /LDAP-Import/ })).toBeDisabled();
  });

  test('Nur Unit-Tests: „Sichtbar" ist gesperrt', async ({ page }) => {
    await open(page);
    await selectTest(page, 'Unit', /Guard blockiert/);
    await page.getByRole('button', { name: 'Umgebung wählen' }).click();
    await chooseEnv(page, 'DEV');
    await page.getByRole('button', { name: 'Ausführung festlegen' }).click();
    await expect(page.locator('[data-mode="headed"]')).toBeDisabled();
    await expect(page.locator('[data-mode="headless"]')).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('Cockpit (neu): Shell, Theme, Ergebnisse, Einstellungen', { tag: '@unit' }, () => {
  test('Reiter: Hash-Routing, Reload behält den Reiter, Pfeiltasten wechseln', async ({ page }) => {
    await open(page);
    await page.getByRole('tab', { name: 'Ergebnisse' }).click();
    await expect(page).toHaveURL(/#\/ergebnisse$/);
    await expect(page.locator('#tab-ergebnisse')).toBeVisible();
    await page.reload();
    await expect(page.locator('#tab-ergebnisse')).toBeVisible();
    await page.getByRole('tab', { name: 'Ergebnisse' }).focus();
    await page.keyboard.press('Home');
    // Erster Reiter ist der Assistent.
    await expect(page.locator('#tab-assistent')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#tab-testlauf')).toBeVisible();
  });

  test('Theme: Wahl in den Einstellungen wechselt und wird nach Reload wiederhergestellt', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await open(page, '#/einstellungen');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.locator('input[name="pref-theme"][value="dark"]').check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('Theme: ohne eigene Wahl folgt die Oberfläche dem System', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('Ergebnisse: früherer Lauf zeigt Kernaussage, Fehlschlag zuerst, Filter wirkt', async ({ page }) => {
    await open(page, '#/ergebnisse');
    await expect(page.locator('#res-empty')).toBeVisible();
    // Die Historie nennt den Bereich und die Kernaussage statt Dateinamen.
    const entry = page.locator('.run-entry').first();
    await expect(entry.locator('.run-sel')).toContainText('Smoketest');
    await expect(entry.locator('.run-sub')).toContainText('1 von 3 Tests fehlgeschlagen');
    await entry.click();
    await expect(page.locator('#res-title')).toHaveText('1 von 3 Tests fehlgeschlagen');
    const rows = page.locator('.trow');
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText('Seite laden');
    await expect(rows.first()).toHaveClass(/st-failed/);
    await expect(page.locator('.err-summary')).toHaveText('Timeout beim Laden');
    await page.getByRole('button', { name: /^Fehlgeschlagen/ }).click();
    await expect(rows).toHaveCount(1);
    await page.getByRole('button', { name: /^Fehlgeschlagen/ }).click();
    await expect(rows).toHaveCount(3);
  });

  test('Ergebnisse: Fehlschlag zeigt nur Kurzmeldung und Link zum Test in der Fehleranalyse, keine Details', async ({ page }) => {
    await open(page, '#/ergebnisse');
    await page.locator('.run-entry').first().click();
    const failed = page.locator('.trow.st-failed');
    await expect(failed).toHaveCount(1);
    await expect(failed.locator('.err-summary')).toHaveText('Timeout beim Laden');
    await expect(failed.locator('.err-detail, .artifacts, summary, details')).toHaveCount(0);
    const link = failed.getByRole('link', { name: 'In der Analyse ansehen' });
    await expect(link).toHaveAttribute('href', `#/ergebnisse/analyse/${RUN.id}?test=${encodeURIComponent('smoke.spec.ts|seite laden|smoke|')}`);
    // Bestandene Tests bleiben aufklappbar wie bisher.
    await expect(page.locator('.trow.st-passed details, details.trow.st-passed').first()).toBeAttached();
  });

  test('Ergebnisse: Button startet nur die gefilterten Tests, bei „Alle" ist er verborgen', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Alle Schritte' }).click();
    await chooseEnv(page, 'DEV');
    await page.getByRole('tab', { name: 'Ergebnisse' }).click();
    await page.locator('.run-entry').first().click();
    const btn = page.locator('#res-rerun-filtered');
    await expect(page.locator('.trow')).toHaveCount(3);
    await expect(btn).toBeHidden();
    await page.getByRole('button', { name: /^Fehlgeschlagen/ }).click();
    await expect(btn).toHaveText('1 fehlgeschlagenen Test erneut starten');
    await page.getByRole('button', { name: /^Bestanden/ }).click();
    await expect(btn).toHaveText('2 bestandene Tests erneut starten');
    await page.getByRole('button', { name: /^Fehlgeschlagen/ }).click();
    await btn.click();
    await expect.poll(() => runBodies.length).toBe(1);
    expect(runBodies[0]).toMatchObject({
      tests: [{ file: 'smoke.spec.ts', line: 7, title: 'seite laden' }],
      projects: ['smoke'],
      environment: { env: 'dev' },
    });
  });

  test('Ergebnisse: früheren Lauf ansehen, während ein Lauf läuft, der aktive Lauf bleibt sichtbar', async ({ page }) => {
    activeOn = true;
    await open(page, '#/ergebnisse');
    await expect(page.locator('#res-title')).toHaveText('Tests laufen…');
    await expect(page.locator('#run-pill')).toBeVisible();
    await expect.poll(() => activeStream !== null).toBe(true);
    // Die Historie zeigt den laufenden Lauf.
    await expect(page.locator('.run-entry')).toHaveCount(2);

    await page.locator('.run-entry').nth(1).click();
    await expect(page.locator('#res-title')).toHaveText('1 von 3 Tests fehlgeschlagen');
    await expect(page.locator('#run-pill')).toBeVisible();
    const back = page.getByRole('button', { name: 'Zum aktiven Lauf' });
    await expect(back).toBeVisible();
    await back.click();
    await expect(page.locator('#res-title')).toHaveText('Tests laufen…');
    await expect(page.locator('#log')).toContainText('Aktiv…');

    // Lauf endet, während ein früherer Lauf angezeigt wird: die Ansicht bleibt, die Historie aktualisiert sich.
    await page.locator('.run-entry').nth(1).click();
    await expect(page.locator('#res-title')).toHaveText('1 von 3 Tests fehlgeschlagen');
    activeOn = false;
    activeStream!.end('event: done\ndata: {"status":"passed"}\n\n');
    activeStream = null;
    await expect(page.locator('#run-pill')).toBeHidden();
    await expect(page.locator('#res-notice')).toBeHidden();
    await expect(page.locator('#res-title')).toHaveText('1 von 3 Tests fehlgeschlagen');
    await expect(page.locator('.trow')).toHaveCount(3);
    await expect(page.locator('.run-entry')).toHaveCount(1);
  });

  test('Ergebnisse: Live-Stand zählt mit, der erste Fehlschlag färbt die Kopfzeile, das Log bleibt zu', async ({ page }) => {
    activeOn = true;
    await open(page, '#/ergebnisse');
    await expect.poll(() => activeStream !== null).toBe(true);
    const send = (text: string) => activeStream!.write(`event: log\ndata: ${JSON.stringify(text)}\n\n`);
    const line = (n: number) => `[${n}/3] [unit] › tests/unit/a.spec.ts:${n}:3 › Suite › Test ${n} @unit`;
    const head = page.locator('#res-head');

    // Vor dem ersten Test: Live-Karte da, Log zu, nur ein Balken (der der Karte).
    await expect(page.locator('#res-live')).toBeVisible();
    await expect(page.locator('#live-summary')).toHaveText('Lauf startet …');
    await expect(page.locator('#res-log')).not.toHaveAttribute('open', '');
    await expect(page.locator('#res-progress')).toBeHidden();

    send(`Running 3 tests using 1 worker\n${line(1)}  ✓ 1.0s\n${line(2)}`);
    await expect(page.locator('#live-summary')).toHaveText('1 von 3 Tests fertig');
    await expect(page.locator('#live-counts')).toContainText('1 bestanden');
    await expect(page.locator('#live-current')).toContainText('Test 2');
    await expect(page.locator('#live-list li')).toHaveCount(2);
    await expect(page.locator('#live-bar')).toHaveAttribute('value', '1');
    await expect(page.locator('#res-title')).toHaveText('Tests laufen…');
    await expect(head).toHaveAttribute('data-status', 'running');

    // Erster Fehlschlag: Kopfzeile rot mit Text, Fehlerzähler hervorgehoben, der Fehlschlag steht oben.
    send(`  ✘ 2.0s\n${line(3)}`);
    await expect(page.locator('#res-title')).toHaveText('Tests laufen, mit Fehlern');
    await expect(head).toHaveAttribute('data-status', 'running-failing');
    await expect(page.locator('#live-counts .is-failing')).toHaveText('1 fehlgeschlagen');
    await expect(page.locator('#live-list li').first()).toContainText('Test 2');
    await expect(page.locator('#live-list li').first()).toContainText('fehlgeschlagen');
    await expect(page.locator('#run-pill')).toBeVisible();
    await expect(page.locator('#res-cancel')).toBeVisible();
    await expect(page.locator('#res-log')).not.toHaveAttribute('open', '');

    // Ende: Live-Karte weg, die Ergebnisliste übernimmt.
    activeOn = false;
    activeStream!.end('event: done\ndata: {"status":"passed"}\n\n');
    activeStream = null;
    await expect(page.locator('#res-live')).toBeHidden();
    await expect(page.locator('.trow')).toHaveCount(1);
    await expect(page.locator('#res-title')).not.toHaveText(/Tests laufen/);
  });

  test('Ergebnisse: Fehlschlag mit anstehender Wiederholung ist noch kein Fehler', async ({ page }) => {
    activeOn = true;
    await open(page, '#/ergebnisse');
    await expect.poll(() => activeStream !== null).toBe(true);
    const send = (text: string) => activeStream!.write(`event: log\ndata: ${JSON.stringify(text)}\n\n`);
    const line = (n: number, rest = '') => `[${n}/2] [unit] › tests/unit/a.spec.ts:${n}:3 › Suite › Test ${n} @unit${rest}`;
    const head = page.locator('#res-head');

    // Erster Versuch scheitert, der Reporter kündigt die Wiederholung an.
    send(`Running 2 tests using 1 worker\n${line(1)}  ✓ 1.0s\n${line(2)}  ✘ Timeout 30.0s\n    Wiederholung folgt\n    Error: Timeout\n`);
    await expect(page.locator('#live-summary')).toHaveText('1 von 2 Tests fertig');
    await expect(page.locator('#live-list li').first()).toContainText('wird wiederholt');
    await expect(page.locator('#res-title')).toHaveText('Tests laufen…');
    await expect(head).toHaveAttribute('data-status', 'running');
    await expect(page.locator('#live-counts .is-failing')).toHaveCount(0);

    // Während der Wiederholung bleibt es dabei, nach dem grünen Ergebnis steht der Test unter „bestanden“.
    send(line(2, ' (Wiederholung 1)'));
    await expect(page.locator('#live-current')).toContainText('Test 2');
    await expect(page.locator('#res-title')).toHaveText('Tests laufen…');
    send('  ✓ 42.0s\n');
    await expect(page.locator('#live-summary')).toHaveText('2 von 2 Tests fertig');
    await expect(page.locator('#live-counts')).toContainText('2 bestanden');
    await expect(page.locator('#live-counts .is-failing')).toHaveCount(0);
    await expect(head).toHaveAttribute('data-status', 'running');
  });

  test('Ergebnisse: instabiler Test zeigt Fehler des ersten Versuchs mit Screenshot und Trace, aber ohne Fehler-Kontext', async ({ page }) => {
    reportOverride = {
      summary: { passed: 1, failed: 0, skipped: 0, flaky: 1, total: 1, durationMs: 42000 },
      rows: [{
        level: 'regression', title: 'globale suche', file: 'regression/a.spec.ts', project: 'chromium', status: 'passed', flaky: true, retryCount: 1, durationMs: 42000,
        errorFromRetry: true, errorSummary: 'page.goto: net::ERR_TIMED_OUT', errorDetail: 'page.goto: net::ERR_TIMED_OUT\nCall log',
        attachments: [
          { name: 'screenshot', url: '/files/x.png' }, { name: 'trace', url: '/files/t.zip' }, { name: 'error-context', url: '/files/runs/e/error-context.md' },
        ],
      }],
    };
    await open(page, '#/ergebnisse');
    await page.locator('.run-entry').click();
    const row = page.locator('.trow');
    await expect(row).toHaveCount(1);
    await row.locator('summary').click();
    await expect(row).toContainText('Fehler im fehlgeschlagenen Versuch');
    await expect(row).toContainText('page.goto: net::ERR_TIMED_OUT');
    await expect(row.getByRole('link', { name: 'Screenshot' })).toBeVisible();
    await expect(row.getByRole('link', { name: 'Trace' })).toBeVisible();
    await expect(row.getByRole('link', { name: /Fehler-Kontext/ })).toHaveCount(0);
  });

  test('Ergebnisse: Verbindungsverlust klappt das Log auf', async ({ page }) => {
    activeOn = true;
    await open(page, '#/ergebnisse');
    await expect.poll(() => activeStream !== null).toBe(true);
    await expect(page.locator('#res-log')).not.toHaveAttribute('open', '');
    activeOn = false;
    activeStream!.end();
    activeStream = null;
    await expect(page.locator('#res-notice')).toBeVisible();
    await expect(page.locator('#res-log')).toHaveAttribute('open', '');
    await expect(page.locator('#res-live')).toBeHidden();
  });

  test('Firefox: eigene Kategorie, nicht mit anderen Tests mischbar, „Alle auswählen" nimmt sie nicht mit', async ({ page }) => {
    ffOn = true;
    await open(page);
    await page.getByRole('button', { name: 'Alle Schritte' }).click();
    await chooseEnv(page, 'DEV');
    // „Alle auswählen" lässt die Firefox-Tests aus: auf DEV 2 Tests (Smoketest, Unit; der Integrationstest läuft nur auf TEST), nicht 3.
    await page.locator('#select-all').click();
    await expect(page.locator('#sb-count')).toHaveText('2 Tests bereit');
    await page.locator('#select-none').click();
    // Firefox allein: startbar, läuft nur im Projekt firefox.
    await selectTest(page, 'Firefox', /Login geht/);
    await expect(page.locator('#sb-count')).toHaveText('1 Test bereit');
    await expect(page.locator('#run')).toBeEnabled();
    // Gemischt mit einem Chrome-Test: gesperrt, mit Begründung. Beide gleichnamigen Tests lassen sich getrennt wählen.
    await selectTest(page, 'Smoketest', /Login geht/);
    await expect(page.locator('#sb-count')).toHaveText('2 Tests gewählt');
    await expect(page.locator('#run')).toBeDisabled();
    await expect(page.locator('#sb-detail')).toContainText('nicht in einem Lauf mischen');
    await page.locator('.cat-group', { hasText: 'Smoketest' }).getByRole('checkbox', { name: /Login geht/ }).uncheck();
    await expect(page.locator('#run')).toBeEnabled();
    await page.locator('#run').click();
    await expect(page).toHaveURL(/#\/ergebnisse$/);
    expect(runBodies).toHaveLength(1);
    expect(runBodies[0].projects).toEqual(['firefox']);
  });

  test('Baselines einer anderen Umgebung: Beschriftung folgt der Umgebung, schließt „Baselines aktualisieren" aus', async ({ page }) => {
    await open(page);
    await selectTest(page, 'Smoketest', /Login geht/);
    await page.getByRole('button', { name: 'Alle Schritte' }).click();
    const box = page.locator('#baseline-other');
    await page.locator('.more summary').click();
    // Ohne Umgebung gibt es nichts zu vergleichen.
    await expect(box).toBeDisabled();
    await expect(page.locator('#baseline-other-label')).toHaveText('Bildvergleiche gegen die Baselines einer anderen Umgebung');
    await chooseEnv(page, 'DEV');
    await expect(page.locator('#baseline-other-label')).toHaveText('Bildvergleiche gegen die Baselines von TEST');
    await chooseEnv(page, 'TEST');
    await expect(page.locator('#baseline-other-label')).toHaveText('Bildvergleiche gegen die Baselines von DEV');
    await chooseEnv(page, 'DEV');
    await page.locator('#update-snapshots').check();
    // Vergleich einschalten schaltet „Baselines aktualisieren" aus und sperrt es: Es wird nie geschrieben.
    await box.check();
    await expect(page.locator('#update-snapshots')).not.toBeChecked();
    await expect(page.locator('#update-snapshots')).toBeDisabled();
    await expect(page.locator('#sb-detail')).toContainText('Baselines von TEST');
    await page.locator('#run').click();
    await expect(page).toHaveURL(/#\/ergebnisse$/);
    expect(runBodies[0].baselineFrom).toBe('test');
    expect(runBodies[0].updateSnapshots).toBe(false);
    // Die Wahl bleibt nach dem Neuladen erhalten.
    await page.reload();
    await page.getByRole('tab', { name: 'Testlauf' }).click();
    await page.getByRole('button', { name: 'Alle Schritte' }).click();
    await page.locator('.more summary').click();
    await expect(box).toBeChecked();
  });

  test('Ergebnisse: Löschen verlangt Bestätigung, Abbrechen sendet nichts', async ({ page }) => {
    await open(page, '#/ergebnisse');
    await page.locator('.run-entry .run-cb').first().check();
    await page.locator('#runs-delete').click();
    await expect(page.locator('#confirm-dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(page.locator('#confirm-dialog')).toBeHidden();
    expect(posts).not.toContain('/api/runs/delete');
  });

  test('Werkzeuge: UI-Mode hat eine eigene Umgebungswahl, das Cockpit übernimmt sie nicht', async ({ page }) => {
    await open(page, '#/testlauf');
    await selectTest(page, 'Smoketest', /Login geht/);
    await page.getByRole('button', { name: 'Umgebung wählen' }).click();
    await chooseEnv(page, 'DEV');
    await page.getByRole('link', { name: 'Einstellungen' }).click();

    // Trotz DEV im Cockpit ist nichts vorgewählt, der Button ist gesperrt.
    await expect(page.getByRole('radio', { name: 'DEV' })).not.toBeChecked();
    await expect(page.getByRole('radio', { name: 'TEST' })).not.toBeChecked();
    await expect(page.locator('#open-uimode')).toBeDisabled();

    // TEST geht nur an den UI-Mode.
    await page.getByRole('radio', { name: 'TEST' }).check();
    await expect(page.locator('#open-uimode')).toBeEnabled();
    await page.locator('#open-uimode').click();
    await expect.poll(() => runBodies.length).toBe(1);
    expect(runBodies[0]).toMatchObject({ uiMode: true, environment: { env: 'test' } });

    // Im Testlauf bleibt DEV gewählt.
    await page.getByRole('tab', { name: 'Testlauf' }).click();
    await expect(page.locator('#env-cards .choice[aria-pressed="true"]')).toHaveText(/DEV/);
  });

  test('Werkzeuge: Aufräum-Suche listet Testseiten, Löschen fragt erst nach', async ({ page }) => {
    await open(page, '#/einstellungen');
    await page.locator('#cleanup-scan').click();
    await expect(page.locator('.cleanup-cb')).toHaveCount(1);
    await page.locator('#cleanup-delete').click();
    await expect(page.locator('#confirm-dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Abbrechen' }).click();
    expect(posts).not.toContain('/api/cleanup/delete');
  });
});

// --- Neustart nutzt Umgebung und Einstellungen des Originals (Spec rerun-uses-original-environment) ---
const SET = (o: Record<string, unknown> = {}) =>
  ({ headed: false, slowMo: 0, repeatEach: 1, workers: 1, smokeGate: false, updateSnapshots: false, ...o });
const mkRun = (n: number, o: Record<string, unknown> = {}) => ({
  ...RUN,
  id: `aaaaaaaa-0000-4000-8000-00000000000${n}`,
  startedAt: new Date(Date.now() - n * 60_000).toISOString(),
  environment: ENVS[0].label, environmentId: 'dev', settings: SET(),
  originalRequest: { tests: [{ file: 'smoke.spec.ts', line: 3, title: 'Login geht' }], projects: ['smoke'] },
  ...o,
});
const rerunBtn = (page: Page) => page.locator('#runs-rerun');
async function checkRuns(page: Page, ...runs: Array<{ id: unknown }>) {
  for (const r of runs) await page.locator(`.run-cb[data-id="${r.id}"]`).check();
}
/** Schritt 2 auf TEST stellen und „Baselines aktualisieren" einschalten (Gegenprobe: die Oberfläche darf nie durchschlagen). */
async function dirtyUi(page: Page) {
  await selectTest(page, 'Smoketest', /Login geht/);
  await page.getByRole('button', { name: 'Alle Schritte' }).click();
  await chooseEnv(page, 'TEST');
  await page.locator('.more summary').click();
  await page.locator('#update-snapshots').check();
  await page.getByRole('tab', { name: 'Ergebnisse' }).click();
}
async function openFiltered(page: Page) {
  await page.locator('.run-entry').first().click();
  await expect(page.locator('.trow')).toHaveCount(3);
  await page.getByRole('button', { name: /^Fehlgeschlagen/ }).click();
  return page.locator('#res-rerun-filtered');
}

test.describe('Cockpit: Auto-Sprung zur Fehleranalyse', { tag: '@unit' }, () => {
  /** Lauf mit Fehlschlag über „Testlauf“ starten (der Mock beendet ihn sofort als fehlgeschlagen). */
  async function startFailingRun(page: Page) {
    await open(page);
    await selectTest(page, 'Smoketest', /Login geht/);
    await page.getByRole('button', { name: 'Umgebung wählen' }).click();
    await chooseEnv(page, 'DEV');
    await page.getByRole('button', { name: 'Ausführung festlegen' }).click();
    await page.locator('#run').click();
  }

  test('Schalter an: nach dem Lauf mit Fehlschlag öffnet die Fehleranalyse, ohne KI-Aufruf', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('aem-cockpit-auto-analysis', 'on'));
    await startFailingRun(page);
    await expect(page).toHaveURL(new RegExp(`#/ergebnisse/analyse/${RUN.id}$`));
    await expect(page.locator('#res-analysis')).toBeVisible();
    await expect(page.locator('#ana-intro')).toBeVisible();
    expect(posts).toEqual(['/api/run']); // nur der Start des Laufs, nichts an eine KI
    // Zurück zu den Ergebnissen: bleibt dort, springt nicht erneut.
    await page.getByRole('link', { name: 'Zurück zu den Ergebnissen' }).click();
    await expect(page).toHaveURL(/#\/ergebnisse$/);
    await expect(page.locator('#res-title')).toHaveText('1 von 3 Tests fehlgeschlagen');
  });

  test('Schalter aus: der Lauf bleibt in „Ergebnisse“', async ({ page }) => {
    await startFailingRun(page);
    await expect(page.locator('#res-title')).toHaveText('1 von 3 Tests fehlgeschlagen');
    await expect(page).toHaveURL(/#\/ergebnisse$/);
    await expect(page.locator('#res-analysis')).toBeHidden();
  });

  test('Einen früheren Lauf öffnen springt nie zur Analyse', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('aem-cockpit-auto-analysis', 'on'));
    await open(page, '#/ergebnisse');
    await page.locator('.run-entry').first().click();
    await expect(page.locator('#res-title')).toHaveText('1 von 3 Tests fehlgeschlagen');
    await expect(page).toHaveURL(/#\/ergebnisse$/);
  });

  test('Einstellungen: Schalter steht standardmäßig an und wirkt sofort', async ({ page }) => {
    await page.addInitScript(() => localStorage.removeItem('aem-cockpit-auto-analysis'));
    await open(page, '#/einstellungen');
    const box = page.getByRole('checkbox', { name: 'Bei Fehlschlägen automatisch die Fehleranalyse öffnen' });
    await expect(box).toBeChecked();
    await box.uncheck();
    expect(await page.evaluate(() => localStorage.getItem('aem-cockpit-auto-analysis'))).toBe('off');
    await box.check();
    expect(await page.evaluate(() => localStorage.getItem('aem-cockpit-auto-analysis'))).toBe('on');
  });
});

test.describe('Cockpit: Neu starten nutzt das Original (Frühere Läufe)', { tag: '@unit' }, () => {
  test('ohne Umgebungswahl startet der Lauf auf der Umgebung des Originals', async ({ page }) => {
    const run = mkRun(1);
    runsOverride = [run];
    await open(page, '#/ergebnisse');
    await checkRuns(page, run);
    await rerunBtn(page).click();
    await expect.poll(() => runBodies.length).toBe(1);
    expect(runBodies[0]).toMatchObject({ environment: { env: 'dev' } });
    // Nach dem Start ist die Auswahl in der Historie aufgehoben.
    await expect(page.locator(`.run-cb[data-id="${run.id}"]`)).not.toBeChecked();
    await expect(rerunBtn(page)).toBeDisabled();
  });

  test('andere UI-Umgebung, Modus und „Baselines aktualisieren" schlagen nicht durch', async ({ page }) => {
    const run = mkRun(1, { settings: SET({ updateSnapshots: true }) });
    runsOverride = [run];
    await open(page);
    await dirtyUi(page);
    await checkRuns(page, run);
    await rerunBtn(page).click();
    await expect.poll(() => runBodies.length).toBe(1);
    expect(runBodies[0]).toMatchObject({ environment: { env: 'dev' }, headed: false, slowMo: 0, smokeGate: false, updateSnapshots: false });
  });

  test('Modus, Tempo, Smoketest und Baselines einer anderen Umgebung stammen vom Original', async ({ page }) => {
    const run = mkRun(1, { settings: SET({ headed: true, slowMo: 1000, smokeGate: true, baselineFrom: 'test' }) });
    runsOverride = [run];
    await open(page, '#/ergebnisse');
    await checkRuns(page, run);
    await rerunBtn(page).click();
    await expect.poll(() => runBodies.length).toBe(1);
    expect(runBodies[0]).toMatchObject({ headed: true, slowMo: 1000, smokeGate: true, baselineFrom: 'test', updateSnapshots: false });
  });

  test('Läufe auf DEV und TEST: gesperrt mit Grund, kein Start', async ({ page }) => {
    const a = mkRun(1);
    const b = mkRun(2, { environment: ENVS[1].label, environmentId: 'test' });
    runsOverride = [a, b];
    await open(page, '#/ergebnisse');
    await checkRuns(page, a, b);
    await expect(rerunBtn(page)).toBeDisabled();
    await expect(rerunBtn(page)).toHaveAttribute('title', /unterschiedliche Umgebungen bzw\. Einstellungen/);
    expect(runBodies).toHaveLength(0);
  });

  test('Lauf mit und Lauf ohne Einstellungen: gesperrt mit Grund', async ({ page }) => {
    const a = mkRun(1);
    const b = mkRun(2, { settings: undefined });
    runsOverride = [a, b];
    await open(page, '#/ergebnisse');
    await checkRuns(page, a, b);
    await expect(rerunBtn(page)).toBeDisabled();
    await expect(rerunBtn(page)).toHaveAttribute('title', /teils aus Läufen ohne gespeicherte Einstellungen/);
  });

  test('Läufe ohne Einstellungen (einzeln und mehrere): gesperrt mit Grund', async ({ page }) => {
    const a = mkRun(1, { settings: undefined });
    const b = mkRun(2, { settings: undefined });
    runsOverride = [a, b];
    await open(page, '#/ergebnisse');
    await checkRuns(page, a);
    await expect(rerunBtn(page)).toBeDisabled();
    await expect(rerunBtn(page)).toHaveAttribute('title', /keine Einstellungen gespeichert/);
    await checkRuns(page, b);
    await expect(rerunBtn(page)).toBeDisabled();
    expect(runBodies).toHaveLength(0);
  });

  test('Umgebung nicht auflösbar: gesperrt, nie die UI-Umgebung', async ({ page }) => {
    const run = mkRun(1, { environment: 'GELÖSCHT (alt)', environmentId: undefined });
    runsOverride = [run];
    await open(page);
    await dirtyUi(page);
    await checkRuns(page, run);
    await expect(rerunBtn(page)).toBeDisabled();
    expect(runBodies).toHaveLength(0);
  });
});

test.describe('Cockpit: Gefilterte Tests erneut starten nutzt das Original', { tag: '@unit' }, () => {
  test('ohne Umgebungswahl: Original-Umgebung und -Einstellungen, gefilterte Tests', async ({ page }) => {
    runsOverride = [mkRun(1, { settings: SET({ headed: true, slowMo: 1000, baselineFrom: 'test' }) })];
    await open(page, '#/ergebnisse');
    const btn = await openFiltered(page);
    await btn.click();
    await expect.poll(() => runBodies.length).toBe(1);
    expect(runBodies[0]).toMatchObject({
      environment: { env: 'dev' }, headed: true, slowMo: 1000, baselineFrom: 'test', updateSnapshots: false,
      tests: [{ file: 'smoke.spec.ts', line: 7, title: 'seite laden' }], projects: ['smoke'],
    });
  });

  test('andere UI-Umgebung und „Baselines aktualisieren" schlagen nicht durch', async ({ page }) => {
    runsOverride = [mkRun(1)];
    await open(page);
    await dirtyUi(page);
    const btn = await openFiltered(page);
    await btn.click();
    await expect.poll(() => runBodies.length).toBe(1);
    expect(runBodies[0]).toMatchObject({ environment: { env: 'dev' }, updateSnapshots: false });
  });

  test('Lauf ohne Einstellungen: gesperrt mit Grund im title', async ({ page }) => {
    runsOverride = [mkRun(1, { settings: undefined })];
    await open(page, '#/ergebnisse');
    const btn = await openFiltered(page);
    await expect(btn).toBeDisabled();
    await expect(btn).toHaveAttribute('title', /keine Einstellungen gespeichert/);
  });

  test('Lauf mit unbekannter Umgebung: gesperrt mit Grund im title', async ({ page }) => {
    runsOverride = [mkRun(1, { environment: 'GELÖSCHT (alt)', environmentId: undefined })];
    await open(page, '#/ergebnisse');
    const btn = await openFiltered(page);
    await expect(btn).toBeDisabled();
    await expect(btn).toHaveAttribute('title', /ohne ermittelbare Umgebung/);
  });
});

// --- Erhalt: bestehendes Verhalten, das der Fix nicht ändern darf (auf ungeändertem Code beobachtet) ---
test.describe('Cockpit: Neustart-Fix lässt anderes unberührt', { tag: '@unit' }, () => {
  test('Testlauf ohne Umgebung bleibt gesperrt, mit Umgebung gelten die UI-Werte inklusive „Baselines aktualisieren"', async ({ page }) => {
    await open(page);
    await selectTest(page, 'Smoketest', /Login geht/);
    await expect(page.locator('#run')).toBeDisabled();
    await expect(page.locator('#sb-detail')).toHaveText('Wähle in Schritt 2 eine Umgebung.');
    await page.getByRole('button', { name: 'Alle Schritte' }).click();
    await chooseEnv(page, 'TEST');
    await page.locator('.more summary').click();
    await page.locator('#update-snapshots').check();
    await page.locator('#run').click();
    await expect.poll(() => runBodies.length).toBe(1);
    expect(runBodies[0]).toMatchObject({ environment: { env: 'test' }, updateSnapshots: true });
  });

  test('gleiche Läufe: Tests ohne Duplikate, Projekte vereint, grep nur bei genau einem; Läufe ohne Auswahl werden übersprungen', async ({ page }) => {
    const t1 = { file: 'smoke.spec.ts', line: 3, title: 'Login geht' };
    const t2 = { file: 'smoke.spec.ts', line: 7, title: 'seite laden' };
    const a = mkRun(1, { originalRequest: { tests: [t1], projects: ['smoke'], grep: 'Login' } });
    const b = mkRun(2, { originalRequest: { tests: [t1, t2], projects: ['smoke', 'chromium'] } });
    const c = mkRun(3, { originalRequest: {} });
    runsOverride = [a, b, c];
    await open(page);
    await page.getByRole('button', { name: 'Alle Schritte' }).click();
    await chooseEnv(page, 'DEV');
    await page.getByRole('tab', { name: 'Ergebnisse' }).click();
    await checkRuns(page, a, b, c);
    await expect(rerunBtn(page)).toHaveText('Neu starten (2)');
    await expect(rerunBtn(page)).toHaveAttribute('title', /1 Lauf ohne gespeicherte Testauswahl/);
    await rerunBtn(page).click();
    await expect.poll(() => runBodies.length).toBe(1);
    expect(runBodies[0].tests).toEqual([t1, t2]);
    expect(runBodies[0].projects).toEqual(['smoke', 'chromium']);
    expect(runBodies[0].grep).toBe('Login');
  });

  test('gefilterter Neustart: Sperre bei aktivem Lauf, Button nur bei aktivem Filter', async ({ page }) => {
    activeOn = true;
    runsOverride = [mkRun(1)];
    await open(page, '#/ergebnisse');
    await page.locator('.run-entry').nth(1).click();
    await expect(page.locator('.trow')).toHaveCount(3);
    await expect(page.locator('#res-rerun-filtered')).toBeHidden();
    await page.getByRole('button', { name: /^Fehlgeschlagen/ }).click();
    await expect(page.locator('#res-rerun-filtered')).toBeDisabled();
    await expect(page.locator('#res-rerun-filtered')).toHaveAttribute('title', 'Es läuft bereits ein Lauf.');
  });
});
