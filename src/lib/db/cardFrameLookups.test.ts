import { expect, it } from 'vitest';
import { load as gizmekuka } from '../../routes/gizmekuka/+page.server';
import { load as metaltronus } from '../../routes/metaltronus/+page.server';
import { load as smallworld } from '../../routes/smallworld/+page.server';

const TABLES: Record<string, unknown[]> = {
  neuron_card_frame_types: [{ id: 3, name: 'Ritual' }],
  neuron_complex_frame_types: [{ id: 3, name: 'Fusion／Effect' }],
};

/** Every filter returns the query itself; awaiting it gives the table's rows. */
const from = (table: string) => {
  const query = Object.assign(Promise.resolve({ data: TABLES[table] ?? [], error: null }), {
    select: () => query,
    eq: () => query,
    not: () => query,
  });
  return query;
};

// neuron_cards.frame_type_id is an id of the complex table; the simple table reuses the same numbers.
it.each([
  ['smallworld', smallworld],
  ['metaltronus', metaltronus],
  ['gizmekuka', gizmekuka],
])('/%s names card frames from the complex frame table', async (_page, load) => {
  const data = await (load as (event: unknown) => Promise<unknown>)({ locals: { supabase: { from } } });
  expect(data).toMatchObject({ lookups: { cardFrameTypes: [{ id: 3, name: 'Fusion／Effect' }] } });
});
