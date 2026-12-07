import { promises as fs } from 'node:fs';
import type { Server, ServerResponse } from 'node:http';
import path from 'node:path';

/**
 * Gemeinsamer Teil der Browser-Tests gegen ein nachgebautes Cockpit: Jede Spec baut ihren eigenen `http`-Server
 * mit den `/api/*`-Antworten, die sie braucht, und liefert für alles andere `cockpit/public` aus (`servePublic`).
 * Ob diese Antworten zum echten Dienst passen, prüft `cockpit-server.spec.ts`.
 */
export const PUBLIC = path.resolve(process.cwd(), 'cockpit/public');
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

/** Statische Datei aus `cockpit/public`; nichts außerhalb des Ordners (403), unbekannt = 404. */
export async function servePublic(res: ServerResponse, pathname: string): Promise<void> {
  const abs = path.resolve(PUBLIC, pathname === '/' ? 'index.html' : pathname.slice(1));
  if (!abs.startsWith(PUBLIC + path.sep)) { res.writeHead(403); res.end(); return; }
  try {
    const body = await fs.readFile(abs);
    res.writeHead(200, { 'content-type': MIME[path.extname(abs)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
}

/** Server auf einem freien Port starten; liefert die Basis-URL. */
export async function listenMock(server: Server): Promise<string> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  return `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
}

export const closeMock = (server: Server): Promise<void> => new Promise((r) => server.close(() => r()));
