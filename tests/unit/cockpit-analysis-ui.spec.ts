import { test, expect, type Page } from '@playwright/test';
import { servePublic, listenMock, closeMock } from './mock-cockpit.js';
import { quiet } from './quiet.js';
import { createServer, type Server } from 'node:http';
import { PNG } from 'pngjs';

/**
 * Browser-Tests der Fehleranalyse gegen einen kleinen lokalen Server (wie cockpit-ui.spec.ts):
 * Er liefert cockpit/public aus und beantwortet /api/* mit festen Daten. Kein AEM, kein echter Lauf.
 */

const FAIL_ID = '11111111-1111-4111-8111-111111111111';
const OK_ID = '33333333-3333-4333-8333-333333333333';
const NEW_ID = '44444444-4444-4444-8444-444444444444';
const NOEXP_ID = '55555555-5555-4555-8555-555555555555';
const MISSING_ID = '66666666-6666-4666-8666-666666666666';

const CATALOG = {
  groups: [{ label: 'Smoketest', description: 'x', files: [{ label: 'Smoke', file: 'smoke.spec.ts', tests: [{ title: 'Login geht', file: 'smoke.spec.ts', line: 3, projects: ['smoke'], tags: ['smoke'] }] }] }],
};
const run = (id: string, status: string, failed: number, startedAt: string) => ({
  id, status, startedAt, environment: 'DEV (Entwicklung)', sizeBytes: 1,
  summary: { passed: 3 - failed, failed, skipped: 0, flaky: 0, total: 3 },
  settings: { headed: false, slowMo: 0, repeatEach: 1, workers: 1, smokeGate: false, updateSnapshots: false },
  originalRequest: { tests: [{ file: 'smoke.spec.ts', line: 3, title: 'Login geht' }] },
});
const RUNS = [
  { ...run(FAIL_ID, 'failed', 1, new Date().toISOString()), analysis: { ai: 3, intensive: 1, lastAt: '2026-12-07T10:00:00.000Z', service: 'Assistent (Kiro CLI)', model: '' } },
  { ...run(OK_ID, 'passed', 0, new Date(Date.now() - 60_000).toISOString()), analysis: { ai: 1, intensive: 0, lastAt: '2026-12-07T09:00:00.000Z', service: 'Assistent (Kiro CLI)', model: '' } },
];
const SAVED_DEEP = [
  { id: 'd1', createdAt: '2026-12-07T10:00:00.000Z', lang: 'de', provider: 'assistant', preset: 'assistant-kiro-cli', service: 'Assistent (Kiro CLI)', model: '', images: 6, failed: 1, groups: {}, text: '**Kurzfazit** tief. Der Test „kurssuche: treffer“ läuft in einen Timeout.', mode: 'intensive' },
  { id: 'n1', createdAt: '2026-12-07T09:00:00.000Z', lang: 'de', provider: 'assistant', preset: 'assistant-kiro-cli', service: 'Assistent (Kiro CLI)', model: '', images: 0, failed: 1, groups: {}, text: 'normal' },
];
const report = (failed: number) => ({
  summary: { passed: 3 - failed, failed, skipped: 0, flaky: 0, total: 3, durationMs: 100 },
  rows: [{ level: 'smoke', title: 'x', file: 'smoke.spec.ts', line: 3, project: 'smoke', status: failed ? 'failed' : 'passed', durationMs: 10, attachments: [] }],
});

const visualItem = (key: string, title: string, snapshot: string, ratio: number) => ({
  key, title, file: 'components/visual-publish.spec.ts', project: 'chromium', suite: '', classId: 'layout', ruleIndex: 5, visual: true, snapshot,
  evidence: { pixels: 974189, ratio, tolerancePixels: 300 },
  image: {
    sizeMismatch: false, expected: { width: 1280, height: 3904 }, actual: { width: 1280, height: 3904 }, diffRatio: ratio,
    bands: { top: 0.22, middle: 0.76, bottom: 0.02 }, bbox: { x: 0, y: 43, width: 1280, height: 3751 },
  },
  signature: 'visual: components/visual-publish.spec.ts',
  attachments: { expected: '/img/expected.png', actual: '/img/actual.png', diff: '/img/diff.png' },
});
const ANALYSIS = {
  failed: 3,
  groups: [
    {
      classId: 'layout',
      items: [visualItem('a', 'gerenderte seite "teaser"', 'teaser.png', 0.2), visualItem('b', 'gerenderte seite "messe"', 'tradefair.png', 0.07)],
      sharedSignature: { signature: 'visual: components/visual-publish.spec.ts', count: 2 },
    },
    {
      classId: 'functional',
      items: [{
        key: 'c', title: 'kurssuche: treffer', file: 'regression/course.spec.ts', project: 'chromium', suite: '', classId: 'functional', ruleIndex: 6, visual: false,
        evidence: {}, errorSummary: 'TimeoutError: locator.click: Timeout 5000ms exceeded.', signature: 'TimeoutError', attachments: { trace: '/files/runs/x/trace.zip' },
        knownIssues: [{ id: 'PB-001', title: 'Kurssuche hängt auf DEV', cause: 'vermutet', category: 'Umgebung', env: 'dev', lastSeen: '09.12.2026', what: 'Die Kurssuche antwortet nicht.', why: 'Die Suche ist auf DEV nicht eingerichtet.', steps: ['Nur auf TEST prüfen.', 'Kein Fehler der Migration.'], action: '- Nur auf TEST prüfen.' }],
      }],
    },
  ],
};

