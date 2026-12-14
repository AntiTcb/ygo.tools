import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineTool, handleMcpMessage, ToolError, type McpServer } from './mcp';

const server: McpServer = {
  name: 'test',
  title: 'Test',
  version: '1.0.0',
  instructions: 'Test server.',
  tools: [
    defineTool({
      name: 'echo',
      title: 'Echo',
      description: 'Echoes',
      input: z.object({ word: z.string().min(1) }),
      run: async ({ word }: { word: string }) => {
        if (word === 'bad') throw new ToolError('No bad words');
        if (word === 'boom') throw new Error('internal');
        return { word };
      },
    }),
  ],
};

const call = (msg: Record<string, unknown>, header: string | null = null) => handleMcpMessage(server, { jsonrpc: '2.0', ...msg }, header);
const result = async (msg: Record<string, unknown>, header: string | null = null) => {
  const r = await call(msg, header);
  expect(r.status).toBe(200);
  return (r.body as { result: Record<string, unknown> }).result;
};

describe('handleMcpMessage', () => {
  it('negotiates a legacy initialize', async () => {
    const r = await result({
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'c', version: '1' } },
    });
    expect(r).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'test' } });
    expect((await result({ id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } })).protocolVersion).toBe('2025-11-25');
  });

  it('answers server/discover', async () => {
    const r = await result(
      { id: 1, method: 'server/discover', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } } },
      '2026-07-28',
    );
    expect(r).toMatchObject({ resultType: 'complete', supportedVersions: expect.arrayContaining(['2026-07-28']), cacheScope: 'public' });
  });

  it('accepts notifications with 202 and no body', async () => {
    expect(await call({ method: 'notifications/initialized' })).toEqual({ status: 202, body: null });
  });

  it('rejects unsupported versions, header mismatches, batches and junk', async () => {
    const bad = await call({ id: 1, method: 'tools/list' }, '1999-01-01');
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ error: { code: -32022, data: { requested: '1999-01-01' } } });
    const mismatch = await call(
      { id: 1, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2025-11-25' } } },
      '2026-07-28',
    );
    expect(mismatch.status).toBe(400);
    expect((await handleMcpMessage(server, [], null)).status).toBe(400);
    expect((await handleMcpMessage(server, { hello: 1 }, null)).status).toBe(400);
    expect((await call({ id: 1, method: 'nope' })).body).toMatchObject({ error: { code: -32601 } });
  });

  it('lists tools with JSON Schema input', async () => {
    const { tools } = (await result({ id: 1, method: 'tools/list' })) as { tools: Record<string, unknown>[] };
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ name: 'echo', inputSchema: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] } });
    expect(tools[0]!.inputSchema).not.toHaveProperty('$schema');
  });

  it('calls tools and reports tool errors as results', async () => {
    expect(await result({ id: 1, method: 'tools/call', params: { name: 'echo', arguments: { word: 'hi' } } })).toEqual({
      resultType: 'complete',
      content: [{ type: 'text', text: '{"word":"hi"}' }],
      structuredContent: { word: 'hi' },
    });
    expect(await result({ id: 2, method: 'tools/call', params: { name: 'echo', arguments: { word: 'bad' } } })).toMatchObject({
      isError: true,
      content: [{ text: 'No bad words' }],
    });
    expect(await result({ id: 3, method: 'tools/call', params: { name: 'echo', arguments: {} } })).toMatchObject({ isError: true });
    expect((await call({ id: 4, method: 'tools/call', params: { name: 'echo', arguments: { word: 'boom' } } })).body).toMatchObject({
      error: { code: -32603 },
    });
    expect((await call({ id: 5, method: 'tools/call', params: { name: 'missing' } })).body).toMatchObject({ error: { code: -32602 } });
  });
});
