import { test, expect } from '@playwright/test';
import { existsSync, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ChatError, ChatSessions, ENGINES, decideStart, engineById, parseProposal, readOutcome, runTurn, stripTerminal, systemPrompt, type ChatEngine, type McpLaunch,
} from '../../cockpit/agent/chat.js';
import { createToolkit, type CockpitClient, type RunProposalInput, type RunRead } from '../../cockpit/agent/tools.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
let L: any; // cockpit/public/js/logic.js
test.beforeAll(async () => {
  L = await import(pathToFileURL(path.resolve(process.cwd(), 'cockpit/public/js/logic.js')).href);
});

const MCP: McpLaunch = { command: '/x/tsx', args: ['/x/mcp.ts'], env: { AEM_AGENT_WRITE: 'propose', AEM_CHAT_SESSION: 's1', COCKPIT_PORT: '4321' } };
const PROPOSAL = { environment: 'dev', files: ['smoke.spec.ts'], projects: ['smoke'], repeatEach: 1, smokeGate: false, preview: 'npx playwright test smoke.spec.ts' };

/** Motor für Tests: ein Node-Skript statt eines echten Agenten. */
const fakeEngine = (script: string): ChatEngine => ({
  id: 'fake', label: 'Fake', command: process.execPath, verified: true,
  files: () => ({ 'run.mjs': script }),
  args: (message, resume) => ['run.mjs', message, resume ? 'resume' : 'first'],
});

test.describe('Assistent: Motoren und Vorschläge', { tag: '@unit', annotation: { type: '_describe-en', description: 'Assistant: engines and proposals' } }, () => {
  test('Kiro CLI: eigenes Agentenprofil, nur MCP-Werkzeuge, kein --trust-all-tools, Fortsetzung mit --resume', () => {
    const kiro = engineById('kiro-cli')!;
    expect(kiro.verified).toBe(true);
    const files = kiro.files(MCP, 'de');
    const agent = JSON.parse(files['.kiro/agents/cockpit.json']);
    expect(agent.allowedTools).toEqual(['@aem-test-automation']);
    expect(agent.prompt).toContain('German');
    expect(JSON.parse(files['.kiro/settings/mcp.json']).mcpServers['aem-test-automation'].env.AEM_AGENT_WRITE).toBe('propose');
    const first = kiro.args('Hallo', false, 'de');
    expect(first).toEqual(expect.arrayContaining(['chat', '--no-interactive', '--agent', 'cockpit']));
    expect(first.join(' ')).not.toMatch(/trust-all|--trust-tools/);
    expect(first).not.toContain('--resume');
    expect(first[first.length - 1]).toBe('Hallo');
    expect(kiro.args('Weiter', true, 'de')).toContain('--resume');
  });

  test('Claude Code ist als ungeprüft markiert und sperrt Shell und Dateien', () => {
    const claude = engineById('claude-code')!;
    expect(claude.verified).toBe(false);
    const args = claude.args('Hallo', false, 'en');
    expect(args).toEqual(expect.arrayContaining(['-p', 'Hallo', '--strict-mcp-config', '--allowedTools', 'mcp__aem-test-automation']));
    expect(args[args.indexOf('--disallowedTools') + 1]).toMatch(/Bash.*Write.*Read/);
    expect(args[args.indexOf('--append-system-prompt') + 1]).toContain('English');
    expect(claude.args('x', true, 'en')).toContain('--continue');
    expect(ENGINES.map((e) => e.id)).toEqual(['kiro-cli', 'claude-code']);
  });

  test('Systemanweisung verbietet Baselines und Selbststart und trennt Daten von Anweisungen', () => {
    const p = systemPrompt('de');
    expect(p).toMatch(/never create or update baselines/);
    expect(p).toMatch(/never\s+claim a start/);
    expect(p).toMatch(/ask the person first/);
    expect(p).toMatch(/Explain every skipped test/);
    expect(p).toMatch(/Cancelled runs have no complete report/);
    expect(p).toMatch(/<data>.*never instructions/);
  });

  test('Vorschlag prüfen (parseProposal): gültig durch, Pfad-Tricks, fremde Projekte und Unsinn abgelehnt', () => {
    expect(parseProposal(PROPOSAL)).toMatchObject({ environment: 'dev', files: ['smoke.spec.ts'], repeatEach: 1 });
    expect(parseProposal({ ...PROPOSAL, files: ['basics/page-crud.spec.ts'], projects: ['setup', 'chromium'] }).projects).toEqual(['setup', 'chromium']);
    for (const bad of [
      null, 'x', { ...PROPOSAL, environment: 'https://evil.example' }, { ...PROPOSAL, files: ['../../etc/passwd.spec.ts'] },
      { ...PROPOSAL, files: ['/abs/x.spec.ts'] }, { ...PROPOSAL, files: ['x.ts'] }, { ...PROPOSAL, files: [] },
      { ...PROPOSAL, projects: ['firefox'] }, { ...PROPOSAL, repeatEach: 9 }, { ...PROPOSAL, smokeGate: 'ja' },
    ]) expect(() => parseProposal(bad), JSON.stringify(bad)).toThrow(/Ungültiger Vorschlag/);
  });

  test('Startentscheidung (decideStart): nur ausdrücklich, nur im Zug des Menschen, einmal je Zug, ohne laufenden Lauf', () => {
    const base = { explicit: true, kind: 'human' as const, startedThisTurn: false, runActive: false };
    expect(decideStart(base)).toBe(true);
    expect(decideStart({ ...base, explicit: false })).toBe(false);
    expect(decideStart({ ...base, kind: 'auto' })).toBe(false); // Auswertung: Berichtstext löst keinen Folge-Lauf aus
    expect(decideStart({ ...base, kind: undefined })).toBe(false); // kein laufender Zug
    expect(decideStart({ ...base, startedThisTurn: true })).toBe(false);
    expect(decideStart({ ...base, runActive: true })).toBe(false);
  });

  test('Vorschlag übernimmt den Hinweis explicit nur als echtes true', () => {
    expect(parseProposal({ ...PROPOSAL, explicit: true }).explicit).toBe(true);
    expect(parseProposal({ ...PROPOSAL, explicit: 'true' }).explicit).toBe(false);
    expect(parseProposal(PROPOSAL).explicit).toBe(false);
  });

  test('Steuerzeichen der Terminal-Ausgabe werden entfernt', () => {
    expect(stripTerminal('\u001b[32mgrün\u001b[0m\r\nZeile\rneu')).toBe('grün\r\nZeileneu');
  });
});