const oneItem = (attachments: Record<string, string>) => ({
  failed: 1,
  groups: [{ classId: 'layout', items: [{ ...visualItem('x', 'seite ohne baseline', 'x.png', 0.1), attachments }] }],
});
const png = (rgb: [number, number, number]) => {
  const p = new PNG({ width: 20, height: 40 });
  for (let i = 0; i < p.data.length; i += 4) { p.data[i] = rgb[0]; p.data[i + 1] = rgb[1]; p.data[i + 2] = rgb[2]; p.data[i + 3] = 255; }
  return PNG.sync.write(p);
};
const IMAGES: Record<string, Buffer> = { '/img/expected.png': png([255, 255, 255]), '/img/actual.png': png([128, 128, 128]), '/img/diff.png': png([255, 0, 0]) };

let server: Server;
let base = '';
/** Wie oft die Auswertung berechnet wurde (GET /analysis). */
let analysisCalls = 0;
/** Alle Anfragen an /api/* seit Testbeginn („METHODE /pfad“): belegt, dass nichts ohne Klick an eine KI geht. */
let requests: string[] = [];
/** Körper der POST-Anfragen an /api/chat (Intensiv-Analyse aus der Fehleranalyse) und ob sie schon gespeichert wurde. */
let chatBodies: Array<Record<string, unknown>> = [];
let deepSaved = false;
const DEEP_NEW = { id: 'd2', createdAt: '2026-12-07T11:00:00.000Z', lang: 'de', provider: 'assistant', preset: 'assistant-kiro-cli', service: 'Assistent (Kiro CLI)', model: '', images: 0, failed: 1, groups: {}, text: '**Neu** intensiv ausgewertet.', mode: 'intensive' };
test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://x');
    const json = (data: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (url.pathname.startsWith('/api/')) requests.push(`${req.method} ${url.pathname}`);
    if (url.pathname === '/api/issues/PB-001') return json({ id: 'PB-001', body: '# PB-001 Kurssuche hängt auf DEV\n\n## Beobachtung\nDetails zum Fall.' });
    if (url.pathname === '/api/chat/engines') return json({ engines: [{ id: 'kiro-cli', label: 'Kiro CLI', verified: true, images: false, available: true }]});
    if (url.pathname === '/api/chat' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      chatBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
      deepSaved = true;
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      return res.end(`${JSON.stringify({ type: 'session', sessionId: 's', engine: 'kiro-cli' })}\n${JSON.stringify({ type: 'chunk', text: 'x' })}\n${JSON.stringify({ type: 'done', proposals: [], savedId: 'd2' })}\n`);
    }
    if (IMAGES[url.pathname]) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(IMAGES[url.pathname]); }
    switch (url.pathname) {
      case '/api/tests': return json(CATALOG);
      case '/api/environments': return json({ environments: [{ id: 'dev', label: 'DEV (Entwicklung)', env: 'dev', baseUrl: 'https://dev.example' }], serverStartId: 's' });
      case '/api/runs': return json({ runs: RUNS, totalSizeBytes: 2 });
      case '/api/status': return json({});
      case '/api/preview': return json({ preview: 'x' });
      case '/api/baselines': return json({ environments: [], entries: [] });
      case `/api/run/${FAIL_ID}/report`: return json(report(1));
      case `/api/run/${OK_ID}/report`: return json(report(0));
      case `/api/run/${FAIL_ID}/analysis/saved`: return json({ saved: deepSaved ? [DEEP_NEW, ...SAVED_DEEP] : SAVED_DEEP });
      case `/api/run/${OK_ID}/analysis/saved`:
      case `/api/run/${NOEXP_ID}/analysis/saved`:
      case `/api/run/${MISSING_ID}/analysis/saved`:
      case `/api/run/${NEW_ID}/analysis/saved`: return json({ saved: [] });
      case `/api/run/${FAIL_ID}/analysis`: {
        analysisCalls++;
        const only = url.searchParams.get('item');
        if (only === null) return json(ANALYSIS);
        // Nur dieser Test: andere Bilder werden nicht berechnet.
        const all: { key: string; classId: string }[] = ANALYSIS.groups.flatMap((g) => g.items as { key: string; classId: string }[]);
        const items = all.filter((i) => i.key === only);
        return json({ failed: items.length, groups: items.length ? [{ classId: items[0].classId, items }] : [] });
      }
      case `/api/run/${OK_ID}/analysis`: analysisCalls++; return json({ failed: 0, groups: [] });
      case `/api/run/${NOEXP_ID}/analysis`: analysisCalls++; return json(oneItem({ actual: '/img/actual.png', diff: '/img/diff.png' }));
      case `/api/run/${MISSING_ID}/analysis`: analysisCalls++; return json(oneItem({ expected: '/img/fehlt.png', actual: '/img/actual.png', diff: '/img/diff.png' }));
      case `/api/run/${NEW_ID}/analysis`: analysisCalls++; return json({ error: 'Kein Report für diesen Lauf.', code: 'report.missing' }, 404);
      default: return servePublic(res, url.pathname);
    }
  });
  base = await listenMock(server);
});
test.afterAll(() => closeMock(server));

test.beforeEach(() => { analysisCalls = 0; requests = []; chatBodies = []; deepSaved = false; });

