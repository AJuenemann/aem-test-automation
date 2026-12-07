/** HTTP-Client für das lokale Cockpit (`127.0.0.1`, kein anderer Host). */
import { AgentError, type CockpitClient } from './tools.js';

export function httpCockpitClient(port = Number(process.env.COCKPIT_PORT) || 4321): CockpitClient {
  const base = `http://127.0.0.1:${port}`;

  async function request(method: 'GET' | 'POST', urlPath: string, body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(base + urlPath, {
        method,
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        // Der Testkatalog startet Playwright und kann dauern.
        signal: AbortSignal.timeout(120_000),
      });
    } catch (err) {
      throw new AgentError(`Das Cockpit antwortet nicht auf ${base}. Starte es mit "npm run cockpit". (${(err as Error).message})`);
    }
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      throw new AgentError(`Unerwartete Antwort des Cockpits (HTTP ${res.status}).`);
    }
    if (!res.ok) {
      const msg = (json as { error?: string }).error ?? `HTTP ${res.status}`;
      throw new AgentError(msg);
    }
    return json;
  }

  return {
    get: (p) => request('GET', p),
    post: (p, body) => request('POST', p, body ?? {}),
  };
}
