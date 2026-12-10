/**
 * MCP-Server (stdio) für die Testsuite. Dünne Hülle um das Werkzeugregister in `tools.ts`.
 *
 * Start (kein `npm run`: npm schreibt eine Kopfzeile auf stdout und würde das Protokoll stören):
 *   node_modules/.bin/tsx cockpit/agent/mcp.ts
 *
 * - Nur stdio, kein Netzport. Das Cockpit muss laufen (`npm run cockpit`); der Server spricht mit `127.0.0.1`.
 * - Auf stdout gehört ausschließlich Protokoll. Logs gehen nach stderr.
 * - Schreibende Werkzeuge (`start_run`, `cancel_run`) nur mit `AEM_AGENT_WRITE=1`.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { pathToFileURL } from 'node:url';
import { httpCockpitClient } from './client.js';
import { AgentError, createToolkit, type AgentToolkit, type IssueProposeResult, type ProposeResult, type ToolContext } from './tools.js';

/** Fragt den Menschen über den Client (MCP-Elicitation), falls der Client das kann. */
function elicitConfirm(server: McpServer): ToolContext['confirm'] | undefined {
  if (!server.server.getClientCapabilities()?.elicitation) return undefined;
  return async (message) => {
    const res = await server.server.elicitInput({
      message,
      requestedSchema: {
        type: 'object',
        properties: { approve: { type: 'boolean', title: 'Ausführen?', description: 'Ja, genau das ausführen.' } },
        required: ['approve'],
      },
    });
    return res.action === 'accept' && res.content?.approve === true;
  };
}

export function buildServer(toolkit: AgentToolkit): McpServer {
  const server = new McpServer({ name: 'aem-test-automation', version: '0.1.0' });
  for (const tool of toolkit.tools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.shape,
        annotations: tool.write
          ? { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
          : { readOnlyHint: true, openWorldHint: false },
      },
      async (args: unknown) => {
        try {
          const text = await toolkit.call(tool.name, args, { confirm: elicitConfirm(server) });
          return { content: [{ type: 'text' as const, text }] };
        } catch (err) {
          // Nur eigene Fehler im Klartext; alles andere nach stderr und ein neutraler Hinweis.
          if (err instanceof AgentError) return { isError: true, content: [{ type: 'text' as const, text: err.message }] };
          console.error('[aem-agent]', err);
          return { isError: true, content: [{ type: 'text' as const, text: 'Interner Fehler im MCP-Server (Details auf stderr).' }] };
        }
      },
    );
  }
  return server;
}

async function main(): Promise<void> {
  const mode = process.env.AEM_AGENT_WRITE ?? '0';
  const client = httpCockpitClient();
  // propose: Chat-Tab des Cockpits. Vorschläge gehen an das Gespräch, das diesen Server gestartet hat.
  const sessionId = process.env.AEM_CHAT_SESSION ?? '';
  const propose = mode === 'propose'
    ? async (proposal: unknown) => (await client.post('/api/chat/proposals', { sessionId, proposal })) as ProposeResult
    : undefined;
  const proposeIssue = mode === 'propose'
    ? async (draft: unknown) => (await client.post('/api/chat/issue-proposals', { sessionId, draft })) as IssueProposeResult
    : undefined;
  const showComparison = mode === 'propose'
    ? async (runId: string, test?: string) => client.post('/api/chat/comparisons', { sessionId, runId, test })
    : undefined;
  const onRunRead = mode === 'propose'
    ? async (read: unknown) => { await client.post('/api/chat/reads', { sessionId, read }); }
    : undefined;
  const toolkit = createToolkit({ client, writeEnabled: mode === '1', propose, proposeIssue, showComparison, onRunRead });
  const server = buildServer(toolkit);
  await server.connect(new StdioServerTransport());
  console.error(`[aem-agent] bereit, ${toolkit.tools.length} Werkzeuge, schreiben: ${mode === '1' ? 'an' : mode === 'propose' ? 'nur Vorschläge' : 'aus'}`);
}

// Nur starten, wenn die Datei direkt läuft (Tests importieren `buildServer`).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('[aem-agent] Start fehlgeschlagen:', err);
    process.exit(1);
  });
}
