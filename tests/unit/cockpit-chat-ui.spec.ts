import { test, expect } from '@playwright/test';
import { servePublic, listenMock, closeMock } from './mock-cockpit.js';
import { quiet } from './quiet.js';
import { createServer, type Server } from 'node:http';
/**
 * Reiter „Assistent“ im Browser gegen einen kleinen Mock-Server (wie cockpit-ui.spec.ts). Kein AEM, kein echter
 * Agent, kein echter Lauf.
 */
const ENVS = [{ id: 'dev', label: 'DEV (Entwicklung)', env: 'dev', baseUrl: 'https://dev.example' }];
const RUN_ID = '33333333-3333-4333-8333-333333333333';
const PROPOSAL = { id: 'p1', environment: 'dev', files: ['smoke.spec.ts'], projects: ['smoke'], repeatEach: 1, smokeGate: false, preview: 'npx playwright test smoke.spec.ts' };

test.use({ locale: 'de-DE' });
let server: Server;
let base = '';
let chatBodies: Array<Record<string, unknown>> = [];
let runBodies: Array<Record<string, unknown>> = [];
let engines = [{ id: 'kiro-cli', label: 'Kiro CLI', verified: true, available: true }, { id: 'claude-code', label: 'Claude Code', verified: false, available: false }];
// Steuerbarer Lauf: Der Strom bleibt offen, der Test schreibt Log-Zeilen und beendet ihn.
let streamRes: import('node:http').ServerResponse | null = null;
let logSoFar = '';
let activeId: string | null = null;
let runsMeta: Array<Record<string, unknown>> = [];
let cancelPosts = 0;
let sessionExists = true;
let failAuto = 0; // so viele Auswertungszüge scheitern
let holdDeep: Promise<void> | null = null; // Intensiv-Zug wartet, bis der Test ihn freigibt
let failDeep = false;
let issuePosts: Array<Record<string, unknown>> = [];
let issueReply: { status: number; json: unknown } = { status: 201, json: { id: 'PB-012', file: 'PB-012-wall.md', mode: 'new' } };
const ISSUE_DRAFT = { title: 'Wall: HTTP 500', status: 'bestätigt', cause: 'bestätigt', env: 'dev', category: 'Produktbefund', patterns: ['wall'], observation: 'o', causeText: 'c', action: 'a', evidence: 'e' };
const ISSUE_PREVIEW = { mode: 'new', id: 'PB-012', file: 'PB-012-wall.md', text: '---\nid: PB-012\n---\n# PB-012 Wall: HTTP 500', duplicates: [] };
const pushLog = (text: string) => {
  logSoFar += text;
  streamRes?.write(`event: log\ndata: ${JSON.stringify(text)}\n\n`);
};
const endRun = (status: string) => {
  activeId = null;
  runsMeta = [{ id: RUN_ID, status, startedAt: new Date().toISOString() }];
  streamRes?.end(`event: done\ndata: ${JSON.stringify({ status })}\n\n`);
  streamRes = null;
};
const autoTurns = () => chatBodies.filter((b) => b.kind === 'auto');
const LOG_START = [
  'Running 3 tests using 1 worker', '',
  '[1/3] [smoke] › tests/smoke.spec.ts:1:1 › Smoketest › Sites lädt @smoke  ✓ 1.0s',
  '[2/3] [chromium] › tests/integration/ldap.spec.ts:2:2 › Integration › LDAP-Import @integration  – übersprungen 0.1s',
  '    Grund: LDAP ist auf DEV nicht angebunden',
  '[3/3] [smoke] › tests/smoke.spec.ts:3:3 › Smoketest › Tools lädt @smoke',
].join('\n');