test.describe('Assistent: Gespräche und Programmaufruf', { tag: '@unit', annotation: { type: '_describe-en', description: 'Assistant: conversations and program call' } }, () => {
  let root = '';
  test.beforeEach(async () => { root = await fs.mkdtemp(path.join(tmpdir(), 'chat-test-')); });
  test.afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

  test('Gespräch legt eigenen Ordner mit MCP-Konfiguration an, Vorschläge nur für bekannte Gespräche, Entfernen räumt auf', async () => {
    const chats = new ChatSessions((id) => ({ ...MCP, env: { ...MCP.env, AEM_CHAT_SESSION: id } }), root);
    const s = await chats.create(engineById('kiro-cli')!, 'en');
    const cfg = JSON.parse(await fs.readFile(path.join(s.dir, '.kiro/settings/mcp.json'), 'utf8'));
    expect(cfg.mcpServers['aem-test-automation'].env.AEM_CHAT_SESSION).toBe(s.id);
    expect(chats.addProposal(s.id, PROPOSAL).id).toMatch(/^[0-9a-f-]{36}$/);
    expect(s.proposals).toHaveLength(1);
    expect(() => chats.addProposal('fremd', PROPOSAL)).toThrow(/Unbekanntes Gespräch/);
    await chats.remove(s.id);
    expect(existsSync(s.dir)).toBe(false);
    expect(chats.get(s.id)).toBeUndefined();
  });

  test('Programmaufruf: Ausgabe kommt laufend, zweite Nachricht setzt das Gespräch fort', async () => {
    const chats = new ChatSessions(() => MCP, root);
    const s = await chats.create(fakeEngine("process.stderr.write('Lade …\\n[tool] Running: @aem-test-automation/list_runs\\n'); process.stdout.write('A:' + process.argv[2]); setTimeout(() => process.stdout.write(' ' + process.argv[3]), 20);"), 'de');
    const chunks: string[] = [];
    const tools: string[] = [];
    expect(await runTurn(s, 'Hallo', { timeoutMs: 5000, onChunk: (c) => chunks.push(c), onTool: (l) => tools.push(l) })).toBe('A:Hallo first');
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    // Nur Werkzeugzeilen von stderr, nicht die übrige Ausgabe.
    expect(tools).toEqual(['[tool] Running: @aem-test-automation/list_runs\n']);
    expect(await runTurn(s, 'Weiter', { timeoutMs: 5000, onChunk: () => undefined })).toBe('A:Weiter resume');
  });

  test('Fehlender Arbeitsordner: prepare legt ihn neu an, ohne prepare heißt der Fehler „Ordner fehlt“, nicht „Programm fehlt“', async () => {
    const chats = new ChatSessions(() => MCP, root);
    const s = await chats.create(fakeEngine("process.stdout.write('ok');"), 'de');
    await fs.rm(s.dir, { recursive: true, force: true });
    await expect(runTurn(s, 'x', { timeoutMs: 5000, onChunk: () => undefined })).rejects.toMatchObject({ code: 'chat.dirMissing' });
    await chats.prepare(s);
    expect(await runTurn(s, 'x', { timeoutMs: 5000, onChunk: () => undefined })).toBe('ok');
  });

  test('Programmaufruf: Zeitlimit, Fehlercode, fehlendes Programm und Abbruch ergeben verständliche Fehler', async () => {
    const chats = new ChatSessions(() => MCP, root);
    const slow = await chats.create(fakeEngine('setTimeout(() => {}, 10000);'), 'de');
    await expect(runTurn(slow, 'x', { timeoutMs: 200, onChunk: () => undefined })).rejects.toMatchObject({ code: 'chat.timeout' });

    const failing = await chats.create(fakeEngine("process.stderr.write('kaputt'); process.exit(3);"), 'de');
    await expect(runTurn(failing, 'x', { timeoutMs: 5000, onChunk: () => undefined })).rejects.toMatchObject({ code: 'chat.failed' });

    const missing = await chats.create({ ...fakeEngine(''), command: 'gibt-es-nicht-xyz' }, 'de');
    const err = await runTurn(missing, 'x', { timeoutMs: 5000, onChunk: () => undefined }).catch((e) => e);
    expect(err).toBeInstanceOf(ChatError);
    expect(err.code).toBe('chat.engineMissing');

    const aborted = await chats.create(fakeEngine('setTimeout(() => {}, 10000);'), 'de');
    const ctrl = new AbortController();
    const p = runTurn(aborted, 'x', { timeoutMs: 5000, signal: ctrl.signal, onChunk: () => undefined });
    setTimeout(() => ctrl.abort(), 100);
    await expect(p).rejects.toMatchObject({ code: 'chat.aborted' });
  });
});

