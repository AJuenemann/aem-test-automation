import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import path from 'node:path';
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
  port = await freePort();
  child = spawn(TSX, ['cockpit/server.ts'], {
    cwd: ROOT, stdio: 'ignore', detached: true,
    env: { ...process.env, COCKPIT_PORT: String(port), COCKPIT_NO_OPEN: '1' },
  });
  exited = new Promise((r) => child.on('exit', () => r()));
  await until(alive);
});
test.afterAll(() => {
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
test.describe('Cockpit-Dienst (echt): Schutz vor fremden Webseiten', { tag: '@unit' }, () => {
  const local = () => ({ host: `127.0.0.1:${port}` });
  test('POST mit fremdem Origin wird abgewiesen (text/plain, wie ein Aufruf ohne Preflight)', async () => {
    for (const urlPath of ['/api/run', '/api/cleanup/delete', '/api/runs/delete', '/api/preview']) {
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
