import { describe, expect, it, vi } from 'vitest';
import type { EffectSearchResult } from './effectSearchApi.js';

vi.mock('./effectSearchApi.js', () => ({ MAX_REQUEST_LENGTH: 300, searchEffects: vi.fn(), cardEffectTags: vi.fn() }));

const { compactSearch, effectSearchMcpServer } = await import('./effectSearchMcp');
const { handleMcpMessage, ToolError } = await import('./mcp');
const api = await import('./effectSearchApi.js');

const server = effectSearchMcpServer({} as never, '127.0.0.1');
const base = {
  q: 'x',
  query: null,
  ast: null,
  description: null,
  parsedFresh: false,
  response: null,
  notice: null,
  unsupportedReason: null,
  textResults: [],
} satisfies EffectSearchResult;

describe('effect search MCP tools', () => {
  it('lists both tools with valid input schemas', async () => {
    const r = await handleMcpMessage(server, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, null);
    const tools = (r.body as { result: { tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[] } }).result.tools;
    expect(tools.map((t) => t.name)).toEqual(['search_card_effects', 'get_card_effect_tags']);
    expect(Object.keys(tools[0]!.inputSchema.properties)).toEqual(expect.arrayContaining(['request', 'ast', 'kind', 'page']));
  });

  it('requires a request or an ast', async () => {
    const r = await handleMcpMessage(
      server,
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_card_effects', arguments: {} } },
      null,
    );
    expect(r.body).toMatchObject({ result: { isError: true } });
  });

  it('passes filters and a smaller page size to the search', async () => {
    vi.mocked(api.searchEffects).mockResolvedValue({ ...base });
    await handleMcpMessage(
      server,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'search_card_effects', arguments: { request: 'banish', kind: ['Monster'], page: 2 } },
      },
      null,
    );
    expect(api.searchEffects).toHaveBeenCalledWith(
      expect.anything(),
      { q: 'banish', ast: null, view: expect.objectContaining({ page: 2, pageSize: 25, filters: expect.objectContaining({ kind: ['Monster'] }) }) },
      '127.0.0.1',
    );
  });

  it('reports unknown cards as tool errors with suggestions', async () => {
    vi.mocked(api.cardEffectTags).mockResolvedValue({ kind: 'unknown_card', name: 'Toad', suggestions: [{ id: 1, name: 'Toadally Awesome' }] });
    const r = await handleMcpMessage(
      server,
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_card_effect_tags', arguments: { card: 'Toad' } } },
      null,
    );
    expect(r.body).toMatchObject({ result: { isError: true, content: [{ text: expect.stringContaining('Toadally Awesome (1)') }] } });
  });
});

describe('compactSearch', () => {
  it('turns rate limits into tool errors', () => {
    expect(() => compactSearch({ ...base, notice: 'rate_limited' })).toThrow(ToolError);
  });

  it('falls back to text matches when the request was not understood', () => {
    expect(compactSearch({ ...base, notice: 'unsupported', unsupportedReason: 'Too vague', textResults: [{ id: 1, name: 'A' }] })).toEqual({
      query: null,
      couldNotParse: 'Too vague',
      textMatches: [{ id: 1, name: 'A' }],
    });
  });

  it('keeps ids and trims facets', () => {
    const facet = Array.from({ length: 30 }, (_, i) => ({ value: `v${i}`, count: 30 - i, selected: false }));
    const out = compactSearch({
      ...base,
      description: 'Cards that banish',
      ast: 'abc',
      response: {
        kind: 'results',
        hits: [{ card: { id: 7, name: 'A', typeLine: 'Normal Spell' }, tier: 'property', reasons: [] }],
        total: 1,
        matching: 1,
        page: 1,
        pageCount: 1,
        sort: 'relevance',
        facets: { kind: facet, attribute: [], race: [], archetype: facet },
      },
    });
    expect(out).toMatchObject({ query: 'Cards that banish', ast: 'abc', results: [{ id: 7, name: 'A', type: 'Normal Spell', match: 'property' }] });
    expect((out as { filters: Record<string, unknown[]> }).filters.archetype).toHaveLength(10);
  });
});
