import { z } from 'zod';

/**
 * A minimal, stateless MCP server over Streamable HTTP: tools only, one JSON response per POST, no SSE.
 *
 * Serves both lifecycles: `server/discover` with per-request `_meta` (2026-07-28), and `initialize` +
 * `notifications/initialized` (2025-03-26 through 2025-11-25). Nothing is kept between requests.
 */

export const SUPPORTED_VERSIONS = ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26'] as const;
/** What a legacy `initialize` gets when it asks for a version we don't know. */
const LEGACY_DEFAULT_VERSION = '2025-11-25';

export type McpTool<S extends z.ZodType = z.ZodType> = {
  name: string;
  title: string;
  description: string;
  input: S;
  /** Returns the structured result; throw `ToolError` for an error the model should see. */
  run: (args: z.infer<S>) => Promise<unknown>;
  /** Renders the result as text for clients that ignore `structuredContent`. Defaults to JSON. */
  text?: (result: unknown) => string;
};

/** An error reported to the model as a tool result (`isError: true`) rather than a protocol error. */
export class ToolError extends Error {}

export const defineTool = <S extends z.ZodType>(tool: McpTool<S>): McpTool => tool as unknown as McpTool;

export type McpServer = { name: string; title: string; version: string; instructions: string; tools: McpTool[] };

type JsonRpcId = string | number;
type JsonRpcResponse = { jsonrpc: '2.0'; id: JsonRpcId | null } & (
  | { result: unknown }
  | { error: { code: number; message: string; data?: unknown } }
);

/** HTTP status and body; a null body means 202 Accepted with no content (notifications). */
export type McpReply = { status: number; body: JsonRpcResponse | null };

const ERR = { parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internal: -32603, unsupportedVersion: -32022 };

const fail = (id: JsonRpcId | null, code: number, message: string, status = 200, data?: unknown): McpReply => ({
  status,
  body: { jsonrpc: '2.0', id, error: data === undefined ? { code, message } : { code, message, data } },
});
const ok = (id: JsonRpcId, result: Record<string, unknown>): McpReply => ({
  status: 200,
  body: { jsonrpc: '2.0', id, result: { resultType: 'complete', ...result } },
});

const messageSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});

const isSupported = (v: string): boolean => (SUPPORTED_VERSIONS as readonly string[]).includes(v);

const toolListing = (t: McpTool) => {
  const { $schema: _, ...inputSchema } = z.toJSONSchema(t.input, { io: 'input' }) as Record<string, unknown>;
  return { name: t.name, title: t.title, description: t.description, inputSchema, annotations: { readOnlyHint: true, openWorldHint: false } };
};

const capabilities = { tools: {} };

/**
 * Handles one POSTed JSON-RPC message. `headerVersion` is the `MCP-Protocol-Version` header, if sent.
 * Responses that carry results are always 200; HTTP 400 is for malformed requests and unsupported versions.
 */
export const handleMcpMessage = async (server: McpServer, raw: unknown, headerVersion: string | null): Promise<McpReply> => {
  if (Array.isArray(raw)) return fail(null, ERR.invalidRequest, 'Batches are not supported', 400);
  const parsed = messageSchema.safeParse(raw);
  if (!parsed.success) return fail(null, ERR.invalidRequest, 'Not a JSON-RPC 2.0 request', 400);
  const { id, method, params = {} } = parsed.data;

  // Notifications (no id) need no answer: 202.
  if (id === undefined) return { status: 202, body: null };

  if (method === 'initialize') {
    const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : LEGACY_DEFAULT_VERSION;
    return ok(id, {
      protocolVersion: isSupported(requested) && requested !== SUPPORTED_VERSIONS[0] ? requested : LEGACY_DEFAULT_VERSION,
      capabilities,
      serverInfo: { name: server.name, title: server.title, version: server.version },
      instructions: server.instructions,
    });
  }

  const meta = (params._meta ?? {}) as Record<string, unknown>;
  const metaVersion = typeof meta['io.modelcontextprotocol/protocolVersion'] === 'string' ? meta['io.modelcontextprotocol/protocolVersion'] : null;
  const version = headerVersion ?? metaVersion;
  if (version && !isSupported(version)) {
    return fail(id, ERR.unsupportedVersion, 'Unsupported protocol version', 400, { supported: SUPPORTED_VERSIONS, requested: version });
  }
  if (headerVersion && metaVersion && headerVersion !== metaVersion) {
    return fail(id, ERR.invalidRequest, 'MCP-Protocol-Version header does not match _meta protocolVersion', 400);
  }

  switch (method) {
    case 'server/discover':
      return ok(id, {
        supportedVersions: SUPPORTED_VERSIONS,
        capabilities,
        instructions: server.instructions,
        ttlMs: 60 * 60 * 1000,
        cacheScope: 'public',
        _meta: { 'io.modelcontextprotocol/serverInfo': { name: server.name, title: server.title, version: server.version } },
      });
    case 'ping':
      return ok(id, {});
    case 'tools/list':
      return ok(id, { tools: server.tools.map(toolListing) });
    case 'tools/call': {
      const tool = server.tools.find((t) => t.name === params.name);
      if (!tool) return fail(id, ERR.invalidParams, `Unknown tool: ${String(params.name)}`);
      const args = tool.input.safeParse(params.arguments ?? {});
      if (!args.success) {
        const issues = args.error.issues.map((i) => `${i.path.join('.') || '(arguments)'}: ${i.message}`).join('; ');
        return ok(id, { content: [{ type: 'text', text: `Invalid arguments for ${tool.name}: ${issues}` }], isError: true });
      }
      try {
        const result = await tool.run(args.data);
        const text = tool.text ? tool.text(result) : JSON.stringify(result);
        return ok(id, { content: [{ type: 'text', text }], structuredContent: result });
      } catch (e) {
        if (e instanceof ToolError) return ok(id, { content: [{ type: 'text', text: e.message }], isError: true });
        console.error(`[mcp] ${tool.name} failed`, e);
        return fail(id, ERR.internal, 'Tool failed');
      }
    }
    default:
      return fail(id, ERR.methodNotFound, `Method not found: ${method}`);
  }
};
