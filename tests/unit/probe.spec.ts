import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { ProbeError, probe, summarizeBody, validateProbePath } from '../../cockpit/analysis/probe.js';

/** Lesender Abruf für den Assistenten: enge Grenzen (nur Pfad, keine Weiterleitung, keine Anmeldung, begrenzte Größe). */
let server: Server;
let base = '';
let lastHeaders: Record<string, string | string[] | undefined> = {};
const ERROR_PAGE = '<html><head><title>Error | Adobe Experience Manager</title><style>x{}</style></head><body><h1>ATTENTION</h1><h2>Error Message</h2>'
  + '<p>An error occurred &lt;b&gt;preventing&lt;/b&gt; the page.</p><pre>Exception: Error reading \'socialItems\'\nCaused by: java.lang.reflect.InaccessibleObjectException: Unable to make field accessible</pre><script>alert(1)</script></body></html>';

test.beforeAll(async () => {
  server = createServer((req, res) => {
    lastHeaders = req.headers;
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/fehler') { res.writeHead(500, { 'content-type': 'text/html; charset=utf-8' }); return res.end(ERROR_PAGE); }
    if (url.pathname === '/leer') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(''); }
    if (url.pathname === '/weiter') { res.writeHead(302, { location: 'https://boese.example.com/x' }); return res.end(); }
    if (url.pathname === '/intern') { res.writeHead(301, { location: '/ziel?a=1' }); return res.end(); }
    if (url.pathname === '/gross') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('x'.repeat(200_000)); }
    if (url.pathname === '/json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"a":1}'); }
    res.writeHead(404); res.end('nichts');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
test.afterAll(() => new Promise<void>((r) => server.close(() => r())));

test.describe('Abruf-Werkzeug: Pfadprüfung', { tag: '@unit' }, () => {
  for (const ok of ['/a', '/content/iws/de/x.html', '/content/x/social_media_wall.items.html?offset=0', '/a/b-c_d~e:f;g,h+i%20j']) {
    test(`erlaubt: ${ok}`, () => expect(validateProbePath(ok)).toBe(ok));
  }
  for (const bad of [
    '', 'a/b', '//boese.example.com/x', 'https://boese.example.com/', '/a/../b', '/a/./b', '/%2e%2e/etc', '/a%2fb', '/a%5cb', '/a%00',
    '/a b', '/a#frag', '/a\\b', '/a@boese.example.com', '/a\nb', `/${'x'.repeat(300)}`, '/ä',
  ]) {
    test(`abgelehnt: ${JSON.stringify(bad).slice(0, 40)}`, () => expect(() => validateProbePath(bad)).toThrow(ProbeError));
  }
  test('Kein Text als Pfad: Zahl, Objekt, undefined', () => {
    for (const v of [1, {}, undefined, null]) expect(() => validateProbePath(v)).toThrow(ProbeError);
  });
});

test.describe('Abruf-Werkzeug: Abruf und Zusammenfassung', { tag: '@unit' }, () => {
  test('Fehlerseite: Status, Titel, Überschriften, Fehlerzeilen und Textauszug ohne Skripte und Tags', async () => {
    const r = await probe(base, '/fehler');
    expect(r).toMatchObject({ status: 500, contentType: 'text/html', truncated: false, title: 'Error | Adobe Experience Manager', headings: ['ATTENTION', 'Error Message'] });
    expect(r.bytes).toBe(Buffer.byteLength(ERROR_PAGE));
    expect(r.errorLines).toEqual(["Exception: Error reading 'socialItems'", 'Caused by: java.lang.reflect.InaccessibleObjectException: Unable to make field accessible']);
    expect(r.excerpt).toContain('An error occurred <b>preventing</b> the page.');
    expect(r.excerpt).not.toContain('alert(1)');
    expect(r.excerpt).not.toContain('<script');
  });
  test('Leere Antwort und JSON werden gemeldet', async () => {
    expect(await probe(base, '/leer')).toMatchObject({ status: 200, bytes: 0, truncated: false });
    expect(await probe(base, '/json')).toMatchObject({ status: 200, contentType: 'application/json', excerpt: '{"a":1}' });
  });
  test('Weiterleitungen werden nicht verfolgt: interner Pfad wird genannt, fremder Host nur als solcher', async () => {
    expect(await probe(base, '/intern')).toMatchObject({ status: 301, redirectTo: '/ziel?a=1' });
    const out = await probe(base, '/weiter');
    expect(out.status).toBe(302);
    expect(out.redirectTo).toBe('(anderer Host) /x');
  });
  test('Große Antworten werden bei 64 KB abgeschnitten und so gekennzeichnet', async () => {
    const r = await probe(base, '/gross');
    expect(r).toMatchObject({ status: 200, bytes: 64 * 1024, truncated: true });
    expect((r.excerpt ?? '').length).toBeLessThanOrEqual(1500);
  });
  test('Der Abruf sendet keine Anmeldung und keine Cookies; unbekannter Pfad meldet 404', async () => {
    expect((await probe(base, '/nichts')).status).toBe(404);
    expect(lastHeaders.authorization).toBeUndefined();
    expect(lastHeaders.cookie).toBeUndefined();
    expect(lastHeaders['user-agent']).toBe('aem-test-cockpit-probe');
  });
  test('Fehler: Adresse mit Zugangsdaten, nicht erreichbarer Host, ungültiger Pfad', async () => {
    await expect(probe('http://user:geheim@127.0.0.1:1', '/a')).rejects.toMatchObject({ code: 'probe.invalid' });
    await expect(probe('http://127.0.0.1:1', '/a')).rejects.toMatchObject({ code: 'probe.failed' });
    await expect(probe(base, '/a/../b')).rejects.toMatchObject({ code: 'probe.invalid' });
  });
  test('summarizeBody: Nur-Text bleibt Text, Überschriften und Titel nur bei HTML', () => {
    expect(summarizeBody('text/plain', 'a\nCaused by: x')).toMatchObject({ errorLines: ['Caused by: x'], excerpt: 'a\nCaused by: x' });
    // Überschriften und Titel wie „Error Message“ sind keine Fehlerzeilen, ein Klassenname mit Exception schon.
    expect(summarizeBody('text/plain', 'Error Message\nError | Adobe\njava.lang.IllegalStateException: kaputt').errorLines).toEqual(['java.lang.IllegalStateException: kaputt']);
    expect(summarizeBody('text/plain', '<title>x</title>').title).toBeUndefined();
  });
});