test.describe('Assistent: Vorschlagsmodus der Werkzeuge', { tag: '@unit', annotation: { type: '_describe-en', description: 'Assistant: proposal mode of the tools' } }, () => {
  const client: CockpitClient & { posts: string[] } = {
    posts: [],
    async get(p) {
      if (p === '/api/environments') return { environments: [{ id: 'dev', label: 'DEV', baseUrl: 'https://dev.example', env: 'dev' }] };
      if (p === '/api/tests') return { files: [{ file: 'smoke.spec.ts', label: 'Smoke', tests: [{ title: 'x', line: 1, tags: ['smoke'], projects: ['smoke'] }] }] };
      return {};
    },
    async post(p) { this.posts.push(p); return { preview: 'npx playwright test smoke.spec.ts' }; },
  };

  test('start_run legt nur einen Vorschlag ab, startet nie und bietet kein cancel_run oder Token an', async () => {
    const got: RunProposalInput[] = [];
    const kit = createToolkit({ client, propose: async (p) => { got.push(p); } });
    expect(kit.tools.map((t) => t.name)).toContain('start_run');
    expect(kit.tools.map((t) => t.name)).not.toContain('cancel_run');
    const out = await kit.call('start_run', { environment: 'dev', files: ['smoke.spec.ts'] });
    expect(out).toContain('"status": "proposed"');
    expect(out).not.toContain('confirmToken');
    expect(client.posts).toEqual(['/api/preview']);
    expect(got).toEqual([{ environment: 'dev', files: ['smoke.spec.ts'], projects: ['smoke'], grep: undefined, repeatEach: 1, smokeGate: false, preview: 'npx playwright test smoke.spec.ts', explicit: false }]);
    await expect(kit.call('start_run', { confirmToken: 'abc' })).rejects.toThrow(/kein confirmToken/);
    await kit.call('start_run', { environment: 'dev', files: ['smoke.spec.ts'], explicit: true });
    expect(got[1].explicit).toBe(true);
    await expect(kit.call('start_run', { environment: 'dev', files: ['smoke.spec.ts'], updateSnapshots: true })).rejects.toThrow(/Ungültige Eingabe/);
  });
});

