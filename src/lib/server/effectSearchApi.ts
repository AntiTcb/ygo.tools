import { cardTags, type CardTags } from '#lib/effect-search/cardTags.js';
import { cardTypeLine } from '#lib/effect-search/cardText.js';
import type { Db } from '#lib/effect-search/db.js';
import { decodeQuery, describeQuery, encodeQuery, type SearchQuery } from '#lib/effect-search/query.js';
import type { ResultView } from '#lib/effect-search/resultView.js';
import {
  canonicalNames,
  getCardPool,
  lookupCard,
  runSearch,
  suggestCardNames,
  textSearch,
  type SearchResponse,
} from '#lib/effect-search/searchEngine.js';
import { currentCardName } from '#lib/effect-search/store.js';
import { tagOutputSchema } from '#lib/effect-search/tagSchema.js';
import { parseRequest } from './effectSearch.js';

export const MAX_REQUEST_LENGTH = 300;

export type SearchNotice = 'rate_limited' | 'unavailable' | 'parse_failed' | 'unsupported' | 'bad_link' | null;

export type EffectSearchResult = {
  /** The plain-English request, trimmed. */
  q: string;
  /** The structured query that ran, with card names made canonical. */
  query: SearchQuery | null;
  /** `query`, encoded for `?ast=` links: replays the search without calling the model. */
  ast: string | null;
  /** `query` read back in plain English. */
  description: string | null;
  /** True when this search called the model to parse `q`. */
  parsedFresh: boolean;
  response: SearchResponse | null;
  notice: SearchNotice;
  /** Why the parser could not express `q`, when `notice` is 'unsupported'. */
  unsupportedReason: string | null;
  /** Plain text matches, when `q` could not be turned into a query. */
  textResults: { id: number; name: string }[];
};

/**
 * One effect search, shared by the /search page and the JSON API: replays `ast` if it decodes, else parses `q`
 * with the model (rate limited per client), runs the query, and falls back to text search when `q` can't be parsed.
 */
export const searchEffects = async (
  db: Db,
  input: { q: string; ast: string | null; view: ResultView },
  clientIp: string,
): Promise<EffectSearchResult> => {
  const q = input.q.trim().slice(0, MAX_REQUEST_LENGTH);
  let query: SearchQuery | null = decodeQuery(input.ast);
  let notice: SearchNotice = input.ast && !query ? 'bad_link' : null;
  let unsupportedReason: string | null = null;
  let parsedFresh = false;

  // A valid `ast` replays the query without calling the model.
  if (!query && q) {
    const parsed = await parseRequest(db, q, clientIp);
    if (!parsed.ok) {
      notice = parsed.error === 'rate_limited' || parsed.error === 'unavailable' ? parsed.error : 'parse_failed';
      if (notice === 'parse_failed') console.error('[search] parse failed', parsed.error);
    } else if ('query' in parsed.reply) {
      query = parsed.reply.query;
      parsedFresh = true;
    } else {
      notice = 'unsupported';
      unsupportedReason = parsed.reply.unsupported;
    }
  }

  let response: SearchResponse | null = null;
  if (query) {
    try {
      // "Mixousia" -> "Mixousia the Confounder", so the heading and the link show what was searched.
      query = canonicalNames(await getCardPool(db), query);
      response = await runSearch(db, query, input.view);
    } catch (e) {
      console.error('[search] query failed', e);
      notice = 'parse_failed';
    }
  }

  // Couldn't express the request as a query: fall back to plain text search.
  const textResults = q && !query && notice !== 'rate_limited' ? await textSearch(db, q).catch(() => []) : [];

  return {
    q,
    query,
    ast: query ? encodeQuery(query) : null,
    description: query ? describeQuery(query) : null,
    parsedFresh,
    response,
    notice,
    unsupportedReason,
    textResults,
  };
};

export type CardEffectTagsResult =
  | {
      kind: 'card';
      card: { id: number; name: string; typeLine: string; archetypes: string[]; effectText: string | null; pendulumText: string | null };
      /** Null when the card has not been tagged yet. */
      tags: (CardTags & { taggedAt: string; source: string; locked: boolean }) | null;
      /** The card's text changed since it was tagged (or it was never tagged): a re-tag is queued. */
      stale: boolean;
    }
  | { kind: 'unknown_card'; name: string; suggestions: { id: number; name: string }[] };

/** A card's effect tags, by card id (a number) or by name (exact or unambiguous partial). */
export const cardEffectTags = async (db: Db, ref: string): Promise<CardEffectTagsResult> => {
  const pool = await getCardPool(db);
  const trimmed = ref.trim();
  const card = /^\d+$/.test(trimmed) ? pool.byId.get(Number(trimmed)) : lookupCard(pool, trimmed);
  if (!card) return { kind: 'unknown_card', name: trimmed, suggestions: await suggestCardNames(db, trimmed) };

  const [tags, queued] = await Promise.all([
    db.from('effect_card_tags').select('output,source,locked,tagged_at').eq('card_id', card.id).maybeSingle(),
    db.from('effect_tag_queue').select('card_id').eq('card_id', card.id).maybeSingle(),
  ]);
  if (tags.error) throw new Error(tags.error.message);
  if (queued.error) throw new Error(queued.error.message);

  const output = tags.data?.output ? tagOutputSchema.safeParse(tags.data.output) : null;
  return {
    kind: 'card',
    card: {
      id: card.id,
      name: currentCardName(card.name),
      typeLine: cardTypeLine(card, pool.frameNames),
      archetypes: [...(card.archetypes ?? [])],
      effectText: card.effect_text,
      pendulumText: card.pendulum_text,
    },
    tags:
      tags.data && output?.success
        ? { ...cardTags(output.data), taggedAt: tags.data.tagged_at, source: tags.data.source, locked: tags.data.locked }
        : null,
    stale: queued.data !== null,
  };
};
