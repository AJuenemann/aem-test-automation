import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import path from 'node:path';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
/**
 * Der echte Cockpit-Dienst (cockpit/server.ts) auf einem freien Port, ohne AEM und ohne Playwright-Lauf.
 * Prüft die Form der Antworten, auf die sich die Browser-Tests mit ihrem nachgebauten Server verlassen,
 * und den Schutz vor Aufrufen aus fremden Webseiten (CSRF, DNS-Rebinding).
 */
const ROOT = process.cwd();
const TSX = path.join(ROOT, 'node_modules', '.bin', 'tsx');
let child: ChildProcess;
let port = 0;
let exited: Promise<void>;
/** Eigene Problem-Sammlung für den Test: Der Dienst schreibt nie in die echte `docs/probleme`. */
let issuesDir = '';
const SEED = '---\nid: PB-001\ntitel: Vorhandener Eintrag\nstatus: bestätigt\nursache: bestätigt\numgebung: alle\nkategorie: Funktion\nmuster:\n  - vorhanden \\d+\nbestaetigt: 09.12.2026\nzuletzt_gesehen: 09.12.2026\n---\n\n# PB-001 Vorhandener Eintrag\n\n## Was ist das?\nw\n\n## Warum?\ny\n\n## Umgang\n- Tun Sie z.\n\n## Beobachtung\nx\n\n## Ursache\nu\n\n## Beleg\nb\n';
const DRAFT = { title: 'Neuer Fall', status: 'bestätigt', cause: 'bestätigt', env: 'dev', category: 'Umgebung', patterns: ['neuer fall \\d+'], what: 'Was.', why: 'Warum.', steps: ['Schritt.'], observation: 'Beobachtet.', causeText: 'Ursache.', evidence: 'Beleg.' };
async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => { const { port: p } = s.address() as { port: number }; s.close(() => resolve(p)); });
  });
}
interface Reply { status: number; json: unknown }
/** Eigener Aufruf über node:http, damit auch `Host` frei setzbar ist (fetch erlaubt das nicht). */
function call(method: 'GET' | 'POST', urlPath: string, opts: { headers?: Record<string, string>; body?: string; timeout?: number } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path: urlPath, method, headers: opts.headers, timeout: opts.timeout ?? 10_000 },
      (res) => {
        let text = '';
        res.on('data', (d) => (text += d));
        res.on('end', () => {
          let json: unknown = null;
          try { json = text ? JSON.parse(text) : null; } catch { /* kein JSON */ }
          resolve({ status: res.statusCode ?? 0, json });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('Zeit abgelaufen')));
    req.on('error', reject);
    req.end(opts.body);
  });
}
async function until(fn: () => Promise<boolean>, ms = 20_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Zeit abgelaufen');
}
const alive = async () => { try { return (await call('GET', '/api/ping', { timeout: 1500 })).status === 200; } catch { return false; } };
test.beforeAll(async () => {
  issuesDir = mkdtempSync(path.join(tmpdir(), 'probleme-server-'));
  writeFileSync(path.join(issuesDir, 'PB-001-vorhanden.md'), SEED);
  writeFileSync(path.join(issuesDir, 'INDEX.md'), '# Index\n\n| ID | Titel | Kategorie | Umgebung | Status |\n| -- | ----- | --------- | -------- | ------ |\n| [PB-001](PB-001-vorhanden.md) | Vorhandener Eintrag | Funktion | alle | bestätigt |\n');
  port = await freePort();
  child = spawn(TSX, ['cockpit/server.ts'], {
    cwd: ROOT, stdio: 'ignore', detached: true,
    env: { ...process.env, COCKPIT_PORT: String(port), COCKPIT_NO_OPEN: '1', COCKPIT_ISSUES_DIR: issuesDir },
  });
  exited = new Promise((r) => child.on('exit', () => r()));
  await until(alive);
});
test.afterAll(() => {
  if (issuesDir) rmSync(issuesDir, { recursive: true, force: true });
  try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* weg */ }
  try { child.kill('SIGKILL'); } catch { /* weg */ }
});
test.describe('Cockpit-Dienst (echt): Antworten', { tag: '@unit' }, () => {
  test('ping, status, environments und runs haben die Form, die die Oberfläche erwartet', async () => {
    expect((await call('GET', '/api/ping')).json).toMatchObject({ app: 'aem-test-cockpit', pid: expect.any(Number) });
    expect((await call('GET', '/api/status')).json).toEqual({ activeRunId: null, status: 'idle' });
    const env = (await call('GET', '/api/environments')).json as { environments: { id: string }[]; serverStartId: string };
    expect(env.serverStartId).toMatch(/^[0-9a-f-]{36}$/);
    expect(env.environments.map((e) => e.id)).toEqual(expect.arrayContaining(['dev', 'test']));
    const runs = (await call('GET', '/api/runs')).json as { runs: unknown[]; totalSizeBytes: number };
    expect(Array.isArray(runs.runs)).toBe(true);
    expect(typeof runs.totalSizeBytes).toBe('number');
  });
  test('Testkatalog: Bereiche, Dateien und Tests mit Titel, Datei, Zeile, Projekten und Tags', async () => {
    test.setTimeout(120_000);
    const res = await call('GET', '/api/tests', { timeout: 100_000 });
    expect(res.status).toBe(200);
    const { groups } = res.json as { groups: { label: string; files: { file: string; tests: Record<string, unknown>[] }[] }[] };
    expect(groups.length).toBeGreaterThan(0);
    const tests = groups.flatMap((g) => g.files.flatMap((f) => f.tests));
    expect(tests.length).toBeGreaterThan(100);
    for (const t of tests.slice(0, 50)) {
      expect(t).toMatchObject({ title: expect.any(String), file: expect.any(String), line: expect.any(Number), projects: expect.any(Array), tags: expect.any(Array) });
    }
  });
  test('Unbekannter API-Pfad antwortet nicht mit 200', async () => {
    expect((await call('GET', '/api/gibt-es-nicht')).status).not.toBe(200);
  });
});
test.describe('Cockpit-Dienst (echt): Problem-Sammlung', { tag: '@unit' }, () => {
  const post = (draft: unknown) => call('POST', '/api/issues', { headers: { host: `127.0.0.1:${port}` }, body: JSON.stringify({ draft }) });
  test('Liste und Eintrag lesen, unbekannte ID antwortet mit 404', async () => {
    const list = (await call('GET', '/api/issues')).json as { issues: { id: string; title: string; patterns: string[] }[] };
    expect(list.issues).toEqual([expect.objectContaining({ id: 'PB-001', title: 'Vorhandener Eintrag', patterns: ['vorhanden \\d+'] })]);
    expect((await call('GET', '/api/issues/PB-001')).json).toMatchObject({ id: 'PB-001', what: 'w', why: 'y', steps: ['Tun Sie z.'], action: '- Tun Sie z.', body: expect.stringContaining('## Umgang') });
    const missing = await call('GET', '/api/issues/PB-099');
    expect(missing.status).toBe(404);
    expect(missing.json).toMatchObject({ code: 'issues.notFound' });
  });
  test('Ungültige und geheimnisbehaftete Entwürfe werden abgelehnt und schreiben nichts', async () => {
    const before = readdirSync(issuesDir).sort();
    for (const [draft, code] of [
      [{ ...DRAFT, status: 'offen' }, 'issues.invalid'],
      [{ ...DRAFT, patterns: ['(offen'] }, 'issues.invalid'],
      [{ ...DRAFT, title: 'Zeile\nzwei' }, 'issues.invalid'],
      [{ ...DRAFT, evidence: 'Bearer abcdefgh12345' }, 'issues.secret'],
      [{ ...DRAFT, unbekannt: 1 }, 'issues.invalid'],
    ] as [unknown, string][]) {
      const res = await post(draft);
      expect(res.status, JSON.stringify(draft)).toBe(400);
      expect(res.json).toMatchObject({ code });
    }
    expect(readdirSync(issuesDir).sort()).toEqual(before);
  });
  test('Vorschlag aus dem Gespräch: ohne laufenden Zug oder mit unbekanntem Gespräch keine Karte (409), nichts geschrieben', async () => {
    const before = readdirSync(issuesDir).sort();
    const res = await call('POST', '/api/chat/issue-proposals', { headers: { host: `127.0.0.1:${port}` }, body: JSON.stringify({ sessionId: 'gibt-es-nicht', draft: DRAFT }) });
    expect(res.status).toBe(409);
    expect(readdirSync(issuesDir).sort()).toEqual(before);
  });
  test('Lesehilfen des Assistenten (Endpunkte): Quelltext, Baseline, Messverlauf, Laufvergleich und Seitenvergleich lehnen Ungültiges ab', async () => {
    const get = (p: string) => call('GET', p, { headers: { host: `127.0.0.1:${port}` } });
    expect((await get('/api/test-source?file=.env')).status).toBe(400);
    expect((await get('/api/test-source?file=../.env')).status).toBe(400);
    expect((await get('/api/test-source?file=gibt-es-nicht.spec.ts')).status).toBe(404);
    expect((await get('/api/test-source?file=smoke.spec.ts&from=1&to=3')).json).toMatchObject({ file: 'tests/smoke.spec.ts', from: 1, to: 3 });
    expect((await get('/api/baseline-info?environment=prod&name=teaser')).status).toBe(400);
    expect((await get('/api/baseline-info?environment=dev&name=..%2Fx')).status).toBe(400);
    expect((await get('/api/metric-history?test=a')).status).toBe(400);
    expect((await get('/api/metric-history?test=Verweis&environment=dev')).status).toBe(200);
    expect((await get('/api/compare-runs?from=x&to=y')).status).toBe(400);
    const noTurn = await call('POST', '/api/chat/comparisons', { headers: { host: `127.0.0.1:${port}` }, body: JSON.stringify({ sessionId: 'x', runId: '11111111-1111-4111-8111-111111111111' }) });
    expect(noTurn.status).toBe(409);
    const cmp = await call('POST', '/api/probe/compare', { headers: { host: `127.0.0.1:${port}` }, body: JSON.stringify({ environment: 'dev', path: '//boese.example.com/x' }) });
    expect(cmp.status).toBe(400);
    const foreign = await call('POST', '/api/probe/compare', { headers: { host: `127.0.0.1:${port}`, origin: 'https://boese.example.com', 'content-type': 'text/plain' }, body: '{}' });
    expect(foreign.status).toBe(403);
  });
  test('Abruf-Werkzeug (Endpunkt): ungültiger Pfad, fremde Adresse, unbekannte Umgebung und fehlende Publish-Adresse werden abgelehnt, ohne zu rufen', async () => {
    const probeCall = (body: unknown) => call('POST', '/api/probe', { headers: { host: `127.0.0.1:${port}` }, body: JSON.stringify(body) });
    for (const body of [
      { environment: 'dev', path: 'https://boese.example.com/' },
      { environment: 'dev', path: '//boese.example.com/x' },
      { environment: 'dev', path: '/a/../b' },
      { environment: 'dev' },
      { environment: 'prod', path: '/a' },
      { environment: 'dev', path: 5 },
    ]) {
      const res = await probeCall(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.json).toMatchObject({ code: 'probe.invalid' });
    }
  });
  test('Neuer Eintrag: ID vom Server, Datei und Index geschrieben, Duplikat abgelehnt, Änderung ersetzt', async () => {
    const created = await post(DRAFT);
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ id: 'PB-002', file: 'PB-002-neuer-fall.md', mode: 'new' });
    expect(readFileSync(path.join(issuesDir, 'PB-002-neuer-fall.md'), 'utf-8')).toContain('titel: Neuer Fall');
    expect(readFileSync(path.join(issuesDir, 'INDEX.md'), 'utf-8')).toContain('| [PB-002](PB-002-neuer-fall.md) | Neuer Fall | Umgebung | dev | bestätigt |');
    expect((await call('GET', '/api/issues')).json).toMatchObject({ issues: [{ id: 'PB-001' }, { id: 'PB-002' }] });
    const dup = await post({ ...DRAFT, title: 'Anderer Titel' });
    expect(dup.status).toBe(409);
    expect(dup.json).toMatchObject({ code: 'issues.duplicate', params: { ids: 'PB-002' } });
    const upd = await post({ ...DRAFT, id: 'PB-002', status: 'veraltet', steps: ['Neuer Umgang.'] });
    expect(upd.status).toBe(201);
    expect(upd.json).toMatchObject({ id: 'PB-002', mode: 'update' });
    expect(readFileSync(path.join(issuesDir, 'PB-002-neuer-fall.md'), 'utf-8')).toContain('Neuer Umgang.');
    expect(readFileSync(path.join(issuesDir, 'INDEX.md'), 'utf-8').split('\n').filter((l) => l.includes('[PB-002]'))).toHaveLength(1); // Zeile ersetzt, nicht doppelt
    expect((await post({ ...DRAFT, id: 'PB-077' })).status).toBe(404);
  });
});
test.describe('Cockpit-Dienst (echt): Schutz vor fremden Webseiten', { tag: '@unit' }, () => {
  const local = () => ({ host: `127.0.0.1:${port}` });
  test('POST mit fremdem Origin wird abgewiesen (text/plain, wie ein Aufruf ohne Preflight)', async () => {
    for (const urlPath of ['/api/run', '/api/cleanup/delete', '/api/runs/delete', '/api/preview', '/api/issues', '/api/chat/issue-proposals', '/api/probe']) {
      const res = await call('POST', urlPath, {
        headers: { ...local(), origin: 'https://boese.example.com', 'content-type': 'text/plain' },
        body: '{"ids":[],"items":[]}',
      });
      expect(res.status, urlPath).toBe(403);
    }
  });
  test('Fremder Host-Header (DNS-Rebinding) wird abgewiesen, auch bei GET', async () => {
    const res = await call('GET', '/api/runs', { headers: { host: `boese.example.com:${port}` } });
    expect(res.status).toBe(403);
  });
  test('Origin mit anderem Port wird abgewiesen', async () => {
    const res = await call('POST', '/api/preview', { headers: { ...local(), origin: `http://127.0.0.1:${port + 1}` }, body: '{}' });
    expect(res.status).toBe(403);
  });
  test('Fremder Aufruf beendet den Dienst nicht, der eigene Browser-Aufruf (gleicher Origin) schon', async () => {
    const evil = await call('POST', '/api/shutdown', { headers: { ...local(), origin: 'https://boese.example.com' } });
    expect(evil.status).toBe(403);
    await new Promise((r) => setTimeout(r, 600)); // Der Dienst fährt 150 ms nach der Antwort herunter.
    expect(await alive()).toBe(true);
    const own = await call('POST', '/api/shutdown', { headers: { ...local(), origin: `http://127.0.0.1:${port}` } });
    expect(own.status).toBe(200);
    await Promise.race([exited, new Promise((_, rej) => setTimeout(() => rej(new Error('Dienst läuft weiter')), 10_000))]);
    expect(await alive()).toBe(false);
  });
});
