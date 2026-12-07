import { test, expect, type Page } from '@playwright/test';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  SettingsError, isComplete, mergeSettings, parseSettings, toPublic, type AnalysisSettings, type SettingsPatch,
} from '../../cockpit/settings.js';

/**
 * Browser-Tests der KI-Einrichtung und der KI-Karte der Fehleranalyse. Der Mock-Dienst nutzt die echte
 * Prüfung aus cockpit/settings.ts (mergeSettings), speichert aber nur im Speicher. Kein AEM, kein KI-Dienst.
 */
const PUBLIC = path.resolve(process.cwd(), 'cockpit/public');
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const PRESETS = (JSON.parse(readFileSync(path.resolve(process.cwd(), 'cockpit/analysis/presets.json'), 'utf-8')) as { presets: unknown[] }).presets;

const RUN_ID = '11111111-1111-4111-8111-111111111111';
const DEFAULT_PATH = '/projekt/.env';
const CATALOG = { groups: [{ label: 'Smoketest', description: 'x', files: [{ label: 'Smoke', file: 'smoke.spec.ts', tests: [{ title: 'Login geht', file: 'smoke.spec.ts', line: 3, projects: ['smoke'], tags: ['smoke'] }] }] }] };
const ANALYSIS = {
  failed: 1,
  groups: [{
    classId: 'functional',
    items: [{ key: 'c', title: 'kurssuche', file: 'regression/course.spec.ts', project: 'chromium', suite: '', classId: 'functional', ruleIndex: 6, visual: false, evidence: {}, errorSummary: 'TimeoutError', signature: 'TimeoutError', attachments: {} }],
  }],
};

let server: Server;
let base = '';
let current: AnalysisSettings;
let location: { path: string; isDefault: boolean; fixed: boolean; notIgnored: boolean };
let bodies: { method: string; url: string; body: Record<string, unknown> }[] = [];
let testFails = false;
/** Start-Kennung des Dienstes: Ein neuer Wert simuliert einen Neustart von npm run cockpit. */
let serverStartId = 's';
let saved: Record<string, unknown>[] = [];