const body = async (req: import('node:http').IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
};

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://x');
    const json = (data: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    switch (url.pathname) {
      case '/api/tests': return json({ groups: [] });
      case '/api/environments': return json({ environments: ENVS, serverStartId: 'srv' });
      case '/api/runs': return json({ runs: runsMeta, totalSizeBytes: 0 });
      case '/api/status': return json(activeId ? { activeRunId: activeId, environment: 'DEV (Entwicklung)', startedAt: new Date().toISOString() } : {});
      case '/api/chat/session/sess-1': return json({ exists: sessionExists });
      case `/api/run/${RUN_ID}/cancel`: cancelPosts++; return json({ cancelled: true });
      case '/api/settings/analysis': return json({ configured: false, skipped: true });
      case '/api/chat/engines': return json({ engines });
      case '/api/chat/reset': return json({ ok: true });
      case '/api/issues': {
        issuePosts.push(await body(req));
        return json(issueReply.json, issueReply.status);
      }
      case '/api/chat': {
        const b = await body(req);
        chatBodies.push(b);
        if (String(b.message).includes('besetzt')) return json({ error: 'busy', code: 'chat.busy' }, 409);
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        res.write(`${JSON.stringify({ type: 'session', sessionId: 'sess-1' })}\n`);
        if (b.mode === 'intensive') {
          if (holdDeep) await holdDeep;
          if (failDeep) return res.end(`${JSON.stringify({ type: 'error', error: 'x', code: 'chat.failed', params: { message: 'kaputt' } })}\n`);
          const savedTo = { runId: b.runId, startedAt: '2026-12-05T08:00:00.000Z', environment: 'DEV (Entwicklung)', failed: 2 };
          return res.end(`${JSON.stringify({ type: 'tool', text: '[tool] Running: @aem-test-automation/get_run_evidence\n[tool] status: Completed\n' })}\n`
            + `${JSON.stringify({ type: 'chunk', text: '**Kurzfazit:** Intensiv-Befund mit Belegen.\n\n- „Tools lädt“ weicht ab.\n- Sites lädt läuft in einen Timeout.' })}\n${JSON.stringify({ type: 'done', proposals: [], savedId: 'deep-1', savedTo })}\n`);
        }
        if (b.kind === 'auto' && failAuto > 0) {
          failAuto--;
          return res.end(`${JSON.stringify({ type: 'error', error: 'x', code: 'chat.dirMissing' })}\n`);
        }
        if (b.kind === 'auto') {
          const savedTo = { runId: b.runId, startedAt: '2026-12-05T08:00:00.000Z', environment: 'DEV (Entwicklung)', failed: 1 };
          return res.end(`${JSON.stringify({ type: 'chunk', text: 'Auswertung: Ein Test wurde übersprungen, weil LDAP fehlt.' })}\n${JSON.stringify({ type: 'done', proposals: [], savedId: 'saved-1', savedTo })}\n`);
        }
        if (String(b.message).includes('Ref-')) {
          const green = String(b.message).includes('Ref-Gruen');
          const ref = { runId: RUN_ID, startedAt: '2026-12-05T08:00:00.000Z', environment: 'DEV (Entwicklung)', failed: green ? 0 : 3,
            entry: { id: 's1', createdAt: '2026-12-05T09:00:00.000Z', service: 'Assistent (Kiro CLI)', text: 'Gespeicherter **Befund**', ...(String(b.message).includes('Ref-Intensiv') ? { mode: 'intensive' } : {}) } };
          return res.end(`${JSON.stringify({ type: 'chunk', text: 'Es gibt schon eine Auswertung.' })}\n${JSON.stringify({ type: 'done', proposals: [], savedRefs: [ref] })}\n`);
        }
        if (String(b.message).includes('Was war im letzten Lauf')) {
          const savedTo = { runId: RUN_ID, startedAt: '2026-12-05T08:00:00.000Z', environment: 'DEV (Entwicklung)' };
          return res.end(`${JSON.stringify({ type: 'chunk', text: 'Neu ausgewertet: 2 Fehler.' })}\n${JSON.stringify({ type: 'done', proposals: [], savedId: 'n1', savedTo })}\n`);
        }
        if (String(b.message).includes('Nochmal letzter Lauf')) {
          const ref = { runId: RUN_ID, startedAt: '2026-12-05T08:00:00.000Z', environment: 'DEV (Entwicklung)',
            entry: { id: 's1', createdAt: '2026-12-05T09:00:00.000Z', service: 'Assistent (Kiro CLI)', text: 'Gespeicherter **Befund**' } };
          return res.end(`${JSON.stringify({ type: 'chunk', text: 'Es gibt schon eine Auswertung.' })}\n${JSON.stringify({ type: 'done', proposals: [], savedRefs: [ref] })}\n`);
        }
        if (String(b.message).includes('Vergleiche')) {
          return res.end(`${JSON.stringify({ type: 'chunk', text: 'Vergleich.' })}\n${JSON.stringify({ type: 'done', proposals: [], notSaved: 'multiple' })}\n`);
        }
        if (String(b.message).includes('Zwischentext')) {
          // Zwischentext und erledigter Schritt, dann arbeitet der Testlotse weiter (Zug noch offen, bis der Test freigibt).
          res.write(`${JSON.stringify({ type: 'tool', text: '[tool] Running: @aem-test-automation/list_runs\n[tool] status: Completed\n' })}\n`);
          res.write(`${JSON.stringify({ type: 'chunk', text: 'Vorletzter Lauf: c149be35.' })}\n`);
          if (holdDeep) await holdDeep;
          return res.end(`${JSON.stringify({ type: 'chunk', text: '\n\nFertig.' })}\n${JSON.stringify({ type: 'done', proposals: [] })}\n`);
        }
        if (String(b.message).includes('Sammlung')) {
          res.write(`${JSON.stringify({ type: 'issueProposal', proposal: { id: 'i1', draft: ISSUE_DRAFT, preview: ISSUE_PREVIEW } })}\n`);
          return res.end(`${JSON.stringify({ type: 'chunk', text: 'Ich habe einen Eintrag vorbereitet.' })}\n${JSON.stringify({ type: 'done', proposals: [] })}\n`);
        }
        if (String(b.message).includes('Zweiter')) {
          return res.end(`${JSON.stringify({ type: 'chunk', text: 'Noch ein Vorschlag.' })}\n${JSON.stringify({ type: 'done', proposals: [{ ...PROPOSAL, id: 'p2' }] })}\n`);
        }
        if (String(b.message).includes('Direkt')) {
          // Direktstart durch den Server: Vorschlag kommt sofort mit Lauf-ID.
          activeId = RUN_ID;
          res.write(`${JSON.stringify({ type: 'proposal', proposal: { ...PROPOSAL, runId: RUN_ID } })}\n`);
          return res.end(`${JSON.stringify({ type: 'chunk', text: 'Der Smoketest läuft.' })}\n${JSON.stringify({ type: 'done', proposals: [{ ...PROPOSAL, runId: RUN_ID }] })}\n`);
        }
        if (String(b.message).includes('Problem')) {
          // Unbekanntes Werkzeug schlägt fehl, ein bekanntes wird gesperrt.
          const text = '[tool] Running: @aem-test-automation/mystery_tool\n[tool] status: Failed: @aem-test-automation/mystery_tool\n'
            + '[tool] Running: @aem-test-automation/start_run\n[denied] not allowed\n';
          return res.end(`${JSON.stringify({ type: 'tool', text })}\n${JSON.stringify({ type: 'chunk', text: 'Das ging nicht.' })}\n${JSON.stringify({ type: 'done', proposals: [] })}\n`);
        }
        res.write(`${JSON.stringify({ type: 'tool', text: '[tool] Running: @aem-test-automation/list_runs\n[tool] status: Completed\n' })}\n`);
        await new Promise((r) => setTimeout(r, 50));
        res.write(`${JSON.stringify({ type: 'chunk', text: 'Der letzte Lauf war **grün**.\n<img src=x onerror=alert(1)>' })}\n`);
        res.end(`${JSON.stringify({ type: 'done', proposals: String(b.message).includes('Smoke') ? [PROPOSAL] : [] })}\n`);
        return;
      }
      case '/api/run': runBodies.push(await body(req)); activeId = RUN_ID; return json({ id: RUN_ID });
      case `/api/run/${RUN_ID}/stream`:
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        // Wie der echte Server: Rückstand zuerst, danach live.
        res.write(`event: log\ndata: ${JSON.stringify(logSoFar)}\n\n`);
        streamRes = res;
        return;
      case `/api/run/${RUN_ID}/analysis`:
        return json({ failed: 2, groups: [
          { classId: 'layout', items: [{ title: 'Tools lädt', key: 'smoke.spec.ts|Tools lädt|smoke|', visual: true, evidence: { pixels: 1234 }, attachments: { expected: 'e.png', actual: 'a.png' } }] },
          { classId: 'functional', items: [{ title: 'Sites lädt', key: 'smoke.spec.ts|Sites lädt|smoke|', visual: false, errorSummary: 'Timeout 5000ms exceeded.\nzweite Zeile', attachments: {} }] },
        ] });
      case `/api/run/${RUN_ID}/report`: return json({ summary: { total: 0, passed: 0, failed: 0, skipped: 0, flaky: 0, durationMs: 0 }, rows: [] });
      default:
        if (url.pathname.startsWith('/api/')) return json({});
        return servePublic(res, url.pathname);
    }
  });
  base = await listenMock(server);
});
test.afterAll(() => closeMock(server));
test.beforeEach(() => {
  chatBodies = []; runBodies = []; streamRes?.end(); streamRes = null; logSoFar = ''; activeId = null; runsMeta = []; cancelPosts = 0; sessionExists = true; failAuto = 0; holdDeep = null; failDeep = false;
  issuePosts = []; issueReply = { status: 201, json: { id: 'PB-012', file: 'PB-012-wall.md', mode: 'new' } };
  engines = [{ id: 'kiro-cli', label: 'Kiro CLI', verified: true, available: true }, { id: 'claude-code', label: 'Claude Code', verified: false, available: false }];
});

