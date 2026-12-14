import { loadVocab } from '#lib/effect-search/db.js';
import { parseView } from '#lib/effect-search/resultView.js';
import { archetypeNames } from '#lib/effect-search/searchEngine.js';
import { searchEffects } from '#lib/server/effectSearchApi.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url, getClientAddress }) => {
  const db = locals.supabase;
  const view = parseView(url.searchParams);

  // Verb/zone lists for the query chips.
  const vocabPromise = loadVocab(db).then(({ vocab }) => vocab);

  const result = await searchEffects(db, { q: url.searchParams.get('q') ?? '', ast: url.searchParams.get('ast'), view }, getClientAddress());

  return {
    ...result,
    view,
    vocab: await vocabPromise,
    /** Suggestions for the query editor's archetype fields (also shown, blank, when the request couldn't be parsed). */
    archetypes: result.query || result.q ? await archetypeNames(db).catch(() => []) : [],
  };
};
