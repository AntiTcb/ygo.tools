import { GIZMEK_UKA_EXCLUDED_FRAME_TYPE_IDS, isLegalGizmekUkaMonster } from '#lib/db/gizmekuka.js';
import { isTokenFrameName } from '#lib/db/metaltronus.js';
import type { PageServerLoad } from './$types';

const CARD_SELECT = 'id,name,effect_text,frame_type_id,atk,def,level,attribute_id,species_id,link_rating,pend_scale_l,pend_scale_r';

export const load: PageServerLoad = async ({ locals }) => {
  const [cardsRes, monsterTypesRes, cardFrameTypesRes] = await Promise.all([
    locals.supabase
      .from('neuron_cards')
      .select(CARD_SELECT)
      .eq('language', 'en')
      .not('frame_type_id', 'in', `(${GIZMEK_UKA_EXCLUDED_FRAME_TYPE_IDS.join(',')})`),
    locals.supabase.from('neuron_monster_types').select('id,name').eq('language', 'en'),
    locals.supabase.from('neuron_complex_frame_types').select('id,name').eq('language', 'en'),
  ]);

  if (cardsRes.error) {
    console.error('error loading gizmek uka monsters', cardsRes.error);
    return { cards: [], lookups: emptyLookups() };
  }

  if (monsterTypesRes.error) console.error('neuron_monster_types', monsterTypesRes.error);
  if (cardFrameTypesRes.error) console.error('neuron_complex_frame_types', cardFrameTypesRes.error);

  const tokenFrameTypeIds = new Set((cardFrameTypesRes.data ?? []).filter((row) => isTokenFrameName(row.name)).map((row) => row.id));

  return {
    cards: (cardsRes.data ?? []).filter((card) => isLegalGizmekUkaMonster(card, tokenFrameTypeIds)),
    lookups: {
      monsterTypes: monsterTypesRes.data ?? [],
      cardFrameTypes: cardFrameTypesRes.data ?? [],
    },
  };
};

const emptyLookups = () => ({
  monsterTypes: [] as { id: number; name: string | null }[],
  cardFrameTypes: [] as { id: number; name: string }[],
});