test.describe('Cockpit: Reiter Testlotse', { tag: '@unit', annotation: { type: '_describe-en', description: 'Cockpit: Test guide tab' } }, () => {
  test('Testlotse ist der erste Reiter und die Startseite ohne Hash, mit KI-Kennzeichnung', async ({ page }) => {
    await page.goto(`${base}/`);
    await expect(page.getByRole('tab').first()).toHaveText('Testlotse KI');
    await expect(page.getByRole('tab').first().locator('.badge-ai')).toHaveText('KI');
    await expect(page.getByRole('tab', { name: 'Testlotse' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#tab-assistent')).toBeVisible();
    await expect(page).toHaveTitle('Testlotse · AEM Test-Cockpit');
    await expect(page.locator('#tab-assistent h2')).toHaveText('Testlotse KI');
    await expect(page.locator('#tab-assistent .badge-ai')).toHaveAttribute('title', /künstlichen Intelligenz/);
  });

  test('Vorschlag für die Problem-Sammlung: Karte mit Text, nichts wird ohne Klick geschrieben, Klick schreibt genau den gezeigten Entwurf', async ({ page }) => {
    await page.goto(`${base}/#/assistent`);
    await page.locator('#chat-input').fill('Nimm das in die Sammlung auf');
    await page.locator('#chat-input').press('Enter');
    const card = page.locator('.chat-issue[data-issue="i1"]');
    await expect(card).toContainText('Neuer Eintrag für die Problem-Sammlung');
    await expect(card).toContainText('PB-012-wall.md');
    await expect(card).toContainText('Status bestätigt');
    await expect(card.locator('details').first()).toContainText('# PB-012 Wall: HTTP 500');
    await expect(card.getByRole('button', { name: 'In die Sammlung aufnehmen' })).toBeEnabled();
    expect(issuePosts).toEqual([]); // ohne Klick nichts geschrieben
    await card.getByRole('button', { name: 'In die Sammlung aufnehmen' }).click();
    await expect(card).toContainText('Gespeichert als PB-012 (PB-012-wall.md).');
    await expect(card.getByRole('button')).toHaveCount(0);
    expect(issuePosts).toEqual([{ draft: ISSUE_DRAFT }]);
  });
  test('Vorschlag für die Problem-Sammlung: Server lehnt ab, Grund steht auf der Karte, Verwerfen schreibt nichts', async ({ page }) => {
    issueReply = { status: 409, json: { error: 'Es gibt schon einen ähnlichen Eintrag: PB-002.', code: 'issues.duplicate', params: { ids: 'PB-002' } } };
    await page.goto(`${base}/#/assistent`);
    await page.locator('#chat-input').fill('Nimm das in die Sammlung auf');
    await page.locator('#chat-input').press('Enter');
    const card = page.locator('.chat-issue[data-issue="i1"]');
    await card.getByRole('button', { name: 'In die Sammlung aufnehmen' }).click();
    await expect(card.locator('.chat-error')).toContainText('Es gibt schon einen ähnlichen Eintrag (PB-002)');
    await expect(card.getByRole('button', { name: 'In die Sammlung aufnehmen' })).toBeEnabled();
    await card.getByRole('button', { name: 'Verwerfen' }).click();
    await expect(card).toContainText('Verworfen.');
    expect(issuePosts).toHaveLength(1);
  });
  test('Startbild: Begrüßung mit drei Vorschlagskarten, Eingabe fokussiert, kein Laufbereich', async ({ page }) => {
    await page.goto(`${base}/#/assistent`);
    const welcome = page.locator('#chat-log .chat-welcome');
    await expect(welcome.getByRole('heading', { name: 'Was möchtest du wissen?' })).toBeVisible();
    await expect(welcome.locator('.chat-suggest')).toHaveCount(3);
    await expect(welcome.locator('.chat-suggest').first()).toBeEnabled();
    await expect(page.locator('#chat-input')).toBeFocused();
    await expect(page.locator('#chat-side')).toBeHidden();
    // Nach der ersten Nachricht ist das Startbild weg.
    await page.locator('#chat-input').fill('Was ist passiert?');
    await page.locator('#chat-input').press('Enter');
    await expect(page.locator('.chat-welcome')).toHaveCount(0);
    await expect(page.locator('#chat-input')).toBeFocused();
  });

  test('Mit der Tastatur bleibt der Fokus in der Reiterleiste: Pfeiltasten wandern weiter', async ({ page }) => {
    await page.goto(`${base}/#/ergebnisse`);
    await page.getByRole('tab', { name: 'Ergebnisse' }).focus();
    await page.keyboard.press('Home');
    await expect(page.getByRole('tab', { name: 'Testlotse' })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page).toHaveURL(/#\/testlauf$/);
  });

  test('Einstellungen: KI-Programm im Abschnitt „Künstliche Intelligenz“, nicht installiertes Programm gesperrt, Reiter nennt es mit Link', async ({ page }) => {
    await page.goto(`${base}/#/einstellungen`);
    await expect(page.getByRole('heading', { name: 'Allgemein' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Künstliche Intelligenz' })).toBeVisible();
    await expect(page.locator('#chat-engine option[value="kiro-cli"]')).toHaveText('Kiro CLI');
    await expect(page.locator('#chat-engine option[value="claude-code"]')).toBeDisabled();
    await expect(page.locator('#chat-notice')).toContainText('Kiro CLI');
    await expect(page.locator('#chat-notice')).not.toContainText('Agent');
    await page.goto(`${base}/#/assistent`);
    await expect(page.locator('#chat-engine-line')).toContainText('KI-Programm: Kiro CLI');
    await expect(page.locator('#chat-engine-line').getByRole('link', { name: 'ändern' })).toHaveAttribute('href', '#/einstellungen');
    await expect(page.locator('#chat-privacy')).toContainText('Kiro CLI');
    await expect(page.locator('#chat-privacy').getByRole('link', { name: 'Mehr dazu in den Einstellungen' })).toHaveAttribute('href', '#/einstellungen');
    // Pfeiltasten wandern weiter durch alle Reiter.
    await page.getByRole('tab', { name: 'Ergebnisse' }).click();
    await page.getByRole('tab', { name: 'Ergebnisse' }).press('ArrowRight');
    await expect(page).toHaveURL(/#\/assistent$/);
  });

  test('Frage senden: Antwort erscheint als Markdown ohne HTML, Arbeitsschritte in Klartext eingeklappt, Gespräch wird fortgesetzt', async ({ page }) => {
    await page.goto(`${base}/#/assistent`);
    await page.locator('#chat-input').fill('Was ist passiert?');
    await page.locator('#chat-input').press('Enter');
    const agent = page.locator('.chat-agent').last();
    await expect(agent.locator('.md strong')).toHaveText('grün');
    await expect(agent.locator('img')).toHaveCount(0);
    const steps = agent.locator('details.chat-steps');
    await expect(steps.locator('summary')).toHaveText('Arbeitsschritte (1)');
    await expect(steps).not.toHaveAttribute('open', '');
    await steps.locator('summary').click();
    await expect(agent.locator('.chat-tool')).toHaveText('Sieht sich die letzten Läufe an');
    await expect(page.locator('#chat-log')).not.toContainText('list_runs');
    expect(chatBodies[0]).toMatchObject({ engine: 'kiro-cli', message: 'Was ist passiert?', lang: 'de', sessionId: null });
    await expect(page.locator('#chat-send')).toBeEnabled();
    await page.locator('#chat-input').fill('Und weiter?');
    await page.locator('#chat-send').click();
    await expect(page.locator('.chat-agent')).toHaveCount(2);
    expect(chatBodies[1]).toMatchObject({ sessionId: 'sess-1' });
  });

  test('Sendetaste: Erstfrage nur ohne Wahl, Wahl „Schaltfläche“ macht aus Enter eine neue Zeile, Einstellung wirkt sofort', async ({ page }) => {
    await page.goto(`${base}/#/assistent`);
    const ask = page.locator('#chat-send-ask');
    const input = page.locator('#chat-input');
    await expect(ask).toBeVisible();
    await ask.locator('[data-chat-send="button"]').click();
    await expect(ask).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('aem-cockpit-chat-send'))).toBe('button');
    await page.reload();
    await expect(ask).toBeHidden();
    // Enter sendet nicht mehr: Es entsteht eine Zeile, die Schaltfläche sendet.
    await input.fill('Zeile 1');
    await input.press('Enter');
    await input.pressSequentially('Zeile 2');
    await expect(input).toHaveValue('Zeile 1\nZeile 2');
    expect(chatBodies).toHaveLength(0);
    await page.locator('#chat-send').click();
    await expect.poll(() => chatBodies.length).toBe(1);
    // Einstellungen: Wahl steht dort, ein Wechsel auf „Enter“ wirkt ohne Neuladen.
    await page.goto(`${base}/#/einstellungen`);
    await expect(page.locator('input[name="pref-chat-send"][value="button"]')).toBeChecked();
    await page.locator('input[name="pref-chat-send"][value="enter"]').check();
    await page.goto(`${base}/#/assistent`);
    await expect(input).toBeEnabled();
    await input.fill('Wieder Enter');
    await input.press('Enter');
    await expect.poll(() => chatBodies.length).toBe(2);
  });

  test('Vorschlag startet erst per Klick, mit sicheren Werten, und der Reiter bleibt offen', async ({ page }) => {
    await page.goto(`${base}/#/assistent`);
    await page.getByRole('button', { name: 'Starte den Smoketest auf DEV.' }).click();
    const card = page.locator('#chat-side .chat-proposal');
    await expect(page.locator('#chat-side')).toBeVisible();
    await expect(page.locator('#chat-side')).toContainText('Testlauf');
    await expect(page.locator('#chat-log .chat-ref')).toContainText('Testlauf auf DEV');
    await expect(page.locator('#chat-log .chat-ref')).toContainText('Details im Bereich „Testlauf“');
    await expect(page.locator('#chat-log .chat-proposal')).toHaveCount(0);
    await expect(card).toContainText('DEV (Entwicklung)');
    await expect(card).toContainText('smoke.spec.ts');
    expect(runBodies).toEqual([]);
    await card.getByRole('button', { name: 'Lauf starten' }).click();
    await expect(page.locator('#chat-side .chat-run')).toBeVisible();
    await expect(page).toHaveURL(/#\/assistent$/);
    expect(runBodies).toHaveLength(1);
    expect(runBodies[0]).toMatchObject({
      environment: ENVS[0], files: ['smoke.spec.ts'], projects: ['smoke'], updateSnapshots: false, headed: false, workers: 1,
    });
  });

  test('Fehler des Servers erscheint verständlich, ohne Programm ist das Eingabefeld gesperrt', async ({ page }) => {
    await page.goto(`${base}/#/assistent`);
    await page.locator('#chat-input').fill('besetzt');
    await page.locator('#chat-send').click();
    await expect(page.locator('.chat-error')).toHaveText('Der Testlotse beantwortet gerade eine andere Nachricht.');

    engines = [{ id: 'kiro-cli', label: 'Kiro CLI', verified: true, available: false }];
    await page.evaluate(() => sessionStorage.clear()); // sonst käme das Gespräch von oben zurück und das Startbild fehlt
    await page.goto(`${base}/?x=1#/assistent`);
    await expect(page.locator('#chat-privacy')).toContainText('Es ist kein KI-Programm installiert');
    await expect(page.locator('#chat-privacy').getByRole('link', { name: 'Zu den Einstellungen' })).toHaveAttribute('href', '#/einstellungen');
    await expect(page.locator('#chat-input')).toBeDisabled();
    await expect(page.locator('.chat-suggest').first()).toBeDisabled();
  });

  test('Arbeitsschritte: fehlgeschlagene und gesperrte Schritte stehen offen und in Klartext, nie mit Werkzeugnamen', async ({ page }) => {
    await page.goto(`${base}/#/assistent`);
    await page.locator('#chat-input').fill('Gibt es ein Problem?');
    await page.locator('#chat-input').press('Enter');
    const steps = page.locator('details.chat-steps');
    await expect(steps).toHaveAttribute('open', '');
    await expect(steps.locator('.chat-tool').nth(0)).toHaveText('Ein Schritt ist fehlgeschlagen: Arbeitsschritt');
    await expect(steps.locator('.chat-tool').nth(1)).toHaveText('Das war nicht erlaubt: Bereitet einen Testlauf vor');
    await expect(page.locator('#chat-log')).not.toContainText(/mystery_tool|start_run/);
  });

  test('Laufbereich: erscheint erst mit dem Vorschlag, ist unter 900 px über dem Gespräch', async ({ page }) => {
    await page.setViewportSize({ width: 1300, height: 900 });
    await page.goto(`${base}/#/assistent`);
    await page.locator('.chat-suggest').nth(2).click();
    const side = page.locator('#chat-side');
    await expect(side).toBeVisible();
    const wide = { chat: await page.locator('.chat-card').boundingBox(), side: await side.boundingBox() };
    expect(wide.side!.x).toBeGreaterThan(wide.chat!.x + wide.chat!.width - 1);
    await page.setViewportSize({ width: 700, height: 900 });
    const narrow = { chat: await page.locator('.chat-card').boundingBox(), side: await side.boundingBox() };
    expect(narrow.side!.y).toBeLessThan(narrow.chat!.y);
  });

  /** Zweiter Vorschlag im selben Gespräch (Id p2) über die Eingabe. */
  async function secondProposal(page: import('@playwright/test').Page) {
    await page.locator('#chat-input').fill('Zweiter Vorschlag bitte');
    await page.locator('#chat-input').press('Enter');
    await expect(page.locator('#chat-runs [data-proposal="p2"]')).toBeVisible();
  }

  test('Laufbereich: neuester Eintrag unten und im Blick, älterer beendeter eingeklappt (Zustand bleibt nach Neuladen)', async ({ page }) => {
    await page.setViewportSize({ width: 1300, height: 600 });
    await page.goto(`${base}/#/assistent`);
    await page.getByRole('button', { name: 'Starte den Smoketest auf DEV.' }).click();
    await expect(page.locator('#chat-runs [data-proposal="p1"]')).toBeVisible();
    await secondProposal(page);
    const entries = page.locator('#chat-runs > *');
    await expect(entries).toHaveCount(2);
    // Reihenfolge alt, neu: oben die Kopfzeile des älteren Vorschlags, unten die offene Karte.
    await expect(entries.nth(0)).toHaveAttribute('data-old', 'p1');
    await expect(entries.nth(1)).toHaveAttribute('data-proposal', 'p2');
    await expect(entries.nth(1)).toBeInViewport();
    const old = page.locator('details.chat-old');
    await expect(old).not.toHaveAttribute('open', '');
    await old.locator('summary').click();
    await expect(old).toHaveAttribute('open', '');
    // Das toggle-Ereignis kommt asynchron: erst reloaden, wenn der Zustand gespeichert ist.
    await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('aem-cockpit-chat-v1') || '{}').oldOpen?.p1)).toBe(true);
    await page.reload();
    await expect(page.locator('details.chat-old')).toHaveAttribute('open', '');
  });

  test('Laufbereich: ein laufender Lauf bleibt offen, auch wenn danach ein weiterer Vorschlag kommt', async ({ page }) => {
    await startViaProposal(page);
    pushLog(LOG_START);
    await secondProposal(page);
    await expect(page.locator('details.chat-old')).toHaveCount(0);
    await expect(page.locator('#chat-runs > .chat-run')).toBeVisible();
    // Nach dem Ende ist der Lauf nicht mehr der neueste und klappt zu.
    endRun('passed');
    await expect(page.locator('details.chat-old > summary .chat-run-status')).toHaveText('bestanden');
    await expect(page.locator('details.chat-old')).not.toHaveAttribute('open', '');
  });

  /** Startet über den Vorschlag „Smoketest auf DEV“ und wartet auf den verbundenen Strom. */
  async function startViaProposal(page: import('@playwright/test').Page) {
    await page.goto(`${base}/#/assistent`);
    await page.getByRole('button', { name: 'Starte den Smoketest auf DEV.' }).click();
    await page.locator('.chat-proposal').getByRole('button', { name: 'Lauf starten' }).click();
    await expect.poll(() => streamRes !== null).toBe(true);
  }

  test('Fortschritt live im Reiter: Zähler, laufender Test, Grund in der Liste, danach genau eine Auswertung', async ({ page }) => {
    await startViaProposal(page);
    pushLog(LOG_START);
    const card = page.locator('.chat-run');
    await expect(card).toContainText('2 von 3 Tests fertig');
    await expect(card).toContainText('Läuft gerade: Tools lädt');
    await expect(card).toContainText('1 bestanden · 0 fehlgeschlagen · 1 übersprungen (Gründe in der Liste)');
    await expect(card.locator('progress')).toHaveAttribute('value', '2');
    // Zwischen zwei Tests bleibt die Zeile stehen (zuletzt gestarteter Test), statt kurz zu verschwinden.
    pushLog('  ✓ 1.0s\n');
    await expect(card).toContainText('3 von 3 Tests fertig');
    await expect(card).toContainText('Läuft gerade: Tools lädt');
    await card.locator('summary').click();
    await expect(card.locator('.chat-run-list')).toContainText('Grund: LDAP ist auf DEV nicht angebunden');
    await expect(page).toHaveURL(/#\/assistent$/);
    expect(autoTurns()).toHaveLength(0);

    pushLog('\n✓ Lauf passed nach 3.0s\n');
    endRun('passed');
    await expect(card.locator('.chat-run-status')).toHaveText('bestanden');
    await expect.poll(() => autoTurns().length).toBe(1);
    expect(String(autoTurns()[0].message)).toContain(RUN_ID);
    await expect(page.locator('.chat-note')).toHaveText('Auswertung des Laufs');
    await expect(page.locator('.chat-agent').last()).toContainText('Auswertung: Ein Test wurde übersprungen');
    // Die Auswertung wird mit der Lauf-ID geschickt und am Lauf gespeichert.
    expect(autoTurns()[0].runId).toBe(RUN_ID);
    await expect(card.locator('.chat-run-saved')).toHaveText('Auswertung am Lauf gespeichert (Fehleranalyse, Historie, Bericht).');
    await expect(card.getByRole('link', { name: 'Gespeicherte Auswertung' })).toHaveAttribute('href', `#/ergebnisse/analyse/${RUN_ID}`);
    // Aufklapp-Zustand bleibt nach dem Ende, und es folgt keine zweite Auswertung.
    await expect(page.locator('.chat-run-list')).toHaveAttribute('open', '');
    await quiet(page, 300);
    expect(autoTurns()).toHaveLength(1);
    await expect(page).toHaveURL(/#\/assistent$/);
  });

  test('Abbrechen: ruft den Abbruch auf, zeigt den festen Hinweis mit Zahl und fragt den Agenten nicht', async ({ page }) => {
    await startViaProposal(page);
    pushLog(LOG_START);
    await expect(page.locator('.chat-run')).toContainText('2 von 3 Tests fertig');
    await page.getByRole('button', { name: 'Lauf abbrechen' }).click();
    await expect.poll(() => cancelPosts).toBe(1);
    pushLog('  ⊘ abgebrochen 0.5s\n');
    endRun('cancelled');
    await expect(page.locator('.chat-run-note')).toHaveText(
      'Der Lauf wurde abgebrochen. Deshalb gibt es keinen vollständigen Bericht und keine Auswertung. Bis zum Abbruch fertig: 3 von 3 Tests (siehe Liste).',
    );
    await quiet(page, 300);
    expect(autoTurns()).toHaveLength(0);
    expect(chatBodies).toHaveLength(1);
  });

  test('Direktstart: Ein Vorschlag mit Lauf-ID zeigt sofort den Fortschritt, ohne Klick', async ({ page }) => {
    await page.goto(`${base}/#/assistent`);
    await page.locator('#chat-input').fill('Direkt den Smoketest auf DEV laufen lassen');
    await page.locator('#chat-input').press('Enter');
    await expect(page.locator('.chat-run')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Lauf starten' })).toHaveCount(0);
    await expect.poll(() => streamRes !== null).toBe(true);
    pushLog(LOG_START);
    await expect(page.locator('.chat-run')).toContainText('2 von 3 Tests fertig');
    expect(runBodies).toEqual([]); // gestartet hat der Server, nicht der Browser
  });

  test('Neuladen während des Laufs: Gespräch und Fortschritt bleiben, die Auswertung kommt danach genau einmal', async ({ page }) => {
    await startViaProposal(page);
    pushLog(LOG_START);
    await expect(page.locator('.chat-run')).toContainText('2 von 3 Tests fertig');
    streamRes = null;
    await page.reload();
    await expect(page.locator('.chat-user')).toHaveText(/Starte den Smoketest auf DEV\./);
    await expect.poll(() => streamRes !== null).toBe(true);
    await expect(page.locator('.chat-run')).toContainText('2 von 3 Tests fertig');
    pushLog('  ✘ 2.0s\n\n✘ Lauf failed nach 3.0s\n');
    endRun('failed');
    await expect.poll(() => autoTurns().length).toBe(1);
    await expect(page.locator('.chat-run-status')).toHaveText('fehlgeschlagen');
    await page.reload();
    await expect(page.locator('.chat-agent').last()).toContainText('Auswertung');
    await quiet(page, 400);
    expect(autoTurns()).toHaveLength(1);
  });

  test('Neuladen: Ein inzwischen abgebrochener Lauf zeigt den Hinweis, eine unbekannte Sitzung beginnt neu', async ({ page }) => {
    await startViaProposal(page);
    pushLog(LOG_START);
    await expect(page.locator('.chat-run')).toContainText('2 von 3 Tests fertig');
    // Während die Seite weg ist, endet der Lauf mit Abbruch.
    activeId = null;
    runsMeta = [{ id: RUN_ID, status: 'cancelled' }];
    streamRes = null;
    await page.reload();
    await expect(page.locator('.chat-run-note')).toContainText('Der Lauf wurde abgebrochen.');
    await quiet(page, 300);
    expect(autoTurns()).toHaveLength(0);

    sessionExists = false;
    await page.reload();
    await expect(page.locator('.chat-note')).toHaveText('Das Cockpit wurde neu gestartet. Das Gespräch beginnt neu.');
    await expect(page.locator('.chat-user')).toHaveCount(0);
  });

  test('Auswertung: deutliche Anzeige während der Auswertung, bei Fehler Hinweis und „Auswertung erneut anfordern“', async ({ page }) => {
    failAuto = 1;
    await startViaProposal(page);
    pushLog(`${LOG_START}  ✓ 1.0s\n\n✓ Lauf passed nach 3.0s\n`);
    endRun('passed');
    await expect.poll(() => autoTurns().length).toBe(1);
    const box = page.locator('.chat-run-eval');
    await expect(box).toContainText('Die Auswertung ist fehlgeschlagen.');
    await expect(page.locator('.chat-error')).toHaveText('Der Arbeitsordner des Gesprächs fehlt. Bitte erneut versuchen.');
    await box.getByRole('button', { name: 'Auswertung erneut anfordern' }).click();
    await expect.poll(() => autoTurns().length).toBe(2);
    await expect(page.locator('.chat-agent').last()).toContainText('Auswertung: Ein Test wurde übersprungen');
    await expect(page.locator('.chat-run-eval')).toHaveCount(0);
  });

  test('Direktlinks: Laufkarte öffnet Ergebnisse und Analyse dieses Laufs im selben Tab', async ({ page }) => {
    await startViaProposal(page);
    pushLog(`${LOG_START}  ✘ 2.0s\n\n✘ Lauf failed nach 3.0s\n`);
    endRun('failed');
    const card = page.locator('.chat-run');
    await expect(card.locator('.chat-run-status')).toHaveText('fehlgeschlagen');
    const results = card.getByRole('link', { name: 'Ergebnisse dieses Laufs' });
    await expect(results).toHaveAttribute('href', `#/ergebnisse/lauf/${RUN_ID}`);
    await expect(results).not.toHaveAttribute('target', /.+/);
    const analysis = card.getByRole('link', { name: 'Fehleranalyse mit Bildvergleich' });
    await expect(analysis).toHaveAttribute('href', `#/ergebnisse/analyse/${RUN_ID}`);
    await expect(analysis).not.toHaveAttribute('target', /.+/);
    await expect(page).toHaveURL(/#\/assistent$/);
  });

  test('Laufkarte nach einem Fehlschlag: Zahlen und Links, keine Liste der Fehlschläge (die steht in Ergebnissen und Fehleranalyse)', async ({ page }) => {
    await startViaProposal(page);
    pushLog(`${LOG_START}  ✘ 2.0s\n\n✘ Lauf failed nach 3.0s\n`);
    endRun('failed');
    const card = page.locator('.chat-run');
    await expect(card.locator('.chat-run-status')).toHaveText('fehlgeschlagen');
    await expect(card.locator('[data-part="counts"]')).toContainText('fehlgeschlagen');
    await expect(card.getByRole('link', { name: 'Fehleranalyse mit Bildvergleich' })).toBeVisible();
    await expect(page.locator('#chat-side .chat-fails, #chat-side .chat-fail-msg')).toHaveCount(0);
    // Die einklappbare Testliste mit dem Verlauf bleibt, aber ohne eigene Bildvergleich-Links.
    await card.locator('summary').click();
    await expect(card.locator('.chat-run-list li')).not.toHaveCount(0);
    await expect(card.locator('.chat-run-list').getByRole('link')).toHaveCount(0);
  });

  /** Lauf mit Fehler bis zur fertigen Erstauswertung: Karte und Auswertung zeigen den Knopf „Intensiv analysieren“. */
  async function failedRunEvaluated(page: import('@playwright/test').Page) {
    await startViaProposal(page);
    pushLog(`${LOG_START}  ✘ 2.0s\n\n✘ Lauf failed nach 3.0s\n`);
    endRun('failed');
    await expect(page.locator('.chat-agent').last()).toContainText('Auswertung: Ein Test wurde übersprungen');
    return page.locator('#chat-side .chat-run');
  }
  const deepDialog = (page: import('@playwright/test').Page) => page.locator('#chat-deep-dialog');
  const deepBodies = () => chatBodies.filter((b) => b.mode === 'intensive');

  test('Intensiv-Analyse: Knopf auf der Laufkarte und unter der Erstauswertung, Dialog mit Vorwarnung, Abbrechen sendet nichts', async ({ page }) => {
    const card = await failedRunEvaluated(page);
    const button = card.getByRole('button', { name: 'Intensiv analysieren' });
    await expect(button).toBeEnabled();
    await expect(page.locator('#chat-log .chat-saved').getByRole('button', { name: 'Intensiv analysieren' })).toBeEnabled();
    await button.click();
    const dlg = deepDialog(page);
    await expect(dlg.getByRole('heading', { name: 'Intensiv-Analyse' })).toBeVisible();
    await expect(dlg).toContainText('einige Minuten');
    await expect(dlg).toContainText('Testnamen, Fehlermeldungen und Messwerte gehen an den Dienst hinter Kiro CLI.');
    // Screenshots: Standard aus; dieses Programm unterstützt keine Bilder, also gesperrt mit Hinweis.
    await expect(dlg.getByRole('checkbox')).not.toBeChecked();
    await expect(dlg.getByRole('checkbox')).toBeDisabled();
    await expect(dlg).toContainText('ohne Screenshots möglich');
    await dlg.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dlg).toBeHidden();
    await button.click();
    await page.keyboard.press('Escape');
    await expect(dlg).toBeHidden();
    expect(deepBodies()).toHaveLength(0);
  });

  test('Intensiv-Analyse starten: Anfrage als auto-Zug mit Lauf-ID, Notiz, Wartetext, Ergebnis am Lauf gespeichert, Knopf währenddessen gesperrt', async ({ page }) => {
    const card = await failedRunEvaluated(page);
    let release!: () => void;
    holdDeep = new Promise<void>((r) => { release = r; });
    await card.getByRole('button', { name: 'Intensiv analysieren' }).click();
    await deepDialog(page).getByRole('button', { name: 'Intensiv analysieren' }).click();
    await expect.poll(() => deepBodies().length).toBe(1);
    expect(deepBodies()[0]).toMatchObject({
      kind: 'auto', mode: 'intensive', runId: RUN_ID, images: false, lang: 'de', message: `Analysiere den Testlauf ${RUN_ID} intensiv.`,
    });
    await expect(page.locator('.chat-note').last()).toHaveText('Intensiv-Analyse des Laufs');
    await expect(page.locator('.chat-waiting')).toContainText('Intensiv-Analyse läuft, das kann einige Minuten dauern');
    await expect(card.getByRole('button', { name: 'Intensiv analysieren' })).toBeDisabled();
    await expect(page.locator('#chat-log .chat-saved').getByRole('button', { name: 'Intensiv analysieren' })).toBeDisabled();
    release();
    const last = page.locator('.chat-agent').last();
    await expect(last.locator('.md strong')).toHaveText('Kurzfazit:');
    await expect(last.locator('details.chat-steps summary')).toHaveText('Arbeitsschritte (1)');
    await expect(last.locator('.chat-saved')).toContainText('Intensiv-Analyse am Lauf gespeichert');
    await expect(last.locator('[data-deep]')).toHaveCount(0); // nach einer Intensiv-Analyse kein weiterer Knopf
    await expect(card.locator('.chat-run-saved')).toHaveText('Intensiv-Analyse am Lauf gespeichert (Fehleranalyse, Historie, Bericht).');
    await expect(card.getByRole('button', { name: 'Intensiv analysieren' })).toBeEnabled();
    expect(autoTurns().filter((b) => b.mode !== 'intensive')).toHaveLength(1); // die Erstauswertung wird nicht wiederholt
  });

  test('Betroffene Tests: Testnamen in der Antwort verlinkt, Liste darunter, Klick springt zum Test in der Fehleranalyse', async ({ page }) => {
    const card = await failedRunEvaluated(page);
    // Erstauswertung: Die KI nennt keinen Test, die Liste zeigt sie trotzdem.
    const first = page.locator('.chat-agent').last();
    const list = first.locator('.affected-tests');
    await expect(list.locator('.affected-title')).toHaveText('Betroffene Tests (2)');
    await expect(list.getByRole('link', { name: 'Tools lädt' })).toHaveAttribute('href', `#/ergebnisse/analyse/${RUN_ID}?test=${encodeURIComponent('smoke.spec.ts|Tools lädt|smoke|')}`);
    await expect(list.getByRole('link', { name: 'Bildvergleich' })).toHaveAttribute('target', '_blank');
    await expect(list).toContainText('Layout-Abweichung');
    await expect(list).toContainText('Funktionsfehler');

    // Intensiv-Analyse: Namen im Text werden zu Links (Bildtest zum Bildvergleich, Funktionstest zur Fehleranalyse).
    await card.getByRole('button', { name: 'Intensiv analysieren' }).click();
    await deepDialog(page).getByRole('button', { name: 'Intensiv analysieren' }).click();
    const deep = page.locator('.chat-agent').last();
    await expect(deep.locator('.md .test-link')).toHaveCount(2);
    await expect(deep.locator('.md').getByRole('link', { name: 'Tools lädt' })).toHaveAttribute('href', `#/ergebnisse/vergleich/${RUN_ID}?item=${encodeURIComponent('smoke.spec.ts|Tools lädt|smoke|')}`);
    const sites = deep.locator('.md').getByRole('link', { name: 'Sites lädt' });
    await expect(sites).toHaveAttribute('href', `#/ergebnisse/analyse/${RUN_ID}?test=${encodeURIComponent('smoke.spec.ts|Sites lädt|smoke|')}`);
    await expect(deep.locator('.affected-tests li')).toHaveCount(2);

    await sites.click();
    await expect(page.locator('#res-analysis')).toBeVisible();
    const item = page.locator(`#ana-groups details[data-key="smoke.spec.ts|Sites lädt|smoke|"]`);
    await expect(item).toHaveAttribute('open', '');
    await expect(item).toHaveClass(/\bis-flash\b/);
    await expect(item.locator('summary')).toBeFocused();
    // Zurück im Testlotsen ist alles noch da.
    await page.getByRole('tab', { name: 'Testlotse' }).click();
    await expect(page.locator('.chat-agent').last().locator('.md .test-link')).toHaveCount(2);
  });

  test('Intensiv-Analyse scheitert: Fehler im Verlauf, die Erstauswertung bleibt gültig, Knopf wieder frei', async ({ page }) => {
    const card = await failedRunEvaluated(page);
    failDeep = true;
    await card.getByRole('button', { name: 'Intensiv analysieren' }).click();
    await deepDialog(page).getByRole('button', { name: 'Intensiv analysieren' }).click();
    await expect(page.locator('.chat-error').last()).toHaveText('Das KI-Programm hat einen Fehler gemeldet: kaputt');
    await expect(card.locator('.chat-run-eval')).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Auswertung erneut anfordern' })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Intensiv analysieren' })).toBeEnabled();
  });

  test('Intensiv-Analyse mit Screenshots: Haken nur bei Programm mit Bildunterstützung, Standard aus, Anfrage mit images:true', async ({ page }) => {
    engines = [{ id: 'kiro-cli', label: 'Kiro CLI', verified: true, available: true, images: true } as (typeof engines)[number]];
    const card = await failedRunEvaluated(page);
    await card.getByRole('button', { name: 'Intensiv analysieren' }).click();
    const dlg = deepDialog(page);
    const box = dlg.getByRole('checkbox', { name: /Screenshots mitsenden/ });
    await expect(box).toBeEnabled();
    await expect(box).not.toBeChecked();
    await expect(dlg).toContainText('Ganze Bilder gehen an den Dienst hinter Kiro CLI');
    await box.check();
    await dlg.getByRole('button', { name: 'Intensiv analysieren' }).click();
    await expect.poll(() => deepBodies().length).toBe(1);
    expect(deepBodies()[0]).toMatchObject({ mode: 'intensive', images: true });
    // Beim nächsten Öffnen ist der Haken wieder aus (Einwilligung je Start).
    await expect(page.locator('.chat-agent').last().locator('.md strong')).toHaveText('Kurzfazit:');
    await card.getByRole('button', { name: 'Intensiv analysieren' }).click();
    await expect(box).not.toBeChecked();
  });

  test('Arbeitet nach einem Zwischentext weiter: Drehsymbol und Laufzeit bleiben sichtbar, kein Haken, bis die Antwort fertig ist', async ({ page }) => {
    let release = () => {};
    holdDeep = new Promise<void>((r) => { release = r; });
    await page.goto(`${base}/#/assistent`);
    await page.locator('#chat-input').fill('Zwischentext bitte');
    await page.locator('#chat-input').press('Enter');
    const agent = page.locator('.chat-agent').last();
    await expect(agent.locator('.md')).toContainText('Vorletzter Lauf');
    await expect(agent.locator('.chat-waiting .spinner')).toBeVisible();
    await expect(agent.locator('[data-live-elapsed]')).toHaveText(/^\d+:\d{2}$/);
    await expect(agent.locator('.chat-steps summary use')).toHaveAttribute('href', '#i-activity');
    release();
    await expect(agent.locator('.md')).toContainText('Fertig.');
    await expect(agent.locator('.chat-waiting')).toHaveCount(0);
    await expect(agent.locator('.chat-steps summary use')).toHaveAttribute('href', '#i-check');
  });
  test('Gespeicherte Auswertung: Etikett „Intensiv“ und Knopf neben „Erneut auswerten“, auch bei einem Lauf ohne Fehler', async ({ page }) => {
    await page.goto(`${base}/#/assistent`);
    const ask = async (text: string) => {
      await page.locator('#chat-input').fill(text);
      await page.locator('#chat-input').press('Enter');
      await expect(page.locator('#chat-send')).toBeEnabled();
    };
    await ask('Ref-Intensiv bitte');
    let ref = page.locator('.chat-agent').last().locator('.chat-saved-ref');
    await expect(ref.locator('summary')).toContainText('Gespeicherte Auswertung vom');
    await expect(ref.locator('summary')).toContainText('· Intensiv');
    await ref.locator('summary').click();
    await expect(ref.getByRole('button', { name: 'Erneut auswerten' })).toBeVisible();
    await expect(ref.getByRole('button', { name: 'Intensiv analysieren' })).toBeVisible();
    await ref.getByRole('button', { name: 'Intensiv analysieren' }).click();
    await expect(deepDialog(page)).toBeVisible();
    await deepDialog(page).getByRole('button', { name: 'Abbrechen' }).click();

    await ask('Ref-Gruen bitte');
    ref = page.locator('.chat-agent').last().locator('.chat-saved-ref');
    await ref.locator('summary').click();
    await expect(ref.getByRole('button', { name: 'Erneut auswerten' })).toBeVisible();
    await expect(ref.locator('[data-deep]')).toHaveCount(1);
    await expect(ref.locator('summary')).not.toContainText('Intensiv');
  });

  test('Fehleranalyse aus dem Testlotsen öffnen und zurück: Gespräch und Lauf sind noch da, kein Startbild', async ({ page }) => {
    await startViaProposal(page);
    pushLog(`${LOG_START}  ✘ 2.0s\n\n✘ Lauf failed nach 3.0s\n`);
    endRun('failed');
    const card = page.locator('#chat-side .chat-run');
    await expect(card.locator('.chat-run-status')).toHaveText('fehlgeschlagen');
    // Gleicher Browser-Tab: Ein neuer Tab hätte einen leeren Speicher und zeigte das Startbild.
    await card.getByRole('link', { name: 'Fehleranalyse mit Bildvergleich' }).click();
    await expect(page).toHaveURL(new RegExp(`#/ergebnisse/analyse/${RUN_ID}$`));
    await expect(page.locator('#tab-assistent')).toBeHidden();
    await page.getByRole('tab', { name: 'Testlotse' }).click();
    await expect(page.locator('.chat-user')).toHaveCount(1);
    await expect(page.locator('.chat-welcome')).toHaveCount(0);
    await expect(card.locator('.chat-run-status')).toHaveText('fehlgeschlagen');
    // Auch die Zurück-Taste des Browsers führt ins unveränderte Gespräch.
    await card.getByRole('link', { name: 'Ergebnisse dieses Laufs' }).click();
    await page.goBack();
    await expect(page.locator('.chat-user')).toHaveCount(1);
    await expect(page.locator('.chat-welcome')).toHaveCount(0);
  });

  test('Adresse #/ergebnisse/lauf/<id> zeigt genau diesen Lauf, unbekannter Lauf meldet sich', async ({ page }) => {
    runsMeta = [{ id: RUN_ID, status: 'passed', startedAt: new Date().toISOString(), environment: 'DEV (Entwicklung)' }];
    await page.goto(`${base}/#/ergebnisse/lauf/${RUN_ID}`);
    await expect(page.locator('#tab-ergebnisse')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Ergebnisse' })).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(new RegExp(`#/ergebnisse/lauf/${RUN_ID}$`));
    runsMeta = [];
    await page.goto(`${base}/#/ergebnisse/lauf/99999999-9999-4999-8999-999999999999`);
    await expect(page.locator('#toast')).toHaveText('Diesen Lauf gibt es nicht mehr.');
  });

  test('Eigene Frage: neue Auswertung zeigt „am Lauf gespeichert“, vorhandene wird angezeigt und lässt sich erneut auswerten', async ({ page }) => {
    await page.goto(`${base}/#/assistent`);
    const ask = async (text: string) => {
      await page.locator('#chat-input').fill(text);
      await page.locator('#chat-input').press('Enter');
      await expect(page.locator('#chat-send')).toBeEnabled();
    };
    await ask('Was war im letzten Lauf?');
    const saved = page.locator('.chat-agent').last().locator('.chat-saved');
    await expect(saved).toContainText('Am Lauf gespeichert');
    await expect(saved).toContainText('DEV');
    await expect(saved.getByRole('link', { name: 'In der Fehleranalyse öffnen' })).toHaveAttribute('href', `#/ergebnisse/analyse/${RUN_ID}`);

    await ask('Nochmal letzter Lauf, was war da?');
    const ref = page.locator('.chat-agent').last().locator('.chat-saved-ref');
    await expect(ref.locator('summary')).toContainText('Gespeicherte Auswertung vom');
    await expect(ref.locator('summary')).toContainText('Assistent (Kiro CLI)');
    await ref.locator('summary').click();
    await expect(ref.locator('.md strong')).toHaveText('Befund');
    await ref.getByRole('button', { name: 'Erneut auswerten' }).click();
    await expect.poll(() => autoTurns().length).toBe(1);
    expect(autoTurns()[0]).toMatchObject({ runId: RUN_ID, kind: 'auto' });
    expect(String(autoTurns()[0].message)).toContain('Ignoriere gespeicherte Auswertungen');
    await expect(page.locator('.chat-note').last()).toHaveText('Neue Auswertung');

    await ask('Vergleiche die letzten zwei Läufe');
    await expect(page.locator('.chat-agent').last().locator('.chat-saved')).toHaveText('Nicht gespeichert: Die Antwort betrifft mehrere Läufe.');
  });
});