/** Die regelbasierte Auswertung läuft beim Öffnen von selbst: warten, bis sie fertig ist (Ergebnis, Hinweis oder Fehler). */
const start = (page: Page) => expect(page.locator('#ana-status')).not.toContainText(/Analyse wird erstellt|Building the analysis/);

// Startseite ist der Assistent; diese Tests beginnen im Reiter „Testlauf“.
async function open(page: Page, hash = '#/testlauf') {
  await page.goto(`${base}/${hash}`);
  await expect(page.locator('.cat-group')).toHaveCount(1);
}

test.describe('Cockpit: Fehleranalyse (Ansicht)', { tag: '@unit' }, () => {
  test.use({ locale: 'de-DE' });

  test('Button erscheint nur bei fehlgeschlagenen Tests und führt zur eigenen Route mit Zurück-Link', async ({ page }) => {
    await open(page, '#/ergebnisse');
    await page.locator('.run-entry').nth(1).click(); // bestandener Lauf
    await expect(page.locator('#res-view')).toBeVisible();
    await expect(page.locator('#open-analysis')).toBeHidden();

    await page.locator('.run-entry').first().click(); // fehlgeschlagener Lauf
    const button = page.getByRole('link', { name: 'Fehleranalyse' });
    await expect(button).toBeVisible();
    await button.click();
    await expect(page).toHaveURL(new RegExp(`#/ergebnisse/analyse/${FAIL_ID}$`));
    await expect(page.locator('#res-analysis')).toBeVisible();
    await expect(page.locator('#res-view')).toBeHidden();
    await start(page);
    await expect(page.locator('#ana-meta')).toHaveText('3 fehlgeschlagene Tests in 2 Ursachengruppen');
    await expect(page.locator('#history')).toBeVisible(); // Historie bleibt daneben sichtbar

    await page.getByRole('link', { name: 'Zurück zu den Ergebnissen' }).click();
    await expect(page.locator('#res-analysis')).toBeHidden();
    await expect(page.locator('#res-title')).toHaveText('1 von 3 Tests fehlgeschlagen');
  });

  test('Einleitung und Zusammenfassung erscheinen regelbasiert, ohne dass etwas an eine KI geht', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${FAIL_ID}`);
    await start(page);
    await expect(page.locator('#ana-intro')).toContainText('regelbasiert und läuft ohne KI');
    const summary = page.locator('#ana-summary');
    await expect(summary.getByRole('heading', { name: 'Zusammenfassung' })).toBeVisible();
    await expect(summary.locator('#ana-summary-lead')).toHaveText('Die meisten Fehlschläge (2) gehören zur Gruppe „Layout-Abweichung“.');
    await expect(summary.locator('li')).toHaveText([
      'Layout-Abweichung: 2 Tests',
      'Funktionsfehler: 1 Test',
      '2 Tests haben einen Bildvergleich (Baseline, Aufnahme, Unterschied).',
      '2 Bildvergleiche aus derselben Testdatei: components/visual-publish.spec.ts',
    ]);
    // Nur lesende Anfragen: weder eine KI-Auswertung noch der Chat.
    expect(requests.filter((r) => r.startsWith('POST'))).toEqual([]);
    expect(requests.some((r) => /\/analysis\/ai|\/api\/chat/.test(r))).toBe(false);
  });
  test('Bekanntes Problem aus der Sammlung: eine Zeile, auf Klick Was/Warum/Schritte, voller Eintrag erst auf zweiten Klick, kein KI-Aufruf', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${FAIL_ID}`);
    await start(page);
    // Der einzige Test der Gruppe ist bei höchstens drei Fehlern schon aufgeklappt.
    const known = page.locator('details.trow[data-key="c"] .known[data-known="PB-001"]');
    const toggle = known.locator('.known-toggle');
    // Auch bei zugeklapptem Test zeigt die Zeile des Tests die Kennung (kein zweiter Kasten im Test nötig, um es zu merken).
    await expect(page.locator('details.trow[data-key="c"] > summary .known-ref-row')).toHaveText('PB-001');
    // Zugeklappt: nur Kennung, Titel und Ursache, nichts vom Inhalt.
    await expect(known.locator('.known-ref')).toHaveText('PB-001');
    await expect(known.locator('.known-title')).toHaveText('Bekanntes Problem: Kurssuche hängt auf DEV');
    await expect(known.locator('.known-chip-warn')).toHaveText('Ursache vermutet');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle.locator('.known-toggle-label')).toHaveText('Anzeigen');
    await expect(known.locator('.known-body')).toBeHidden();
    await expect(known.getByText('Die Kurssuche antwortet nicht.')).toBeHidden();
    // Aufgeklappt: Kennzeichen, Was ist das?, Warum?, Schritte.
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle.locator('.known-toggle-label')).toHaveText('Ausblenden');
    await expect(known.locator('.known-body .known-chip')).toHaveText(['Umgebung', 'nur DEV', 'zuletzt gesehen 09.12.2026']);
    await expect(known.locator('.known-label')).toHaveText(['Was ist das?', 'Warum?', 'Was ist zu tun?']);
    await expect(known.getByText('Die Kurssuche antwortet nicht.')).toBeVisible();
    await expect(known.locator('.known-steps li')).toHaveText(['Nur auf TEST prüfen.', 'Kein Fehler der Migration.']);
    // Der volle Eintrag wird erst auf den zweiten Klick geladen.
    expect(requests).not.toContain('GET /api/issues/PB-001');
    await known.locator('.known-full-btn').click();
    await expect(known.locator('.known-full-btn')).toHaveAttribute('aria-expanded', 'true');
    await expect(known.locator('.known-full-body')).toContainText('Beobachtung');
    expect(requests).toContain('GET /api/issues/PB-001');
    // Der Zustand übersteht das Neuzeichnen (ein Sprachwechsel zeichnet die Analyse neu, hier bleibt der Block offen).
    await page.evaluate(async (url) => { const core = await import(url); core.emit('pref-lang', { value: 'de' }); }, '/js/core.js');
    await expect(page.locator('.known')).toHaveCount(1); // nur der Test mit Treffer
    await expect(page.locator('.known .known-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('.known .known-body')).toBeVisible();
    await toggle.click();
    await expect(known.locator('.known-body')).toBeHidden();
    expect(requests.filter((r) => r.startsWith('POST'))).toEqual([]);
  });
  test('Intensiv-Analyse aus der Fehleranalyse: Dialog, Abbrechen sendet nichts, Start schickt genau einen Zug und zeigt das Ergebnis', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${FAIL_ID}`);
    await start(page);
    const button = page.locator('#ana-ai').getByRole('button', { name: 'Intensiv analysieren' });
    await expect(button).toBeEnabled();
    const dlg = page.locator('#chat-deep-dialog');
    await button.click();
    await expect(dlg.getByRole('heading', { name: 'Intensiv-Analyse' })).toBeVisible();
    await expect(dlg).toContainText('Testnamen, Fehlermeldungen und Messwerte gehen an den Dienst hinter Kiro CLI.');
    await dlg.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dlg).toBeHidden();
    expect(chatBodies).toHaveLength(0); // ohne Bestätigung geht nichts an die KI
    await button.click();
    await dlg.getByRole('button', { name: 'Intensiv analysieren' }).click();
    await expect.poll(() => chatBodies.length).toBe(1);
    expect(chatBodies[0]).toMatchObject({ engine: 'kiro-cli', kind: 'auto', mode: 'intensive', runId: FAIL_ID, images: false, lang: 'de' });
    // Neue Auswertung steht oben und ist aufgeklappt; die Knöpfe sind wieder frei.
    const first = page.locator('#ana-saved .ai-entry').first();
    await expect(first).toContainText('Neu');
    await expect(first).toHaveAttribute('open', '');
    await expect(button).toBeEnabled();
  });
  test('Ohne Fehlschlag gibt es keine Zusammenfassung', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${OK_ID}`);
    await start(page);
    await expect(page.locator('#ana-summary')).toBeHidden();
  });
  test('Gruppen nennen Ursache, Empfehlung, gemeinsame Quelle und Kennzahlen', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${FAIL_ID}`);
    await start(page);
    const layout = page.locator('.agroup[data-class="layout"]');
    await expect(layout.getByRole('heading', { name: 'Layout-Abweichung' })).toBeVisible();
    await expect(layout).toContainText('Empfehlung:'); // kein Test der Gruppe hat ein bekanntes Problem
    await expect(layout).toContainText('2 Bildvergleiche aus derselben Testdatei: components/visual-publish.spec.ts');
    await layout.locator('summary').first().click();
    const facts = layout.locator('.akv').first();
    await expect(facts).toContainText('20 % der Fläche, Toleranz 300 Pixel · 974.189 Pixel');
    await expect(facts).toContainText('Überwiegend in der Mitte (76 %)');
    await expect(facts).toContainText('Ab Zeile 43, 3.751 Pixel hoch');
    await expect(facts).toContainText('Baseline 1280 × 3904, Aufnahme 1280 × 3904');

    const functional = page.locator('.agroup[data-class="functional"]');
    // Jeder Test der Gruppe ist ein bekanntes Problem: dessen Hinweis nennt die Schritte, die allgemeine Empfehlung entfällt.
    await expect(functional.locator('.agroup-rec')).toHaveCount(0);
    // Der einzige Test der Gruppe ist bei höchstens drei Fehlern schon aufgeklappt.
    await expect(functional.locator('details')).toHaveAttribute('open', '');
    await expect(functional.locator('.err-summary')).toContainText('TimeoutError');
    await expect(functional.getByRole('link', { name: 'Trace' })).toHaveAttribute('href', /trace\.playwright\.dev/);
    await expect(functional.locator('.cmp')).toHaveCount(0);
  });

  test('Beim Öffnen läuft die regelbasierte Auswertung sofort, danach erscheint die KI-Analyse mit Einleitung und Button', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${FAIL_ID}`);
    await expect(page.locator('.agroup')).toHaveCount(2);
    expect(analysisCalls).toBe(1);
    await expect(page.getByRole('radio')).toHaveCount(0); // keine Auswahl mehr
    const card = page.locator('#ana-ai');
    await expect(card).toBeVisible();
    await expect(card.getByRole('heading', { name: 'KI-Analyse' })).toBeVisible();
    await expect(card).toContainText('Optional kann eine KI die Ergebnisse zusätzlich einordnen');
    await expect(card.getByRole('button', { name: 'KI-Analyse starten' })).toBeEnabled();
    // Die KI-Karte steht über den Ursachengruppen, unter der Zusammenfassung.
    const [summary, groups, ai] = [await page.locator('#ana-summary').boundingBox(), await page.locator('#ana-groups').boundingBox(), await card.boundingBox()];
    expect(summary && ai && groups && summary.y < ai.y && ai.y + ai.height <= groups.y + 1).toBe(true);
    await expect(page.getByRole('link', { name: 'Bericht herunterladen' })).toBeVisible();
  });

  test('Eigenes Fenster: Der Button sitzt am Bildvergleich, nicht im Kopf, und öffnet genau diesen Test mit denselben Optionen', async ({ page, context }) => {
    await open(page, `#/ergebnisse/analyse/${FAIL_ID}`);
    await start(page);
    await expect(page.locator('.ana-head').getByRole('button', { name: 'In eigenem Fenster öffnen' })).toHaveCount(0);
    const second = page.locator('.agroup[data-class="layout"] details').nth(1); // „messe“
    // Der Button sitzt in der Kopfzeile des Tests (neben dem Prozentwert) und geht auch zugeklappt.
    const button = second.locator('summary').getByRole('button', { name: 'In eigenem Fenster öffnen' });
    await expect(second).not.toHaveAttribute('open', '');
    await expect(button).toBeVisible();
    const [b, badge] = [await button.boundingBox(), await second.locator('summary .badge').boundingBox()];
    expect(b && badge && b.x + b.width <= badge.x && Math.abs((b.y + b.height / 2) - (badge.y + badge.height / 2)) < 6).toBe(true);
    await expect(second.locator('.cmp-bar [data-popout-compare]')).toHaveCount(0);
    // Alle Fenster-Schaltflächen einer Gruppe stehen bündig, auch bei unterschiedlich langen Prozentwerten.
    const xs = await page.locator('.agroup[data-class="layout"] .cmp-popout').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().x)));
    expect(new Set(xs).size).toBe(1);
    // Funktionsfehler ohne Bilder haben keinen Button.
    await expect(page.locator('.agroup[data-class="functional"] [data-popout-compare]')).toHaveCount(0);
    const [popup] = await Promise.all([context.waitForEvent('page'), button.click()]);
    await expect(second).not.toHaveAttribute('open', ''); // der Klick klappt nicht nebenbei auf
    await popup.waitForLoadState('domcontentloaded');
    expect(popup.url()).toContain(`#/ergebnisse/vergleich/${FAIL_ID}?item=`);
    await expect(popup.locator('html')).toHaveClass(/popup/);
    // Nur dieser eine Test, nur sein Vergleich: kein Auswahl- und Startbereich, keine Gruppen, keine Kopfleiste, keine Historie.
    await expect(popup.locator('#cmpv-title')).toHaveText('Gerenderte seite "messe"');
    await expect(popup.locator('#cmpv-meta')).toHaveText('components/visual-publish.spec.ts · tradefair.png');
    await expect(popup).toHaveTitle(/Bildvergleich: gerenderte seite "messe" · AEM Test-Cockpit/);
    await expect(popup.locator('.agroup')).toHaveCount(0);
    await expect(popup.locator('#res-analysis')).toBeHidden();
    await expect(popup.locator('.topbar')).toBeHidden();
    await expect(popup.locator('#history')).toBeHidden();
    await expect(popup.getByRole('button', { name: 'In eigenem Fenster öffnen' })).toBeHidden();
    // Dieselben Optionen: nebeneinander mit Bildgröße, Unterschiede, Zoom, Darstellungen.
    const cmp = popup.locator('#cmpv-body .cmp');
    await expect(cmp).toHaveAttribute('data-mode', 'side');
    await expect(cmp.locator('.cmp-pane:visible')).toHaveCount(2);
    await expect(cmp.locator('.cmp-pane figcaption').first()).toHaveText('Baseline (erwartet) · 1280 × 3904');
    await cmp.getByLabel('Unterschiede daneben zeigen').check();
    await expect(cmp.locator('.cmp-pane:visible')).toHaveCount(3);
    await cmp.getByRole('button', { name: 'Vergrößern' }).click();
    await expect(cmp.locator('.cmp-zoom-value')).toHaveText('150 %');
    await cmp.getByRole('button', { name: 'Schieberegler' }).click();
    await expect(cmp.getByRole('slider')).toBeEnabled();
    // Die Fenstergröße ist frei: Die Bildfläche nutzt die Höhe des Fensters.
    await popup.setViewportSize({ width: 1000, height: 900 });
    const tall = await cmp.locator('.cmp-stage').boundingBox();
    await popup.setViewportSize({ width: 1000, height: 560 });
    const small = await cmp.locator('.cmp-stage').boundingBox();
    expect(tall && small && tall.height > small.height).toBe(true);
    // Das Hauptfenster bleibt unberührt, ein zweiter Klick öffnet kein weiteres Fenster.
    await expect(page.locator('.agroup')).toHaveCount(2);
    const pages = context.pages().length;
    await button.press('Enter'); // per Tastatur, ebenfalls ohne Auf- oder Zuklappen
    await quiet(page, 400);
    await expect(second).not.toHaveAttribute('open', '');
    expect(context.pages().length).toBe(pages);
  });

  test('Sprachwechsel zeichnet neu, aber Zoom, Darstellung und Unterschiede bleiben erhalten', async ({ page }) => {
    await page.goto(`${base}/#/ergebnisse/vergleich/${FAIL_ID}?item=${encodeURIComponent('a')}`);
    const cmp = page.locator('#cmpv-body .cmp');
    await expect(cmp).toBeVisible();
    await cmp.getByLabel('Unterschiede daneben zeigen').check();
    await cmp.getByRole('button', { name: 'Vergrößern' }).click();
    await cmp.getByRole('button', { name: 'Vergrößern' }).click();
    await expect(cmp.locator('.cmp-zoom-value')).toHaveText('200 %');
    // Sprache in einer anderen Registerkarte geändert und hier übernommen (zeichnet die Texte neu): wie die Einstellungen es tun.
    await page.evaluate(async (url) => { const core = await import(url); core.emit('pref-lang', { value: 'en' }); }, '/js/core.js');
    await expect(page.locator('#cmpv-body .cmp-zoom-value')).toHaveText('200 %');
    await expect(page.locator('#cmpv-body .cmp-pane:visible')).toHaveCount(3);
    await expect(page.locator('#cmpv-body .cmp-pane figcaption').first()).toContainText('Baseline (expected)');
  });

  test('Eigenes Fenster: unbekannter Test zeigt einen Hinweis statt einer leeren Seite', async ({ page }) => {
    await page.goto(`${base}/#/ergebnisse/vergleich/${FAIL_ID}?item=${encodeURIComponent('gibt|es|nicht|')}`);
    await expect(page.locator('#cmpv-status .banner-fail')).toHaveText('Zu diesem Test gibt es in diesem Lauf keinen Bildvergleich.');
    await expect(page.locator('#cmpv-body')).toBeHidden();
  });

  test('Bildvergleich: Standard ist nebeneinander mit Baseline und Aufnahme samt Größe, Unterschiede lassen sich dazuschalten', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${FAIL_ID}`);
    await start(page);
    const item = page.locator('.agroup[data-class="layout"] details').first();
    await item.locator('summary').click();
    const cmp = item.locator('.cmp');
    await expect(cmp).toHaveAttribute('data-mode', 'side');
    await expect(cmp.getByRole('button', { name: 'Nebeneinander' })).toHaveAttribute('aria-pressed', 'true');
    const panes = cmp.locator('.cmp-pane:visible');
    await expect(panes).toHaveCount(2);
    await expect(panes.nth(0).locator('figcaption')).toHaveText('Baseline (erwartet) · 1280 × 3904');
    await expect(panes.nth(1).locator('figcaption')).toHaveText('Aufnahme (tatsächlich) · 1280 × 3904');
    await expect(panes.nth(0).locator('img')).toBeVisible();
    await expect(panes.nth(1).locator('img')).toBeVisible();
    // Nebeneinander: genau zwei Spalten gleicher Breite
    const [a, b] = [await panes.nth(0).boundingBox(), await panes.nth(1).boundingBox()];
    expect(a && b && Math.abs(a.width - b.width) < 2 && b.x > a.x + a.width - 1).toBe(true);
    await expect(cmp.getByRole('slider')).toBeDisabled();
    await cmp.getByLabel('Unterschiede daneben zeigen').check();
    await expect(cmp.locator('.cmp-pane:visible')).toHaveCount(3);
    await expect(cmp.locator('.cmp-pane:visible').nth(2).locator('figcaption')).toHaveText('Unterschiede');
    await cmp.getByLabel('Unterschiede daneben zeigen').uncheck();
    await expect(cmp.locator('.cmp-pane:visible')).toHaveCount(2);
  });

  test('Klicks im Vergleich außerhalb der Zoom-Schaltflächen ändern den Zoom nicht', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${FAIL_ID}`);
    await start(page);
    const item = page.locator('.agroup[data-class="layout"] details').first();
    await item.locator('summary').click();
    const cmp = item.locator('.cmp');
    await cmp.getByRole('button', { name: 'Vergrößern' }).click();
    await expect(cmp.locator('.cmp-zoom-value')).toHaveText('150 %');
    await cmp.getByLabel('Unterschiede daneben zeigen').check();
    await cmp.locator('.cmp-pane figcaption').first().click();
    await cmp.locator('.cmp-zoom-value').click();
    await expect(cmp.locator('.cmp-zoom-value')).toHaveText('150 %');
  });

  test('Zoom: Stufen, Einpassen, Originalgröße, beide Bilder zoomen gemeinsam und scrollen gemeinsam', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${FAIL_ID}`);
    await start(page);
    const item = page.locator('.agroup[data-class="layout"] details').first();
    await item.locator('summary').click();
    const cmp = item.locator('.cmp');
    const value = cmp.locator('.cmp-zoom-value');
    const zoomVar = () => cmp.evaluate((el) => (el as HTMLElement).style.getPropertyValue('--zoom'));
    await expect(value).toHaveText('Einpassen');
    await cmp.getByRole('button', { name: 'Vergrößern' }).click();
    await expect(value).toHaveText('150 %');
    expect(await zoomVar()).toBe('150%');
    const imgs = cmp.locator('.cmp-scroll img');
    const [w0, w1] = [await imgs.nth(0).boundingBox(), await imgs.nth(1).boundingBox()];
    expect(w0 && w1 && Math.abs(w0.width - w1.width) < 2).toBe(true);
    for (let i = 0; i < 3; i++) await cmp.getByRole('button', { name: 'Vergrößern' }).click();
    await expect(value).toHaveText('400 %');
    await expect(cmp.getByRole('button', { name: 'Vergrößern' })).toBeDisabled();
    // Gemeinsames Scrollen
    const panes = cmp.locator('.cmp-scroll');
    await panes.nth(0).evaluate((el) => { el.scrollTop = 200; el.scrollLeft = 50; });
    await expect.poll(() => panes.nth(1).evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
    await expect.poll(() => panes.nth(1).evaluate((el) => el.scrollLeft)).toBeGreaterThan(20);
    await cmp.getByRole('button', { name: 'Verkleinern' }).click();
    await expect(value).toHaveText('300 %');
    await cmp.getByRole('button', { name: 'Originalgröße' }).click();
    await expect(value).toHaveText('Originalgröße');
    expect(await zoomVar()).toBe('auto');
    const natural = await imgs.nth(0).boundingBox();
    expect(natural?.width).toBe(20); // Bild ist im Test 20 px breit
    await cmp.getByRole('button', { name: 'Einpassen' }).first().click();
    await expect(value).toHaveText('Einpassen');
    expect(await zoomVar()).toBe('100%');
  });

  test('Bildvergleich: Regler verschiebt die Trennlinie, Darstellung wechselt zu Unterschieden und Baseline', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${FAIL_ID}`);
    await start(page);
    const item = page.locator('.agroup[data-class="layout"] details').first();
    await item.locator('summary').click();
    const cmp = item.locator('.cmp');
    await cmp.getByRole('button', { name: 'Schieberegler' }).click();
    await expect(cmp).toHaveAttribute('data-mode', 'slider');
    await expect(cmp.getByRole('button', { name: 'Schieberegler' })).toHaveAttribute('aria-pressed', 'true');
    await expect(cmp.locator('.cmp-side')).toBeHidden();

    const range = cmp.getByRole('slider');
    await expect(range).toBeEnabled();
    await range.fill('80');
    expect(await cmp.evaluate((el) => (el as HTMLElement).style.getPropertyValue('--pos'))).toBe('80%');

    await cmp.getByRole('button', { name: 'Überblenden' }).click();
    await expect(cmp).toHaveAttribute('data-mode', 'fade');
    await expect(cmp.getByRole('slider')).toHaveAccessibleName('Anteil der Aufnahme');

    await cmp.getByRole('button', { name: 'Unterschiede', exact: true }).click();
    await expect(cmp.locator('.cmp-diff')).toBeVisible();
    await expect(cmp.locator('.cmp-expected')).toBeHidden();
    await expect(cmp.locator('.cmp-actual')).toBeHidden();
    await expect(cmp.getByRole('slider')).toBeDisabled();

    await cmp.getByRole('button', { name: 'Baseline', exact: true }).click();
    await expect(cmp.locator('.cmp-expected')).toBeVisible();
    await expect(cmp.locator('.cmp-actual')).toBeHidden();
    // Alle Bilder tragen eine Beschreibung mit dem Testnamen.
    await expect(cmp.locator('.cmp-expected')).toHaveAttribute('alt', /^Baseline zu „gerenderte seite/);
  });

  test('Historie: Chips „KI-Auswertung“ und „Intensiv-Analyse“ ohne Zähler, Klick öffnet genau diese Auswertung', async ({ page }) => {
    await open(page, '#/ergebnisse');
    const failRun = page.locator('.run-entry').first();
    const ai = failRun.getByRole('link', { name: 'KI-Auswertung', exact: true });
    const deep = failRun.getByRole('link', { name: 'Intensiv-Analyse' });
    await expect(ai).toHaveAttribute('href', `#/ergebnisse/analyse/${FAIL_ID}?ai=ai`);
    await expect(deep).toHaveAttribute('href', `#/ergebnisse/analyse/${FAIL_ID}?ai=intensive`);
    await expect(deep).toHaveAttribute('title', /deutlich höherer KI-Verbrauch/);
    await expect(failRun).not.toContainText(/\d+ KI-Auswertung|\d+ Intensiv/);
    // Lauf ohne Intensiv-Analyse: nur der KI-Chip.
    await expect(page.locator('.run-entry').nth(1).locator('.run-ai')).toHaveText('KI-Auswertung');
    await expect(page.locator('.run-entry').nth(1).locator('.run-deep')).toHaveCount(0);

    const entries = page.locator('#ana-saved .ai-entry');
    await deep.click();
    await expect(page).toHaveURL(new RegExp(`#/ergebnisse/analyse/${FAIL_ID}\\?ai=intensive$`));
    await expect(page.locator('#res-analysis')).toBeVisible();
    await expect(entries).toHaveCount(2);
    await expect(entries.nth(0).locator('summary .run-deep')).toHaveText('Intensiv');
    await expect(entries.nth(0).locator('summary')).toContainText('6 Bilder');
    await expect(entries.nth(0)).toHaveAttribute('open', '');
    await expect(entries.nth(0)).toHaveClass(/\bis-flash\b/);
    await expect(entries.nth(1)).not.toHaveAttribute('open', '');
    await expect(entries.nth(1).locator('.run-deep')).toHaveCount(0);

    // Zur normalen KI-Auswertung: die neueste ohne Intensiv-Kennzeichen geht auf, die Intensiv-Analyse zu.
    await page.locator('.run-entry').first().getByRole('link', { name: 'KI-Auswertung', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`\\?ai=ai$`));
    await expect(entries.nth(1)).toHaveAttribute('open', '');
    await expect(entries.nth(0)).not.toHaveAttribute('open', '');
    await expect(entries.nth(1).locator('summary')).toBeFocused();
  });

  test('Gespeicherte Auswertung: Testnamen verlinkt, Liste „Betroffene Tests“, Klick klappt den Test auf', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${FAIL_ID}?ai=intensive`);
    await start(page);
    const entry = page.locator('#ana-saved .ai-entry').first();
    const link = entry.locator('.ai-answer').getByRole('link', { name: 'kurssuche: treffer' });
    await expect(link).toHaveAttribute('href', `#/ergebnisse/analyse/${FAIL_ID}?test=c`);
    const list = entry.locator('.affected-tests');
    await expect(list.locator('.affected-title')).toHaveText('Betroffene Tests (3)');
    await expect(list.getByRole('link', { name: 'Bildvergleich' })).toHaveCount(2);
    // Auch unter der Auswertung, in der kein Test vorkommt.
    await expect(page.locator('#ana-saved .ai-entry').nth(1).locator('.affected-tests li')).toHaveCount(3);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`\\?test=c$`));
    const item = page.locator('#ana-groups details[data-key="c"]');
    await expect(item).toHaveAttribute('open', '');
    await expect(item.locator('summary')).toBeFocused();
    // Kurz hervorgehoben, danach wieder normal.
    await expect(item).toHaveClass(/\bis-flash\b/);
    expect(await item.evaluate((el) => getComputedStyle(el).animationName)).toBe('flash-target');
    await expect(item).not.toHaveClass(/\bis-flash\b/, { timeout: 5000 });
  });

  test('Sprung zu einem Test: Ziel steht oben im Fenster, unter der Kopfleiste, und ist hervorgehoben', async ({ page }) => {
    await page.setViewportSize({ width: 1300, height: 800 });
    await open(page, `#/ergebnisse/analyse/${FAIL_ID}?test=c`);
    await start(page);
    const item = page.locator('#ana-groups details[data-key="c"]');
    await expect(item).toHaveClass(/\bis-flash\b/);
    const box = (await item.boundingBox())!;
    const bar = (await page.locator('.topbar').boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    await expect(item.locator('summary')).toBeInViewport();
    // Oben im Fenster, außer die Seite endet vorher (dann ganz nach unten gescrollt).
    const atEnd = await page.evaluate(() => Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight - 2);
    expect(box.y < 250 || atEnd).toBe(true);
  });

  test('Fehlt das erwartete Bild: Hinweis, Aufnahme und Unterschiede bleiben bedienbar', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${NOEXP_ID}`);
    await start(page);
    const item = page.locator('.agroup details').first();
    await expect(item).toHaveAttribute('open', '');
    await expect(item).toContainText('kein erwartetes Bild vor');
    const cmp = item.locator('.cmp');
    await expect(cmp.getByRole('button', { name: 'Nebeneinander' })).toHaveCount(0);
    await expect(cmp.getByRole('button', { name: 'Aufnahme', exact: true })).toBeVisible();
    await expect(cmp.getByRole('button', { name: 'Unterschiede', exact: true })).toBeVisible();
    await expect(cmp).toHaveAttribute('data-mode', 'diff');
  });

  test('Lässt sich ein Bild nicht laden, steht dort ein Hinweis statt einer leeren Fläche', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${MISSING_ID}`);
    await start(page);
    const item = page.locator('.agroup details').first();
    await expect(item.locator('.cmp-missing')).toContainText('Bild nicht gefunden: Baseline zu „seite ohne baseline“');
    await expect(item.locator('.cmp-pane-actual img')).toBeVisible();
  });

  test('Direkter Aufruf lädt die Analyse, ein unbekannter Lauf zeigt den Fehler', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${FAIL_ID}`);
    await start(page);
    await expect(page.locator('.agroup')).toHaveCount(2);
    await page.goto(`${base}/#/ergebnisse/analyse/${NEW_ID}`);
    await start(page);
    await expect(page.locator('#ana-status .banner-fail')).toHaveText('Kein Report für diesen Lauf.');
    await expect(page.locator('.agroup')).toHaveCount(0);
  });

  test('Lauf ohne Fehler: Hinweis statt Gruppen', async ({ page }) => {
    await open(page, `#/ergebnisse/analyse/${OK_ID}`);
    await start(page);
    await expect(page.locator('#ana-status')).toHaveText('In diesem Lauf ist kein Test fehlgeschlagen.');
    await expect(page.locator('#ana-ai')).toBeHidden();
  });

  test.describe('Englisch', () => {
    test.use({ locale: 'en-US' });
    test('Texte, Zahlen und Bildbeschreibungen folgen der Sprache', async ({ page }) => {
      await open(page, `#/ergebnisse/analyse/${FAIL_ID}`);
      await expect(page.locator('#ana-title')).toHaveText('Failure analysis');
      await start(page);
      await expect(page.locator('#ana-meta')).toHaveText('3 failed tests in 2 cause groups');
      const layout = page.locator('.agroup[data-class="layout"]');
      await expect(layout.getByRole('heading', { name: 'Layout difference' })).toBeVisible();
      await layout.locator('summary').first().click();
      await expect(layout.locator('.akv').first()).toContainText('20% of the area, tolerance 300 pixels · 974,189 pixels');
      await expect(layout.locator('.akv').first()).toContainText('Mostly in the middle (76%)');
    });
  });
});
