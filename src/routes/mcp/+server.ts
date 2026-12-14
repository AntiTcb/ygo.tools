import { effectSearchMcpServer } from '#lib/server/effectSearchMcp.js';
import { handleMcpMessage } from '#lib/server/mcp.js';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

// Public, read-only data with no credentials, so any origin may call it (the spec's Origin check guards
// local servers against DNS rebinding; this one has nothing to protect).
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type, accept, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id',
  'access-control-allow-methods': 'POST, OPTIONS',
};

/** MCP (Streamable HTTP, stateless) for effect search: tools `search_card_effects` and `get_card_effect_tags`. */
export const POST: RequestHandler = async ({ locals, request, getClientAddress }) => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400, headers: CORS });
  }
  const server = effectSearchMcpServer(locals.supabase, getClientAddress());
  const reply = await handleMcpMessage(server, body, request.headers.get('mcp-protocol-version'));
  if (!reply.body) return new Response(null, { status: reply.status, headers: CORS });
  return json(reply.body, { status: reply.status, headers: { ...CORS, 'cache-control': 'no-store' } });
};

/** No server-initiated stream: clients fall back to POST only. */
export const GET: RequestHandler = () => new Response(null, { status: 405, headers: { ...CORS, allow: 'POST, OPTIONS' } });

export const OPTIONS: RequestHandler = () => new Response(null, { status: 204, headers: CORS });
