import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { httpCockpitClient } from '../../cockpit/agent/client.js';
import { AgentError } from '../../cockpit/agent/tools.js';
/** HTTP-Client des Agenten gegen einen kleinen lokalen Server (Erfolg, Cockpit-Fehler, kein JSON, Dienst weg). */
let server: Server;
let port = 0;
let last: { method?: string; url?: string; type?: string; body: string } = { body: '' };
test.beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      last = { method: req.method, url: req.url, type: req.headers['content-type'], body };
      const send = (status: number, text: string) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(text); };
      if (req.url === '/ok') return send(200, '{"a":1}');
      if (req.url === '/leer') return send(200, '');
      if (req.url === '/fehler') return send(400, '{"error":"Auswahl leer"}');
      if (req.url === '/fehler-ohne-text') return send(500, '{}');
      return send(502, '<html>Bad Gateway</html>');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as { port: number }).port;
});
test.afterAll(() => new Promise<void>((r) => server.close(() => r())));
test.describe('Agent-Client (cockpit/agent/client.ts)', { tag: '@unit' }, () => {
  test('GET liefert das JSON, ohne Body und ohne Content-Type', async () => {
    expect(await httpCockpitClient(port).get('/ok')).toEqual({ a: 1 });
    expect(last).toMatchObject({ method: 'GET', url: '/ok', type: undefined, body: '' });
  });
  test('POST sendet den Body als JSON, ohne Body ein leeres Objekt', async () => {
    await httpCockpitClient(port).post('/ok', { x: 'ä' });
    expect(last).toMatchObject({ method: 'POST', type: 'application/json', body: '{"x":"ä"}' });
    await httpCockpitClient(port).post('/ok');
    expect(last.body).toBe('{}');
  });
  test('Leere Antwort gilt als leeres Objekt', async () => {
    expect(await httpCockpitClient(port).get('/leer')).toEqual({});
  });
  test('HTTP-Fehler: Meldung des Cockpits, sonst die Statusnummer', async () => {
    await expect(httpCockpitClient(port).get('/fehler')).rejects.toThrow('Auswahl leer');
    await expect(httpCockpitClient(port).get('/fehler-ohne-text')).rejects.toThrow('HTTP 500');
    await expect(httpCockpitClient(port).get('/fehler')).rejects.toBeInstanceOf(AgentError);
  });
  test('Kein JSON in der Antwort: eigene Meldung mit Status', async () => {
    await expect(httpCockpitClient(port).get('/html')).rejects.toThrow('Unerwartete Antwort des Cockpits (HTTP 502)');
  });
  test('Dienst nicht erreichbar: Meldung nennt Adresse und den Startbefehl', async () => {
    const free = await new Promise<number>((resolve) => {
      const s = createNetServer();
      s.listen(0, '127.0.0.1', () => { const { port: p } = s.address() as { port: number }; s.close(() => resolve(p)); });
    });
    const err = await httpCockpitClient(free).get('/ok').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgentError);
    expect((err as Error).message).toContain(`http://127.0.0.1:${free}`);
    expect((err as Error).message).toContain('npm run cockpit');
  });
});