const view = () => ({
  location: { ...location, source: location.isDefault ? 'default' : 'pointer', defaultPath: DEFAULT_PATH },
  settings: toPublic(current),
  needsSetup: current.setup === '' && !isComplete(current),
  presets: PRESETS,
});
const readBody = async (req: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString('utf-8');
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
};

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://x');
    const json = (data: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (req.method !== 'GET') bodies.push({ method: req.method ?? '', url: url.pathname, body: await readBody(req) });
    const last = bodies[bodies.length - 1]?.body ?? {};
    switch (url.pathname) {
      case '/api/tests': return json(CATALOG);
      case '/api/environments': return json({ environments: [{ id: 'dev', label: 'DEV', env: 'dev', baseUrl: 'https://dev.example' }], serverStartId });
      case '/api/runs': return json({ runs: [{ id: RUN_ID, status: 'failed', startedAt: new Date().toISOString(), environment: 'DEV', sizeBytes: 1, summary: { passed: 2, failed: 1, skipped: 0, flaky: 0, total: 3 }, originalRequest: {} }], totalSizeBytes: 1 });
      case '/api/status': return json({});
      case '/api/baselines': return json({ environments: [], entries: [] });
      case `/api/run/${RUN_ID}/analysis/saved`: return json({ saved });
      case `/api/run/${RUN_ID}/analysis`: return json({ ...ANALYSIS, saved });
      case `/api/run/${RUN_ID}/analysis/ai`: {
        const entry = { id: `e${saved.length + 1}`, createdAt: new Date().toISOString(), lang: 'de', provider: 'anthropic', preset: 'anthropic', service: 'Anthropic (Claude API)', model: 'modell-x', images: 0, failed: 1, groups: { functional: 1 }, text: '## Einschätzung\n\n- **Netz**: wahrscheinlich\n  - prüfen: VPN' };
        saved = [entry, ...saved];
        return json({ entry });
      }
      case '/api/settings/analysis/test':
        return testFails ? json({ error: 'Der Dienst antwortet mit HTTP 401.', code: 'analysis.ai.http', params: { status: '401', message: 'ungültiger Schlüssel' } }, 502) : json({ answer: 'OK' });
      case '/api/settings/analysis':
        if (req.method === 'PUT') {
          try {
            const patch = last as SettingsPatch & { location?: { path: string | null } };
            current = mergeSettings(current, patch);
            if (patch.location) {
              location = patch.location.path === null ? { ...location, path: DEFAULT_PATH, isDefault: true } : { ...location, path: patch.location.path, isDefault: false };
            }
          } catch (err) {
            if (err instanceof SettingsError) return json({ error: err.message, code: err.code, params: err.params }, 400);
            throw err;
          }
        }
        return json(view());
      default: {
        const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        const abs = path.resolve(PUBLIC, rel);
        if (!abs.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
        try {
          const body = await fs.readFile(abs);
          res.writeHead(200, { 'content-type': MIME[path.extname(abs)] || 'application/octet-stream' });
          return res.end(body);
        } catch { res.writeHead(404); return res.end(); }
      }
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});
test.afterAll(() => new Promise<void>((r) => server.close(() => r())));
test.beforeEach(() => {
  current = parseSettings('');
  location = { path: DEFAULT_PATH, isDefault: true, fixed: false, notIgnored: false };
  bodies = [];
  testFails = false;
  saved = [];
  serverStartId = 's';
});

const dialog = (page: Page) => page.locator('#ai-setup-dialog');
// Startseite ist der Assistent; diese Tests beginnen im Reiter „Testlauf“.
async function open(page: Page, hash = '#/testlauf') {
  await page.goto(`${base}/${hash}`);
  await expect(page.locator('.cat-group')).toHaveCount(1);
}
/** Dialog über die Einstellungsseite öffnen (ohne den Erststart-Dialog). */
async function openFromTools(page: Page) {
  if (current.setup === '') current = mergeSettings(current, { setup: 'skipped' }); // sonst öffnet sich der Erststart-Dialog
  await open(page, '#/einstellungen');
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  await expect(dialog(page)).toBeVisible();
}
const choose = (page: Page, label: string) => dialog(page).getByLabel('Dienst', { exact: true }).selectOption({ label });
const save = (page: Page) => dialog(page).getByRole('button', { name: 'Speichern' }).click();

test.describe('Cockpit: Einrichtung der KI-Analyse', { tag: '@unit' }, () => {
  test.use({ locale: 'de-DE' });

  test('Erster Start: Dialog öffnet von selbst, „Später“ merkt sich das und der Dialog bleibt danach weg', async ({ page }) => {
    await open(page);
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole('heading', { name: 'KI-Analyse einrichten' })).toBeVisible();
    await dialog(page).getByRole('button', { name: 'Später' }).click();
    await expect(dialog(page)).toBeHidden();
    expect(bodies.at(-1)).toMatchObject({ method: 'PUT', body: { setup: 'skipped' } });
    await page.reload();
    await expect(page.locator('.cat-group')).toHaveCount(1);
    await expect(dialog(page)).toBeHidden();
    await page.getByRole('link', { name: 'Einstellungen' }).click();
    await expect(page.locator('#ai-status')).toHaveText('Noch nicht eingerichtet. Die Fehleranalyse arbeitet regelbasiert.');
  });

  test('Online-Dienst: Pflichtangaben werden der Reihe nach verlangt, danach steht der Dienst im Status, der Schlüssel nie im Browser', async ({ page }) => {
    await openFromTools(page);
    await expect(dialog(page).getByRole('button', { name: 'Später' })).toBeHidden(); // nur beim ersten Start
    await choose(page, 'Anthropic (Claude API)');
    await expect(dialog(page).getByLabel('Adresse')).toHaveValue('https://api.anthropic.com');
    await save(page);
    await expect(page.locator('#ai-setup-result')).toHaveText('Bitte einen Schlüssel eintragen.');
    await page.locator('#ai-api-key').fill('sk-ant-geheim-1234567890');
    await save(page);
    await expect(page.locator('#ai-setup-result')).toHaveText('Bitte ein Modell eintragen.');
    await dialog(page).getByLabel('Modell', { exact: true }).fill('modell-x');
    await save(page);
    await expect(page.locator('#ai-setup-result')).toHaveText('Bitte bestätigen, dass die Daten mit KI geteilt werden dürfen.');
    await dialog(page).getByLabel('Intern ist geklärt, dass diese Daten mit KI geteilt werden dürfen.').check();
    await save(page);
    await expect(dialog(page)).toBeHidden();

    const put = bodies.filter((b) => b.method === 'PUT').at(-1)!.body;
    expect(put).toMatchObject({ provider: 'anthropic', preset: 'anthropic', model: 'modell-x', apiKey: 'sk-ant-geheim-1234567890', consent: true, setup: 'done', sendImages: false });
    await expect(page.locator('#ai-status')).toHaveText('Eingerichtet: Anthropic (Claude API) · modell-x');
    // Der Dienst liefert den Schlüssel nie zurück.
    const again = await page.evaluate(async () => (await fetch('/api/settings/analysis')).text());
    expect(again).not.toContain('sk-ant-geheim');
    expect(again).toContain('••••7890');
  });

  test('Erneut öffnen: Werte und Einwilligung bleiben, bei neuer Adresse muss man erneut bestätigen', async ({ page }) => {
    current = mergeSettings(current, { provider: 'anthropic', preset: 'anthropic', apiKey: 'sk-ant-geheim-1234567890', model: 'modell-x', consent: true, setup: 'done' });
    await openFromTools(page);
    await expect(dialog(page).getByLabel('Dienst', { exact: true })).toHaveValue('anthropic');
    await expect(dialog(page).getByLabel('Modell', { exact: true })).toHaveValue('modell-x');
    await expect(dialog(page).getByLabel('Intern ist geklärt, dass diese Daten mit KI geteilt werden dürfen.')).toBeChecked();
    await expect(page.locator('#ai-key-stored')).toHaveText('Gespeichert: ••••7890. Leer lassen, um ihn zu behalten.');
    await dialog(page).getByLabel('Adresse').fill('https://gateway.example.com');
    await expect(dialog(page).getByLabel('Intern ist geklärt, dass diese Daten mit KI geteilt werden dürfen.')).not.toBeChecked();
    await expect(page.locator('#ai-consent-changed')).toBeVisible();
    await save(page);
    // Der Schlüssel gehört zur alten Adresse: Für die neue braucht es einen neuen.
    await expect(page.locator('#ai-setup-result')).toHaveText('Bitte einen Schlüssel eintragen.');
    await page.locator('#ai-api-key').fill('sk-neu-gateway-123456');
    await save(page);
    await expect(page.locator('#ai-setup-result')).toHaveText('Bitte bestätigen, dass die Daten mit KI geteilt werden dürfen.');
    await dialog(page).getByLabel('Intern ist geklärt, dass diese Daten mit KI geteilt werden dürfen.').check();
    await save(page);
    await expect(dialog(page)).toBeHidden();
    const put = bodies.filter((b) => b.method === 'PUT').at(-1)!.body;
    expect(put).toMatchObject({ baseUrl: 'https://gateway.example.com', apiKey: 'sk-neu-gateway-123456', consent: true });
  });

  test('Gleiches Ziel: Schlüsselfeld darf leer bleiben, der gespeicherte Schlüssel wird nicht erneut gesendet', async ({ page }) => {
    current = mergeSettings(current, { provider: 'anthropic', preset: 'anthropic', apiKey: 'sk-ant-geheim-1234567890', model: 'modell-x', consent: true, setup: 'done' });
    await openFromTools(page);
    await dialog(page).getByLabel('Modell', { exact: true }).fill('modell-y');
    await save(page);
    await expect(dialog(page)).toBeHidden();
    const put = bodies.filter((b) => b.method === 'PUT').at(-1)!.body;
    expect(put).not.toHaveProperty('apiKey');
    expect(put).toMatchObject({ model: 'modell-y', consent: true });
    await expect(page.locator('#ai-status')).toHaveText('Eingerichtet: Anthropic (Claude API) · modell-y');
  });

  test('Programm im Terminal: Befehl und Argumente aus der Voreinstellung, Warnhinweis, Bilder standardmäßig aus', async ({ page }) => {
    await openFromTools(page);
    await choose(page, 'Kiro CLI');
    await expect(dialog(page).getByLabel('Befehl')).toHaveValue('kiro-cli');
    await expect(dialog(page).getByLabel('Argumente (eines pro Zeile)')).toHaveValue('chat\n--no-interactive');
    await expect(dialog(page).getByText('Ein Programm mit Schreib- oder Shell-Rechten')).toBeVisible();
    await expect(dialog(page).getByLabel('Screenshots mitsenden (Baseline, Aufnahme, Unterschiede)')).not.toBeChecked();
    await expect(dialog(page).getByLabel('Adresse')).toBeHidden();
    await dialog(page).getByLabel('Intern ist geklärt, dass diese Daten mit KI geteilt werden dürfen.').check();
    await save(page);
    await expect(dialog(page)).toBeHidden();
    const put = bodies.filter((b) => b.method === 'PUT').at(-1)!.body;
    expect(put).toMatchObject({ provider: 'cli', cliCommand: 'kiro-cli', cliArgs: ['chat', '--no-interactive'], sendImages: false, consent: true });
    expect(put).not.toHaveProperty('model');
  });

  test('Programm im Terminal: Screenshots nur bei Voreinstellungen mit Bilddateien (Kiro ja, eigener Befehl nein)', async ({ page }) => {
    await openFromTools(page);
    const images = dialog(page).getByLabel('Screenshots mitsenden (Baseline, Aufnahme, Unterschiede)');
    await choose(page, 'Kiro CLI');
    await expect(page.locator('#ai-images-hint')).toContainText('ganzen Screenshots');
    await images.check();
    await dialog(page).getByLabel('Intern ist geklärt, dass diese Daten mit KI geteilt werden dürfen.').check();
    await save(page);
    await expect(dialog(page)).toBeHidden();
    expect(bodies.filter((b) => b.method === 'PUT').at(-1)!.body).toMatchObject({ provider: 'cli', preset: 'kiro-cli', sendImages: true });

    await openFromTools(page);
    await choose(page, 'Eigener Befehl');
    await expect(images).toBeHidden();
  });

  test('Lokaler Dienst: Schlüssel ist freiwillig; Bilder nur mit eigenem Haken', async ({ page }) => {
    await openFromTools(page);
    await choose(page, 'Ollama (lokal)');
    await expect(page.locator('#ai-key-optional')).toHaveText(' (freiwillig)');
    await dialog(page).getByLabel('Modell', { exact: true }).fill('llama');
    await dialog(page).getByLabel('Screenshots mitsenden (Baseline, Aufnahme, Unterschiede)').check();
    await dialog(page).getByLabel('Intern ist geklärt, dass diese Daten mit KI geteilt werden dürfen.').check();
    await save(page);
    await expect(dialog(page)).toBeHidden();
    expect(bodies.filter((b) => b.method === 'PUT').at(-1)!.body).toMatchObject({ provider: 'openai', baseUrl: 'http://localhost:11434/v1', sendImages: true });
  });

  test('Keine KI: Einwilligung wird widerrufen, der Status nennt die regelbasierte Analyse', async ({ page }) => {
    current = mergeSettings(current, { provider: 'cli', cliCommand: 'x', consent: true, setup: 'done' });
    await openFromTools(page);
    await choose(page, 'Keine KI (nur regelbasierte Analyse)');
    await expect(dialog(page).getByLabel('Befehl')).toBeHidden();
    await save(page);
    await expect(dialog(page)).toBeHidden();
    expect(bodies.filter((b) => b.method === 'PUT').at(-1)!.body).toMatchObject({ provider: '', consent: false, setup: 'done' });
    await expect(page.locator('#ai-status')).toHaveText('Ohne KI: Die Fehleranalyse arbeitet regelbasiert.');
  });

  test('Verbindung testen: zeigt Antwort oder Fehler, speichert dabei nichts', async ({ page }) => {
    await openFromTools(page);
    await dialog(page).getByRole('button', { name: 'Verbindung testen' }).click();
    await expect(page.locator('#ai-setup-result')).toHaveText('Zuerst einen Dienst wählen.');
    await choose(page, 'Kiro CLI');
    await dialog(page).getByRole('button', { name: 'Verbindung testen' }).click();
    await expect(page.locator('#ai-setup-result')).toHaveText('Bitte bestätigen, dass die Daten mit KI geteilt werden dürfen.');
    await dialog(page).getByLabel('Intern ist geklärt, dass diese Daten mit KI geteilt werden dürfen.').check();
    await dialog(page).getByRole('button', { name: 'Verbindung testen' }).click();
    await expect(page.locator('#ai-setup-result')).toHaveText('Die Verbindung steht. Antwort: OK');
    testFails = true;
    await dialog(page).getByRole('button', { name: 'Verbindung testen' }).click();
    await expect(page.locator('#ai-setup-result')).toHaveText('Die Verbindung ist fehlgeschlagen: Der Dienst antwortet mit HTTP 401: ungültiger Schlüssel');
    const tests = bodies.filter((b) => b.url === '/api/settings/analysis/test');
    expect(tests).toHaveLength(2);
    expect(tests[0].body).not.toHaveProperty('setup');
    expect(tests[0].body).not.toHaveProperty('location');
    expect(bodies.filter((b) => b.method === 'PUT')).toHaveLength(0);
  });

  test('Speicherort: Standard mit Pfad, eigener Pfad wird verlangt und gespeichert, Hinweis bei nicht ignorierter Datei', async ({ page }) => {
    location.notIgnored = true;
    await openFromTools(page);
    await expect(dialog(page).getByLabel('Standard: .env im Projekt (/projekt/.env)')).toBeChecked();
    await expect(page.locator('#ai-loc-note')).toContainText('nicht in .gitignore');
    await dialog(page).getByLabel('Eigener Pfad', { exact: true }).check();
    await expect(page.locator('#ai-loc-path')).toBeVisible();
    await save(page);
    await expect(page.locator('#ai-setup-result')).toHaveText('Bitte einen Pfad eintragen.');
    await page.locator('#ai-loc-path').fill('/geheim/ki.env');
    await save(page);
    await expect(dialog(page)).toBeHidden();
    expect(bodies.filter((b) => b.method === 'PUT').at(-1)!.body).toMatchObject({ location: { path: '/geheim/ki.env' } });
    // Zurück auf den Standard
    await page.getByRole('button', { name: 'Bearbeiten' }).click();
    await expect(dialog(page).getByLabel('Eigener Pfad', { exact: true })).toBeChecked();
    await expect(page.locator('#ai-loc-path')).toHaveValue('/geheim/ki.env');
    await dialog(page).getByLabel('Standard: .env im Projekt (/projekt/.env)').check();
    await save(page);
    expect(bodies.filter((b) => b.method === 'PUT').at(-1)!.body).toMatchObject({ location: { path: null } });
  });

  test('Fester Speicherort (COCKPIT_SETTINGS_FILE): Auswahl ist gesperrt und erklärt', async ({ page }) => {
    location = { path: '/fest/ki.env', isDefault: false, fixed: true, notIgnored: false };
    await openFromTools(page);
    await expect(dialog(page).getByLabel('Eigener Pfad', { exact: true })).toBeDisabled();
    await expect(page.locator('#ai-loc-note')).toHaveText('Der Ort ist über COCKPIT_SETTINGS_FILE festgelegt: /fest/ki.env');
  });

  test('Fehler des Dienstes erscheinen im Dialog in der Sprache der Oberfläche', async ({ page }) => {
    await openFromTools(page);
    await choose(page, 'Anthropic (Claude API)');
    await dialog(page).getByLabel('Adresse').fill('http://boese.example.com');
    await page.locator('#ai-api-key').fill('sk-ant-geheim-1234567890');
    await dialog(page).getByLabel('Modell', { exact: true }).fill('m');
    await dialog(page).getByLabel('Intern ist geklärt, dass diese Daten mit KI geteilt werden dürfen.').check();
    await save(page);
    await expect(page.locator('#ai-setup-result')).toHaveText('Die Adresse muss mit https:// beginnen (http nur für den eigenen Rechner).');
    await expect(dialog(page)).toBeVisible();
  });

  test('Abbrechen und Escape speichern nichts', async ({ page }) => {
    await openFromTools(page);
    await choose(page, 'Kiro CLI');
    await dialog(page).getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog(page)).toBeHidden();
    await page.getByRole('button', { name: 'Bearbeiten' }).click();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    expect(bodies.filter((b) => b.method === 'PUT')).toHaveLength(0);
  });
});

