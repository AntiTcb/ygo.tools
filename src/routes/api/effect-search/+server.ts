import { parseView } from '#lib/effect-search/resultView.js';
import { searchEffects } from '#lib/server/effectSearchApi.js';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

const CORS = { 'access-control-allow-origin': '*' };

/**
 * Effect search as JSON.
 *
 * - `?q=<plain-English request>`: parsed by the model (rate limited per IP), e.g. `q=cards that banish from the GY`.
 * - `?ast=<encoded query>`: replays a query from an earlier response's `ast` (or a /search link) without the model.
 * - Result view, as on /search: `kind`, `attr`, `race`, `arch` (repeatable filters), `sort`, `page`.
 *
 * 429 when rate limited, 503 when no parser model is configured, 400 without `q` or `ast`.
 */
export const GET: RequestHandler = async ({ locals, url, getClientAddress }) => {
  const q = url.searchParams.get('q') ?? '';
  const ast = url.searchParams.get('ast');
  if (!q.trim() && !ast) return json({ error: 'Pass ?q=<request> or ?ast=<encoded query>' }, { status: 400, headers: CORS });

  const result = await searchEffects(locals.supabase, { q, ast, view: parseView(url.searchParams) }, getClientAddress());
  const status = result.notice === 'rate_limited' ? 429 : result.notice === 'unavailable' ? 503 : 200;
  // Replays are deterministic; parses are cached by AI Gateway anyway.
  const cache = status === 200 && result.response ? 'public, max-age=300' : 'no-store';
  return json(result, { status, headers: { ...CORS, 'cache-control': cache } });
};
