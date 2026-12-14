import { cardEffectTags } from '#lib/server/effectSearchApi.js';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

const CORS = { 'access-control-allow-origin': '*' };

/**
 * One card's effect tags as JSON: `/api/cards/12642/effect-tags` or `/api/cards/Toadally%20Awesome/effect-tags`.
 * Each effect comes with its triggers and actions (with plain-English `text`), plus a `summary` of the distinct
 * verbs, events and zones. 404 with name suggestions when the card isn't found.
 */
export const GET: RequestHandler = async ({ locals, params }) => {
  const result = await cardEffectTags(locals.supabase, params.card.slice(0, 200));
  if (result.kind === 'unknown_card') return json(result, { status: 404, headers: CORS });
  return json(result, { headers: { ...CORS, 'cache-control': 'public, max-age=300' } });
};