test.describe('Cockpit: Einstellungsseite (Zahnrad im Kopf)', { tag: '@unit' }, () => {
  test.use({ locale: 'de-DE' });

  test('Theme: Auswahl wirkt sofort und bleibt nach dem Neuladen, „Wie das System“ folgt dem System', async ({ page }) => {
    current = mergeSettings(current, { setup: 'skipped' });
    await page.emulateMedia({ colorScheme: 'light' });
    await open(page, '#/einstellungen');
    const html = page.locator('html');
    await expect(page.getByLabel('Wie das System').first()).toBeChecked();
    await page.getByLabel('Dunkel', { exact: true }).check();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByLabel('Dunkel', { exact: true })).toBeChecked();
    await page.getByLabel('Hell', { exact: true }).check();
    await expect(html).toHaveAttribute('data-theme', 'light');
    await page.locator('input[name="pref-theme"][value="system"]').check();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html).toHaveAttribute('data-theme', 'dark'); // folgt wieder dem System
  });

  test('Sprache: Wahl gilt auch nach einem Neustart des Dienstes, „Wie das System“ hebt sie auf', async ({ page }) => {
    current = mergeSettings(current, { setup: 'skipped' });
    await open(page, '#/einstellungen');
    await page.locator('input[name="pref-lang"][value="en"]').check();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { name: 'Settings', level: 2 })).toBeVisible();
    await expect(page.locator('#pref-lang-hint')).toContainText('also after the cockpit restarts');
    // Neustart des Dienstes: andere Start-Kennung. Ohne feste Wahl fiele die Sprache auf das System (de) zurück.
    serverStartId = 'srv-neu';
    await page.reload();
    await expect(page.locator('.cat-group')).toHaveCount(1);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.goto(`${base}/#/einstellungen`);
    await page.locator('input[name="pref-lang"][value="system"]').check();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('#pref-lang-hint')).toContainText('auch nach einem Neustart');
    serverStartId = 'srv-dritter';
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de'); // Systemsprache (de-DE)
  });

  test('Standardwerte: „Speichern“ ist nur bei Änderungen aktiv', async ({ page }) => {
    current = mergeSettings(current, { setup: 'skipped' });
    await open(page, '#/einstellungen');
    const save = page.locator('#pref-run-form').getByRole('button', { name: 'Speichern' });
    await expect(save).toBeDisabled();
    await page.locator('#pref-run-fixed').check();
    await expect(save).toBeEnabled();
    await page.locator('#pref-run-last').check(); // zurück zum gespeicherten Stand
    await expect(save).toBeDisabled();
    await page.locator('#pref-run-fixed').check();
    // Tippen zählt sofort, ohne das Feld zu verlassen.
    await page.locator('#pref-run-repeat').fill('2');
    await expect(save).toBeEnabled();
    await save.click();
    await expect(save).toBeDisabled(); // gespeichert = keine offene Änderung
    await page.locator('#pref-run-repeat').fill('3');
    await expect(save).toBeEnabled();
    await page.locator('#pref-run-repeat').fill('2');
    await expect(save).toBeDisabled();
    // Nach dem Neuladen wieder gesperrt.
    await page.reload();
    await expect(page.locator('#pref-run-repeat')).toHaveValue('2');
    await expect(save).toBeDisabled();
  });

  test('Standardwerte: feste Werte gelten im Testlauf und nach dem Neuladen, Baselines aktualisieren startet aus', async ({ page }) => {
    current = mergeSettings(current, { setup: 'skipped' });
    await open(page, '#/testlauf');
    // Vorher zuletzt verwendet: „Baselines aktualisieren“ an, 4 Wiederholungen.
    await page.evaluate(() => localStorage.setItem('aem-cockpit-prefs-v2', JSON.stringify({ mode: 'headless', slowMo: 0, options: { grep: '', repeatEach: 4, updateSnapshots: true, smokeGate: false, baselineOther: false } })));
    await page.goto(`${base}/#/einstellungen`);
    await expect(page.locator('#pref-run-last')).toBeChecked();
    await expect(page.locator('#pref-run-repeat')).toBeDisabled(); // ganzes Fieldset gesperrt
    await page.locator('#pref-run-fixed').check();
    await expect(page.locator('#pref-run-repeat')).toBeEnabled();
    await expect(page.locator('#pref-run-slowmo')).toBeDisabled(); // Tempo nur bei „Sichtbar“
    await page.locator('input[name="pref-run-mode"][value="headed"]').check();
    await expect(page.locator('#pref-run-slowmo')).toBeEnabled();
    await page.locator('#pref-run-slowmo').selectOption('1500');
    await page.locator('#pref-run-repeat').fill('2');
    await page.locator('#pref-run-smoke').check();
    await page.locator('#pref-run-form').getByRole('button', { name: 'Speichern' }).click();
    await expect(page.locator('#toast')).toHaveText('Standardwerte gespeichert und für den nächsten Lauf übernommen.');
    for (let i = 0; i < 2; i++) {
      await page.goto(`${base}/#/testlauf`);
      if (i === 1) await page.reload();
      await expect(page.locator('.cat-group')).toHaveCount(1);
      await expect(page.locator('#repeat-each')).toHaveValue('2');
      await expect(page.locator('#smoke-gate')).toBeChecked();
      await expect(page.locator('#update-snapshots')).not.toBeChecked();
      await expect(page.locator('#mode-cards .choice[data-mode="headed"]')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#slowmo-steps button[data-ms="1500"]')).toHaveAttribute('aria-pressed', 'true');
    }
    // Zurück auf „zuletzt verwendet“: Eine Änderung im Testlauf bleibt dann nach dem Neuladen erhalten.
    await page.goto(`${base}/#/einstellungen`);
    await page.locator('#pref-run-last').check();
    await page.locator('#pref-run-form').getByRole('button', { name: 'Speichern' }).click();
    await page.goto(`${base}/#/testlauf`);
    // Das Feld liegt im zugeklappten Schritt 3: Eingabe wie vom Nutzer, aber ohne den Schritt zu öffnen.
    await page.locator('#repeat-each').evaluate((el: HTMLInputElement) => { el.value = '5'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.reload();
    await expect(page.locator('#repeat-each')).toHaveValue('5');
  });

  test('Zahnrad öffnet die Einstellungen, kein Reiter ist gewählt, die Werkzeuge stehen darin', async ({ page }) => {
    current = mergeSettings(current, { setup: 'skipped' });
    await open(page);
    const gear = page.getByRole('link', { name: 'Einstellungen' });
    await expect(gear.locator('svg use')).toHaveAttribute('href', '#i-gear');
    await gear.click();
    await expect(page).toHaveURL(/#\/einstellungen$/);
    await expect(page.getByRole('heading', { name: 'Einstellungen', level: 2 })).toBeVisible();
    await expect(page).toHaveTitle('Einstellungen · AEM Test-Cockpit');
    await expect(gear).toHaveAttribute('aria-current', 'page');
    for (const name of ['Testlauf', 'Ergebnisse']) await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'false');
    await expect(page.locator('#tab-testlauf')).toBeHidden();
    await expect(page.getByRole('heading', { name: 'KI-Analyse', level: 3 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Werkzeuge', level: 3 })).toBeVisible();
    await expect(page.locator('#cleanup-scan')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Werkzeuge' })).toHaveCount(0);
    await page.getByRole('tab', { name: 'Testlauf' }).click();
    await expect(gear).not.toHaveAttribute('aria-current', 'page');
  });

  test('Übersicht zeigt die gespeicherten Angaben ohne Schlüssel, Widerruf schaltet die KI aus', async ({ page }) => {
    current = mergeSettings(current, { provider: 'anthropic', preset: 'anthropic', apiKey: 'sk-ant-geheim-1234567890', model: 'modell-x', sendImages: true, timeoutSec: 60, consent: true, setup: 'done' });
    await open(page, '#/einstellungen');
    const dl = page.locator('#ai-summary');
    await expect(page.locator('#ai-status')).toHaveText('Eingerichtet: Anthropic (Claude API) · modell-x');
    await expect(dl).toContainText('Anthropic (Claude API)');
    await expect(dl).toContainText('modell-x');
    await expect(dl).toContainText('••••7890');
    await expect(dl).not.toContainText('sk-ant-geheim');
    await expect(dl).toContainText('werden mitgesendet');
    await expect(dl).toContainText('60 s');
    await expect(dl).toContainText(/erteilt am/);
    await expect(dl).toContainText('/projekt/.env');
    await page.getByRole('button', { name: 'Einwilligung widerrufen' }).click();
    await page.locator('#confirm-ok').click();
    await expect(page.locator('#ai-status')).toContainText('Die Einwilligung fehlt');
    await expect(dl).toContainText('fehlt oder gilt nicht für diesen Dienst');
    await expect(page.getByRole('button', { name: 'Einwilligung widerrufen' })).toBeHidden();
    expect(bodies.filter((b) => b.method === 'PUT').at(-1)!.body).toEqual({ consent: false });
  });

  test('Ohne KI zeigt die Übersicht nur den Speicherort, „Bearbeiten“ öffnet die Einrichtung', async ({ page }) => {
    current = mergeSettings(current, { setup: 'skipped' });
    await open(page, '#/einstellungen');
    await expect(page.locator('#ai-summary')).toHaveText(/Speicherort\s*\/projekt\/\.env/);
    await expect(page.getByRole('button', { name: 'Einwilligung widerrufen' })).toBeHidden();
    await page.getByRole('button', { name: 'Bearbeiten' }).click();
    await expect(dialog(page)).toBeVisible();
  });

  test.describe('Englisch', () => {
    test.use({ locale: 'en-US' });
    test('Einstellungsseite auf Englisch', async ({ page }) => {
      current = mergeSettings(current, { setup: 'skipped' });
      await open(page, '#/einstellungen');
      await expect(page).toHaveTitle('Settings · AEM Test Cockpit');
      await expect(page.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
      await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();
    });
  });
});

const AI_RUN = (page: Page) => page.getByRole('button', { name: 'KI-Analyse starten' });
const aiCalls = () => bodies.filter((b) => b.url.endsWith('/analysis/ai'));
const READY = { provider: 'anthropic', preset: 'anthropic', apiKey: 'sk-ant-geheim-1234567890', model: 'modell-x', consent: true, setup: 'done' } as const;

test.describe('Cockpit: Regelbasierte Auswertung sofort, KI-Analyse auf Klick', { tag: '@unit' }, () => {
  test.use({ locale: 'de-DE' });

  test('Beim Öffnen läuft nur die regelbasierte Auswertung, die KI wird nie ohne Klick befragt', async ({ page }) => {
    current = mergeSettings(current, READY);
    await open(page, `#/ergebnisse/analyse/${RUN_ID}`);
    await expect(page.locator('.agroup')).toHaveCount(1);
    await expect(AI_RUN(page)).toBeVisible();
    await page.waitForTimeout(300);
    expect(aiCalls()).toHaveLength(0);
  });

  test('KI-Analyse: Hinweis nennt vorab Dienst und Daten, der Klick befragt die KI, das Ergebnis bleibt am Lauf', async ({ page }) => {
    current = mergeSettings(current, READY);
    await open(page, `#/ergebnisse/analyse/${RUN_ID}`);
    const card = page.locator('#ana-ai');
    await expect(card).toContainText('Optional kann eine KI die Ergebnisse oben zusätzlich einordnen');
    const hint = page.locator('#ana-ai-hint');
    await expect(hint).toContainText('Gesendet werden Testnamen, Fehlermeldungen, Dateipfade und Kennzahlen an Anthropic (Claude API).');
    await expect(hint).not.toContainText('Bildausschnitte');
    await AI_RUN(page).click();
    const savedCard = page.locator('#ana-saved');
    await expect(savedCard).toBeVisible();
    const entry = savedCard.locator('.ai-entry').first();
    await expect(entry.locator('summary')).toContainText('Anthropic (Claude API) · modell-x');
    await expect(entry).toHaveAttribute('open', '');
    await expect(entry.locator('.md h4')).toHaveText('Einschätzung');
    await expect(entry.locator('.md strong')).toHaveText('Netz');
    await expect(entry.locator('.md li li')).toHaveText('prüfen: VPN');
    expect(aiCalls()).toHaveLength(1);
    expect(aiCalls()[0].body).toEqual({ lang: 'de' });
    await expect(savedCard).toContainText('KI-Antworten können falsch sein.');
    await expect(page.locator('.agroup')).toHaveCount(1); // die regelbasierte Auswertung bleibt sichtbar
    // Nach dem Neuladen ist die gespeicherte Antwort wieder da, ohne dass erneut gesendet wird.
    await page.reload();
    await expect(page.locator('#ana-saved .ai-entry')).toHaveCount(1);
    await expect(page.locator('.agroup')).toHaveCount(1);
    expect(aiCalls()).toHaveLength(1);
  });

  test('Ohne Einrichtung: Der Klick öffnet die Einrichtung, danach startet man erneut', async ({ page }) => {
    current = mergeSettings(current, { setup: 'skipped' });
    await open(page, `#/ergebnisse/analyse/${RUN_ID}`);
    await expect(page.locator('#ana-ai-hint')).toContainText('Der Klick öffnet zuerst die Einrichtung.');
    await AI_RUN(page).click();
    await expect(dialog(page)).toBeVisible();
    expect(aiCalls()).toHaveLength(0);
    await choose(page, 'Anthropic (Claude API)');
    await page.locator('#ai-api-key').fill('sk-ant-geheim-1234567890');
    await dialog(page).getByLabel('Modell', { exact: true }).fill('modell-x');
    await dialog(page).getByLabel('Intern ist geklärt, dass diese Daten mit KI geteilt werden dürfen.').check();
    await save(page);
    await expect(dialog(page)).toBeHidden();
    await expect(page.locator('#ana-ai-hint')).toContainText('an Anthropic (Claude API)');
    expect(aiCalls()).toHaveLength(0); // erst der erneute Klick sendet
    await AI_RUN(page).click();
    await expect(page.locator('#ana-saved .ai-entry')).toHaveCount(1);
    expect(aiCalls()).toHaveLength(1);
  });

  test('Download: Link mit Sprache und download-Attribut', async ({ page }) => {
    current = mergeSettings(current, { setup: 'skipped' });
    await open(page, `#/ergebnisse/analyse/${RUN_ID}`);
    const link = page.getByRole('link', { name: 'Als Markdown herunterladen' });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', `/api/run/${RUN_ID}/analysis/export?lang=de`);
    await expect(link).toHaveAttribute('download', '');
  });

  test('Mit Screenshot-Einwilligung nennt der Hinweis die Bilder vorab', async ({ page }) => {
    current = mergeSettings(current, { ...READY, sendImages: true });
    await open(page, `#/ergebnisse/analyse/${RUN_ID}`);
    await expect(page.locator('#ana-ai-hint')).toContainText('Dazu Bildausschnitte der stärksten Abweichungen.');
  });

  test('Ohne Einwilligung für das aktuelle Ziel gilt die KI als nicht eingerichtet', async ({ page }) => {
    current = mergeSettings(current, READY);
    current = mergeSettings(current, { baseUrl: 'https://gateway.example.com' });
    await open(page, `#/ergebnisse/analyse/${RUN_ID}`);
    await expect(page.locator('#ana-ai-hint')).toContainText('Einwilligung fehlt');
    await AI_RUN(page).click();
    await expect(dialog(page)).toBeVisible();
    expect(aiCalls()).toHaveLength(0);
  });

  test('Fehler der KI erscheinen sichtbar, die regelbasierte Auswertung bleibt nutzbar', async ({ page }) => {
    current = mergeSettings(current, READY);
    await page.route('**/analysis/ai', (route) => route.fulfill({ status: 504, contentType: 'application/json', body: JSON.stringify({ error: 'x', code: 'analysis.ai.timeout', params: { seconds: '120' } }) }));
    await open(page, `#/ergebnisse/analyse/${RUN_ID}`);
    await AI_RUN(page).click();
    await expect(page.locator('#ana-ai-result .banner-fail')).toHaveText('Zeitlimit von 120 s überschritten.');
    await expect(page.locator('.agroup')).toHaveCount(1);
    await expect(AI_RUN(page)).toBeEnabled();
  });

  test.describe('Englisch', () => {
    test.use({ locale: 'en-US' });
    test('KI-Karte und Einrichtung in englischer Sprache', async ({ page }) => {
      current = mergeSettings(current, { setup: 'skipped' });
      await open(page, `#/ergebnisse/analyse/${RUN_ID}`);
      await expect(page.locator('#ana-ai')).toContainText('Optionally, an AI can put the results above into context');
      await page.getByRole('button', { name: 'Start AI analysis' }).click();
      await expect(dialog(page).getByRole('heading', { name: 'Set up AI analysis' })).toBeVisible();
      await dialog(page).getByLabel('Service', { exact: true }).selectOption({ label: 'GitHub Copilot CLI' });
      await expect(dialog(page).getByLabel('Command')).toHaveValue('copilot');
      await expect(dialog(page).getByLabel('Arguments (one per line)')).toHaveValue('-s\n--no-ask-user\n-p\n{prompt}');
      await expect(dialog(page).getByLabel('It has been cleared internally that this data may be shared with AI.')).not.toBeChecked();
      await dialog(page).getByRole('button', { name: 'Save' }).click();
      await expect(page.locator('#ai-setup-result')).toHaveText('Please confirm that the data may be shared with AI.');
    });
  });
});