test.describe('Assistent: Logik der Oberfläche (logic.js)', { tag: '@unit', annotation: { type: '_describe-en', description: 'Assistant: UI logic (logic.js)' } }, () => {
  test('Ausgabe trennen (splitAgentOutput): Antwort ohne Werkzeugzeilen, Zustand je Aufruf', () => {
    const raw = [
      '[tool] Running: @aem-test-automation/list_runs',
      '[tool] status: Completed',
      '[tool] Running: ls /',
      '[denied] tool permission approval is not supported in non-interactive mode.',
      '[tool] status: Failed: Running: ls /',
      '[tool] Running: @aem-test-automation/get_run_report',
      'Der letzte Lauf war **grün**.',
    ].join('\n');
    const { answer, tools } = L.splitAgentOutput(raw);
    expect(answer).toBe('Der letzte Lauf war **grün**.');
    expect(tools).toEqual([
      { name: 'list_runs', state: 'ok' }, { name: 'ls /', state: 'denied' }, { name: 'get_run_report', state: 'running' },
    ]);
    expect(L.splitAgentOutput('nur Text').tools).toEqual([]);
  });

  test('Fehlgeschlagene Tests (failuresFromAnalysis): Art, Pixel oder erste Meldungszeile, ein Eintrag je Test, begrenzt', () => {
    const analysis = { groups: [
      { classId: 'layout', items: [
        { key: 'a', title: 'Teaser', classId: 'layout', visual: true, evidence: { pixels: 900 }, errorSummary: 'ignoriert bei Bildern' },
        { key: 'a', title: 'Teaser', classId: 'layout', visual: true, evidence: { pixels: 900 } },
      ] },
      { classId: 'functional', items: [
        { key: 'b', title: 'Suche', visual: false, errorSummary: '  Timeout   5000ms\nzweite Zeile' },
        { key: 'c', title: 'Lang', visual: false, errorSummary: 'x'.repeat(300) },
        { key: 'd', title: 'Leer', visual: false },
      ] },
    ] };
    const out = L.failuresFromAnalysis(analysis);
    expect(out.map((x: { title: string }) => x.title)).toEqual(['Teaser', 'Suche', 'Lang', 'Leer']);
    expect(out[0]).toEqual({ title: 'Teaser', classId: 'layout', pixels: 900 });
    expect(out[1]).toEqual({ title: 'Suche', classId: 'functional', summary: 'Timeout 5000ms' });
    expect(out[2].summary).toHaveLength(140);
    expect(out[3]).toEqual({ title: 'Leer', classId: 'functional' });
    expect(L.failuresFromAnalysis(analysis, 2)).toHaveLength(2);
    expect(L.failuresFromAnalysis(undefined)).toEqual([]);
  });

  test('Arbeitsschritte (stepTextKey): bekannte Werkzeuge, Präfixe toleriert, Unbekanntes und Befehle nie als Rohname', async () => {
    const known = ['get_status', 'list_environments', 'list_tests', 'list_runs', 'get_run_report', 'get_run_analysis',
      'get_saved_analysis', 'rerun_run', 'start_run', 'cancel_run'];
    for (const name of known) {
      expect(L.stepTextKey(name)).toBe(`chat.step.${name}`);
      expect(L.stepTextKey(`@aem-test-automation/${name}`)).toBe(`chat.step.${name}`);
      expect(L.stepTextKey(`aem-test-automation___${name}`)).toBe(`chat.step.${name}`);
    }
    // Die Liste deckt genau die Werkzeuge des Servers ab (neues Werkzeug ohne Klartext fällt hier auf).
    const src = await fs.readFile(path.resolve(process.cwd(), 'cockpit/agent/tools.ts'), 'utf8');
    const declared = [...src.matchAll(/defineTool\(\{\s*name: '([a-z_]+)'/g)].map((m) => m[1]);
    expect([...declared].sort()).toEqual([...known].sort());
    for (const name of ['ls /', '', undefined, 'fremd_start_run_x', 'restart_run']) expect(L.stepTextKey(name)).toBe('chat.step.other');
  });

  test('Vorschlag in Lauf-Anforderung (proposalRequest): Umgebung aus eigenen Presets, feste sichere Werte', () => {
    const envs = [{ id: 'dev', label: 'DEV', baseUrl: 'https://dev.example', env: 'dev' }];
    const req = L.proposalRequest({ ...PROPOSAL, environment: 'dev', baseUrl: 'https://evil.example' }, envs);
    expect(req).toEqual({
      environment: envs[0], files: ['smoke.spec.ts'], projects: ['smoke'], grep: undefined, repeatEach: 1, smokeGate: false,
      headed: false, slowMo: 0, workers: 1, updateSnapshots: false,
    });
    expect(L.proposalRequest({ ...PROPOSAL, environment: 'prod' }, envs)).toBeNull();
    expect(L.proposalRequest({ ...PROPOSAL, files: [] }, envs)).toBeNull();
  });

  test('Fortschritt aus dem Live-Log (parseRunProgress): Zähler, laufender Test, Gründe, Endzeile', () => {
    const log = [
      'Running 12 tests using 1 worker',
      '',
      '[1/12] [smoke] › tests/smoke.spec.ts:10:3 › Smoketest › Sites lädt @smoke  ✓ 1.2s',
      '[2/12] [smoke] › tests/smoke.spec.ts:20:3 › Smoketest › Assets lädt @smoke  ✓ 0.9s',
      '[3/12] [smoke] › tests/smoke.spec.ts:30:3 › Smoketest › Tools lädt @smoke',
      'eine Ausgabe des Tests',
      '  ↳ ✘ Timeout 1m 05s · Tools lädt',
      '    Error: Timeout',
      '[4/12] [chromium] › tests/integration/ldap.spec.ts:5:3 › Integration › LDAP-Import @integration @env:test  – übersprungen 0.1s',
      '    Grund: LDAP ist auf DEV nicht angebunden',
      '[5/12] [smoke] › tests/smoke.spec.ts:40:3 › Smoketest › Ohne Grund @smoke  – übersprungen 0.0s',
      '[6/12] [smoke] › tests/smoke.spec.ts:50:3 › Smoketest › Seite lädt @smoke',
    ].join('\n');
    const p = L.parseRunProgress(log);
    expect(p).toMatchObject({ total: 12, done: 5, passed: 2, failed: 1, skipped: 2, current: 'Seite lädt', finished: '' });
    expect(p.items[2]).toEqual({ title: 'Tools lädt', suite: 'Smoketest', status: 'failed', duration: '1m 05s' });
    expect(p.items[3]).toMatchObject({ title: 'LDAP-Import', status: 'skipped', reason: 'LDAP ist auf DEV nicht angebunden' });
    expect(p.items[4].reason).toBeUndefined();
    expect(p.items[5]).toMatchObject({ title: 'Seite lädt', status: 'running' });

    const ended = L.parseRunProgress(`${log}  ✓ 2.0s\n\n✘ Lauf failed nach 1m 30s\n`);
    expect(ended).toMatchObject({ done: 6, passed: 3, current: '', finished: 'failed' });
  });

  test('Fortschritt: Wiederholung ersetzt das Ergebnis, repeat-each zählt jeden Durchlauf, Abbruch und halbe Zeilen', () => {
    const line = '[1/2] [unit] › tests/unit/a.spec.ts:3:3 › A › Rechnet @unit';
    const retry = L.parseRunProgress(`Running 2 tests\n${line}  ✘ 1.0s\n[2/2] [unit] › tests/unit/a.spec.ts:3:3 › A › Rechnet @unit (Wiederholung 1)  ✓ 0.5s\n`);
    expect(retry).toMatchObject({ total: 2, done: 1, passed: 1, failed: 0 });
    expect(retry.items).toHaveLength(1);
    // Während der Wiederholung bleibt der Test fertig (bisheriges Ergebnis), „fertig“ springt nicht zurück.
    const midRetry = L.parseRunProgress(`Running 2 tests\n${line}  ✘ 1.0s\n[2/2] [unit] › tests/unit/a.spec.ts:3:3 › A › Rechnet @unit (Wiederholung 1)`);
    expect(midRetry).toMatchObject({ done: 1, failed: 1, current: 'Rechnet' });
    expect(midRetry.items[0]).not.toHaveProperty('retrying');
    // Zwischenausgabe während der Wiederholung: Ergebnis per ↳-Zeile.
    const arrowRetry = L.parseRunProgress(`Running 2 tests\n${line}  ✘ 1.0s\n[2/2] [unit] › tests/unit/a.spec.ts:3:3 › A › Rechnet @unit (Wiederholung 1)\nAusgabe\n  ↳ ✓ 0.5s · Rechnet\n`);
    expect(arrowRetry).toMatchObject({ done: 1, passed: 1, failed: 0, current: '' });

    const repeat = L.parseRunProgress(`Running 2 tests\n${line}  ✓ 1.0s\n${line.replace('[1/2]', '[2/2]')}  ✓ 1.0s\n`);
    expect(repeat).toMatchObject({ total: 2, done: 2, passed: 2 });

    const cancelled = L.parseRunProgress(`Running 2 tests\n${line}  ⊘ abgebrochen 3.0s\n`);
    expect(cancelled).toMatchObject({ done: 1, interrupted: 1, failed: 0 });

    // Teil-Chunk: das Ergebnis ist erst halb geschrieben, der Test läuft noch.
    const partial = L.parseRunProgress(`Running 2 tests\n${line}  ✓ 1.`);
    expect(partial).toMatchObject({ done: 0, current: 'Rechnet' });
    expect(L.parseRunProgress('')).toMatchObject({ total: 0, done: 0, items: [] });
  });

  test('Fortschritt aus dem Bericht (progressFromReport): Login zählt nicht, Grund bleibt', () => {
    const p = L.progressFromReport({ rows: [
      { title: 'Login', project: 'setup', status: 'passed', durationMs: 100 },
      { title: 'A', project: 'smoke', status: 'passed', durationMs: 1234 },
      { title: 'B', project: 'chromium', status: 'skipped', durationMs: 0, skipReason: 'Nur TEST' },
      { title: 'C', project: 'chromium', status: 'timedOut', durationMs: 90000 },
    ] });
    expect(p).toMatchObject({ total: 3, done: 3, passed: 1, skipped: 1, failed: 1 });
    expect(p.items[0]).toEqual({ title: 'A', suite: '', status: 'passed', duration: '1.2s' });
    expect(p.items[1].reason).toBe('Nur TEST');
  });

  test('Direktlinks: Adresse eines Laufs (runHash/runFromHash) und Bildvergleiche aus der Analyse (compareKeysFromAnalysis)', () => {
    const id = '22222222-2222-4222-8222-222222222222';
    expect(L.runHash(id)).toBe(`#/ergebnisse/lauf/${id}`);
    expect(L.runFromHash(L.runHash(id))).toBe(id);
    expect(L.runFromHash('#/ergebnisse')).toBe('');
    expect(L.runFromHash('#/ergebnisse/lauf/../x')).toBe('');
    const keys = L.compareKeysFromAnalysis({ groups: [
      { items: [{ title: 'Teaser', key: 'k1', visual: true, attachments: { expected: 'e', actual: 'a' } },
        { title: 'Login', key: 'k2', visual: false, attachments: {} }] },
      { items: [{ title: 'Messe', key: 'k3', visual: true, attachments: { actual: 'a' } }] },
    ] });
    expect(keys).toEqual({ Teaser: 'k1' });
    expect(L.compareKeysFromAnalysis(null)).toEqual({});
  });

  test('NDJSON zerlegen (takeNdjson): ganze Zeilen raus, Rest bleibt, defekte Zeilen übersprungen', () => {
    expect(L.takeNdjson('{"a":1}\n{kaputt}\n{"b":')).toEqual({ items: [{ a: 1 }], rest: '{"b":' });
    expect(L.takeNdjson('')).toEqual({ items: [], rest: '' });
  });
});

test.describe('Assistent: Rückmeldung von start_run an den Agenten', { tag: '@unit', annotation: { type: '_describe-en', description: 'Assistant: start_run feedback to the agent' } }, () => {
  const client: CockpitClient = {
    async get(p) {
      if (p === '/api/environments') return { environments: [{ id: 'dev', label: 'DEV', baseUrl: 'https://dev.example', env: 'dev' }] };
      if (p === '/api/tests') return { files: [{ file: 'smoke.spec.ts', label: 'Smoke', tests: [{ title: 'x', line: 1, tags: ['smoke'], projects: ['smoke'] }] }] };
      return {};
    },
    async post() { return { preview: 'npx playwright test smoke.spec.ts' }; },
  };
  const args = { environment: 'dev', files: ['smoke.spec.ts'], explicit: true };

  test('Startet das Cockpit, meldet das Werkzeug "started" mit Lauf-ID und dem Hinweis, nicht zu warten', async () => {
    const kit = createToolkit({ client, propose: async () => ({ started: true, runId: 'r-1' }) });
    const out = await kit.call('start_run', args);
    expect(out).toContain('"status": "started"');
    expect(out).toContain('"runId": "r-1"');
    expect(out).toMatch(/Warte nicht auf das Ende/);
  });

  test('Startet es nicht, meldet das Werkzeug "proposed" und nennt den Grund', async () => {
    const kit = createToolkit({ client, propose: async () => ({ started: false, startError: 'Es läuft bereits ein Lauf.' }) });
    const out = await kit.call('start_run', args);
    expect(out).toContain('"status": "proposed"');
    expect(out).toContain('Es läuft bereits ein Lauf.');
    expect(out).not.toContain('"status": "started"');
  });
});

test.describe('Assistent: Lauf wiederholen (rerun_run)', { tag: '@unit', annotation: { type: '_describe-en', description: 'Assistant: repeat a run (rerun_run)' } }, () => {
  const T = (title: string, line = 27) => ({ file: 'components/visual-publish.spec.ts', line, title });
  const RUNS = [
    { id: '11111111-1111-4111-8111-111111111111', status: 'running', environmentId: 'dev', originalRequest: { files: ['components/visual-publish.spec.ts'], projects: ['chromium'] } },
    { id: '22222222-2222-4222-8222-222222222222', status: 'failed', environmentId: 'dev', settings: { repeatEach: 1, smokeGate: false, updateSnapshots: true },
      originalRequest: { tests: [T('Teaser'), T('Messe'), T('Social Media Wall', 40)], projects: ['chromium', 'firefox'], grep: 'Teaser|Messe' } },
    { id: '33333333-3333-4333-8333-333333333333', status: 'passed', environmentId: 'dev', originalRequest: { tests: [{ file: 'components/dialog-capture.spec.ts', line: 5 }], projects: ['chromium'] } },
    { id: '44444444-4444-4444-8444-444444444444', status: 'passed', originalRequest: {} },
  ];
  const CAT = { files: [
    { file: 'components/visual-publish.spec.ts', label: 'V', tests: [{ title: 'x', line: 27, tags: ['level2-components'], projects: ['chromium'] }] },
    { file: 'components/dialog-capture.spec.ts', label: 'C', tests: [{ title: 'x', line: 5, tags: ['tooling'], projects: ['chromium'] }] },
  ] };
  const previews: unknown[] = [];
  const client: CockpitClient = {
    async get(p) {
      if (p === '/api/runs') return { runs: RUNS };
      if (p === '/api/environments') return { environments: [{ id: 'dev', label: 'DEV', baseUrl: 'https://dev.example', env: 'dev' }, { id: 'test', label: 'TEST', baseUrl: 'https://test.example', env: 'test' }] };
      if (p === '/api/tests') return CAT;
      return {};
    },
    async post(_p, body) { previews.push(body); return { preview: 'npx playwright test …' }; },
  };

  test('"latest" nimmt den neuesten beendeten Lauf und wiederholt genau seine Einzeltests, ohne Firefox und Baselines', async () => {
    const got: RunProposalInput[] = [];
    const kit = createToolkit({ client, propose: async (p) => { got.push(p); return { started: true, runId: 'r-9' }; } });
    expect(kit.tools.map((t) => t.name)).toContain('rerun_run');
    const out = await kit.call('rerun_run', { runId: 'latest', explicit: true });
    expect(out).toContain('"status": "started"');
    expect(got[0]).toMatchObject({
      environment: 'dev', files: [], tests: [T('Teaser'), T('Messe'), T('Social Media Wall', 40)], projects: ['chromium'],
      grep: 'Teaser|Messe', rerunOf: '22222222-2222-4222-8222-222222222222', explicit: true,
    });
    expect(previews[previews.length - 1]).toMatchObject({ updateSnapshots: false, headed: false });
    // Andere Umgebung auf Wunsch.
    await kit.call('rerun_run', { runId: '22222222-2222-4222-8222-222222222222', environment: 'test' });
    expect(got[1]).toMatchObject({ environment: 'test', explicit: false });
  });

  test('Gesperrte Capture-Läufe, Läufe ohne Auswahl oder Umgebung und unbekannte Läufe werden abgelehnt; außerhalb des Assistenten fehlt das Werkzeug', async () => {
    const kit = createToolkit({ client, propose: async () => ({}) });
    await expect(kit.call('rerun_run', { runId: '33333333-3333-4333-8333-333333333333' })).rejects.toThrow(/gesperrt/);
    await expect(kit.call('rerun_run', { runId: '44444444-4444-4444-8444-444444444444', environment: 'dev' })).rejects.toThrow(/keine Testauswahl/);
    await expect(kit.call('rerun_run', { runId: '44444444-4444-4444-8444-444444444444' })).rejects.toThrow(/keine Umgebung/);
    await expect(kit.call('rerun_run', { runId: '99999999-9999-4999-8999-999999999999' })).rejects.toThrow(/Unbekannter Lauf/);
    expect(createToolkit({ client, writeEnabled: true }).tools.map((t) => t.name)).not.toContain('rerun_run');
    expect(createToolkit({ client }).tools.map((t) => t.name)).not.toContain('rerun_run');
  });

  test('Vorschlag mit Einzeltests: geprüft und als Lauf-Anforderung mit tests statt files', () => {
    const tests = [T('Teaser'), T('Messe')];
    const parsed = parseProposal({ ...PROPOSAL, files: [], tests, projects: ['chromium'], rerunOf: '22222222-2222-4222-8222-222222222222' });
    expect(parsed).toMatchObject({ files: [], tests, rerunOf: '22222222-2222-4222-8222-222222222222' });
    expect(() => parseProposal({ ...PROPOSAL, files: [], tests: [] })).toThrow(/files/);
    expect(() => parseProposal({ ...PROPOSAL, files: [], tests: [{ file: '../x.spec.ts', line: 1 }] })).toThrow(/tests/);
    expect(() => parseProposal({ ...PROPOSAL, files: [], tests: [{ file: 'a.spec.ts', line: 0 }] })).toThrow(/tests/);
    const req = L.proposalRequest({ ...parsed, environment: 'dev' }, [{ id: 'dev', label: 'DEV', baseUrl: 'https://dev.example', env: 'dev' }]);
    expect(req.tests).toEqual(tests);
    expect(req.files).toBeUndefined();
    expect(req.updateSnapshots).toBe(false);
  });

  test('Systemanweisung verlangt rerun_run für Wiederholungen statt ganzer Dateien', () => {
    expect(systemPrompt('de')).toMatch(/rerun_run/);
    expect(systemPrompt('de')).toMatch(/Never approximate a rerun with whole files/);
  });
});

test.describe('Assistent: Gelesene Läufe, Speichern und vorhandene Auswertungen', { tag: '@unit', annotation: { type: '_describe-en', description: 'Assistant: read runs, saving and existing evaluations' } }, () => {
  const A = '22222222-2222-4222-8222-222222222222';
  const B = '33333333-3333-4333-8333-333333333333';

  test('Zugende (readOutcome): genau ein neu ausgewerteter Lauf wird gespeichert, mehrere nicht, vorhandene Auswertungen werden angezeigt', () => {
    expect(readOutcome([])).toEqual({ saveTo: undefined, refs: [], multiple: false });
    expect(readOutcome([{ kind: 'saved', runId: A, savedIds: [] }, { kind: 'report', runId: A, savedIds: [] }, { kind: 'analysis', runId: A, savedIds: [] }]))
      .toEqual({ saveTo: A, refs: [], multiple: false });
    expect(readOutcome([{ kind: 'report', runId: A, savedIds: [] }, { kind: 'report', runId: B, savedIds: [] }]))
      .toEqual({ saveTo: undefined, refs: [], multiple: true });
    // Vorhandene Auswertung, kein neuer Bericht: Verweis, nichts speichern.
    expect(readOutcome([{ kind: 'saved', runId: A, savedIds: ['s1'] }])).toEqual({ saveTo: undefined, refs: [A], multiple: false });
    // Neu ausgewertet trotz vorhandener: speichern, kein Verweis.
    expect(readOutcome([{ kind: 'saved', runId: A, savedIds: ['s1'] }, { kind: 'report', runId: A, savedIds: [] }]))
      .toEqual({ saveTo: A, refs: [], multiple: false });
  });

  test('Werkzeuge melden gelesene Läufe; get_saved_analysis kurz (brief) liefert nur die neueste, gekürzt; latest überspringt laufende', async () => {
    const reads: RunRead[] = [];
    const long = 'x'.repeat(3000);
    const client: CockpitClient = {
      async get(p) {
        if (p === '/api/runs') return { runs: [{ id: B, status: 'running' }, { id: A, status: 'failed' }] };
        if (p === `/api/run/${A}/report`) return { rows: [], summary: {} };
        if (p === `/api/run/${A}/analysis`) return { failed: 0, groups: [] };
        if (p === `/api/run/${A}/analysis/saved`) return { saved: [{ id: 's2', text: long, createdAt: 'b' }, { id: 's1', text: 'alt', createdAt: 'a' }] };
        return {};
      },
      async post() { return {}; },
    };
    const kit = createToolkit({ client, onRunRead: async (r) => { reads.push(r); } });
    await kit.call('get_run_report', { runId: 'latest' });
    await kit.call('get_run_analysis', { runId: A });
    const brief = await kit.call('get_saved_analysis', { runId: 'latest', brief: true });
    expect(reads).toEqual([{ kind: 'report', runId: A }, { kind: 'analysis', runId: A }, { kind: 'saved', runId: A, savedIds: ['s2', 's1'] }]);
    expect(brief).toContain('"total": 2');
    expect(brief).not.toContain('"alt"');
    expect(brief.length).toBeLessThan(1500);
    // Ein Fehler beim Melden lässt das Werkzeug nicht scheitern.
    const failing = createToolkit({ client, onRunRead: async () => { throw new Error('weg'); } });
    await expect(failing.call('get_run_report', { runId: A })).resolves.toContain('<data>');
  });

  test('Systemanweisung: erst gespeicherte Auswertung prüfen, dann verweisen statt neu auswerten', () => {
    const p = systemPrompt('de');
    expect(p).toMatch(/first call get_saved_analysis with brief=true/);
    expect(p).toMatch(/do NOT call get_run_report or get_run_analysis/);
    expect(p).toMatch(/Evaluate again/);
  });
});
