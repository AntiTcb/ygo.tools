import type { Db } from '#lib/effect-search/db.js';
import { CARD_KINDS, FACET_PARAM, parseView, SORTS } from '#lib/effect-search/resultView.js';
import { ATTRIBUTE_NAMES, RACE_NAMES } from '#lib/effect-search/tagSchema.js';
import { z } from 'zod';
import { cardEffectTags, MAX_REQUEST_LENGTH, searchEffects, type EffectSearchResult } from './effectSearchApi.js';
import { defineTool, ToolError, type McpServer } from './mcp.js';

/** Results per page over MCP: smaller than /search's, to keep tool results short. */
const MCP_PAGE_SIZE = 25;
/** Facet values listed per facet. */
const MCP_FACET_VALUES = 10;

const searchInput = z
  .object({
    request: z
      .string()
      .max(MAX_REQUEST_LENGTH)
      .optional()
      .describe('What the effect does, in plain English: "cards that Special Summon a Dragon from the GY", "monsters that negate Spell effects".'),
    ast: z
      .string()
      .optional()
      .describe('An `ast` from an earlier result: re-runs that exact query (e.g. for another page or filter) without re-parsing `request`.'),
    kind: z.array(z.enum(CARD_KINDS)).optional().describe('Only these card kinds.'),
    attribute: z.array(z.enum(ATTRIBUTE_NAMES)).optional().describe('Only monsters of these Attributes.'),
    race: z.array(z.enum(RACE_NAMES)).optional().describe('Only monsters of these Types.'),
    archetype: z.array(z.string().min(1)).optional().describe('Only cards in these archetypes.'),
    sort: z.enum(SORTS).optional().describe('Result order; relevance by default.'),
    page: z.number().int().min(1).optional().describe(`Page of results, ${MCP_PAGE_SIZE} per page.`),
  })
  .refine((a) => a.request?.trim() || a.ast, { message: 'Pass `request` or `ast`' });

type SearchArgs = z.infer<typeof searchInput>;

const viewParams = (a: SearchArgs) => {
  const p = new URLSearchParams();
  for (const v of a.kind ?? []) p.append(FACET_PARAM.kind, v);
  for (const v of a.attribute ?? []) p.append(FACET_PARAM.attribute, v);
  for (const v of a.race ?? []) p.append(FACET_PARAM.race, v);
  for (const v of a.archetype ?? []) p.append(FACET_PARAM.archetype, v);
  if (a.sort) p.set('sort', a.sort);
  if (a.page) p.set('page', String(a.page));
  return p;
};

const NOTICES: Record<string, string> = {
  rate_limited: 'Too many searches from this client; wait a minute and retry, or re-run an earlier `ast`.',
  unavailable: 'The request parser is not available on this server; only `ast` replays work.',
  bad_link: 'That `ast` is not a valid query.',
};

/** The search result trimmed for a model: no facet long tails, card ids kept for follow-up lookups. */
export const compactSearch = (r: EffectSearchResult) => {
  if (r.notice && NOTICES[r.notice]) throw new ToolError(NOTICES[r.notice]);
  const res = r.response;
  if (res?.kind === 'unknown_card') {
    return { query: r.description, unknownCard: { field: res.field, name: res.name, didYouMean: res.suggestions } };
  }
  if (!res) {
    return {
      query: null,
      couldNotParse: r.unsupportedReason ?? 'The request could not be turned into an effect query.',
      textMatches: r.textResults,
    };
  }
  return {
    query: r.description,
    ast: r.ast,
    total: res.total,
    matching: res.matching,
    page: res.page,
    pageCount: res.pageCount,
    results: res.hits.map((h) => ({ id: h.card.id, name: h.card.name, type: h.card.typeLine, match: h.tier, reasons: h.reasons })),
    filters: Object.fromEntries(
      Object.entries(res.facets).map(([facet, values]) => [
        facet,
        values.slice(0, MCP_FACET_VALUES).map((v) => ({ value: v.value, count: v.count })),
      ]),
    ),
  };
};

export const effectSearchMcpServer = (db: Db, clientIp: string): McpServer => ({
  name: 'ygo-tools-effect-search',
  title: 'ygo.tools Effect Search',
  version: '1.0.0',
  instructions:
    'Search Yu-Gi-Oh! cards by what their effects do, and read the structured effect tags of a single card. ' +
    'search_card_effects parses a plain-English request into a query; reuse its `ast` to page or filter the same query ' +
    'without re-parsing. get_card_effect_tags takes a card id or name, such as an id from a search result.',
  tools: [
    defineTool({
      name: 'search_card_effects',
      title: 'Search card effects',
      description:
        'Find Yu-Gi-Oh! cards by what their effects do, from a plain-English request. Returns the query as understood, ' +
        `matching cards (${MCP_PAGE_SIZE} per page) with the effect text that matched, and filter counts. ` +
        'Match levels run from most to least specific: name, self, property, contextual, partial, unrestricted, match.',
      input: searchInput,
      run: async (a: SearchArgs) => {
        const view = { ...parseView(viewParams(a)), pageSize: MCP_PAGE_SIZE };
        return compactSearch(await searchEffects(db, { q: a.request ?? '', ast: a.ast ?? null, view }, clientIp));
      },
    }),
    defineTool({
      name: 'get_card_effect_tags',
      title: 'Get card effect tags',
      description:
        "One card's effect tags: each effect's type, once-per-turn kind, triggers and actions (verbs, zones, targets), " +
        'each with a plain-English reading, plus a summary of the distinct verbs, events and zones.',
      input: z.object({ card: z.string().min(1).max(200).describe('Card id (e.g. "12642") or name (e.g. "Toadally Awesome").') }),
      run: async ({ card }: { card: string }) => {
        const r = await cardEffectTags(db, card);
        if (r.kind === 'unknown_card') {
          const hint = r.suggestions.length ? ` Did you mean: ${r.suggestions.map((s) => `${s.name} (${s.id})`).join(', ')}?` : '';
          throw new ToolError(`No card found for "${r.name}".${hint}`);
        }
        return r;
      },
    }),
  ],
});
