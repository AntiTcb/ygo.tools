import { describe, expect, it } from 'vitest';
import type { CardFilterRow } from '../db/cardFilterEval';
import type { ComplexFrameTypeRow } from '../db/cardFilterRule';
import type { CardPool, Db, PoolCard } from './db';
import { addReason, classify, getCardPool, namedCardsIn, RuleMatcher, targetSpecificity, type Reason, type ResolvedTarget } from './searchEngine';
import { buildNameIndex } from './store';
import { targetToRule } from './targetRule';
import type { Target } from './tagSchema';

const complexRows: ComplexFrameTypeRow[] = [
  { id: 1, subtype_1: 1, subtype_2: null, subtype_3: null }, // Effect
  { id: 16, subtype_1: 8, subtype_2: 1, subtype_3: null }, // Tuner／Effect
  { id: 23, subtype_1: 10, subtype_2: 1, subtype_3: null }, // Xyz／Effect
];

const card = (name: string, row: Partial<CardFilterRow> & Pick<CardFilterRow, 'id'>): PoolCard =>
  ({
    name,
    effect_text: null,
    atk: null,
    def: null,
    level: null,
    link_rating: null,
    pend_scale_l: null,
    pend_scale_r: null,
    attribute_id: null,
    species_id: null,
    frame_type_id: null,
    effect_id: null,
    link_arrows: null,
    pendulum_text: null,
    ...row,
  }) as PoolCard;

// WATER is attribute 3, Aqua is species 14.
const toadally = card('Toadally Awesome', {
  id: 12642,
  level: 2,
  atk: 2200,
  def: 0,
  attribute_id: 3,
  species_id: 14,
  frame_type_id: 23,
  effect_id: 0,
});
const tunerFish = card('Tuner Fish', { id: 6001, level: 4, atk: 1500, def: 1000, attribute_id: 3, species_id: 8, frame_type_id: 16 });
const owner = card('Owner', { id: 7000, level: 4, attribute_id: 3, species_id: 14, frame_type_id: 1 });

const rule = (t: Target) => targetToRule(t, () => undefined).rule;

const effect = (t: Target | null, extra: Partial<Parameters<typeof classify>[1]> = {}) => ({
  rule: t ? rule(t) : null,
  specificity: targetSpecificity(t),
  nameRefs: [],
  isSelf: false,
  contextual: false,
  owner,
  ...extra,
});

describe('targetSpecificity', () => {
  it('ignores card types and name exclusions', () => {
    expect(targetSpecificity(null)).toBe(0);
    expect(targetSpecificity({ card_types: ['monster'] })).toBe(0);
    expect(targetSpecificity({ card_types: ['monster'], exclude_names: ['Toadally Awesome'] })).toBe(0);
  });

  it('counts restricting fields', () => {
    expect(targetSpecificity({ attributes: ['WATER'] })).toBe(1);
    expect(targetSpecificity({ card_types: ['spell', 'trap'] })).toBe(1);
    expect(targetSpecificity({ attributes: ['WATER'], races: ['Aqua'], rank: { op: 'lte', value: 2 } })).toBe(3);
  });
});

describe('classify', () => {
  const matcher = new RuleMatcher(complexRows);
  const named: ResolvedTarget = { kind: 'card', card: toadally };

  it('ranks an effect naming the card above restriction matches', () => {
    expect(classify(named, effect({ races: ['Aqua'] }, { nameRefs: [12642] }), matcher)).toBe('name');
    expect(classify(named, effect({ attributes: ['WATER'], monster_kinds: ['xyz'] }), matcher)).toBe('property');
    expect(classify(named, effect({ attributes: ['WATER'] }, { contextual: true }), matcher)).toBe('contextual');
  });

  it('treats card-type-only and missing restrictions as unrestricted', () => {
    expect(classify(named, effect(null), matcher)).toBe('unrestricted');
    expect(classify(named, effect({ card_types: ['monster'] }), matcher)).toBe('unrestricted');
  });

  it('rejects effects whose restrictions exclude the card', () => {
    expect(classify(named, effect({ attributes: ['FIRE'] }), matcher)).toBeNull();
    expect(classify(named, effect({ monster_kinds: ['link'] }), matcher)).toBeNull();
  });

  it('only counts "itself" effects on the asked-about card', () => {
    expect(classify(named, effect(null, { isSelf: true, owner: toadally }), matcher)).toBe('self');
    expect(classify(named, effect(null, { isSelf: true }), matcher)).toBeNull();
  });

  it('separates restrictions covering every described card from partial overlaps', () => {
    const water = rule({ attributes: ['WATER'] });
    const want: ResolvedTarget = { kind: 'cards', rule: water, cards: [toadally, tunerFish], key: 'water' };
    expect(classify(want, effect({ attributes: ['WATER'] }), matcher)).toBe('property');
    expect(classify(want, effect({ races: ['Aqua'] }), matcher)).toBe('partial');
    expect(classify(want, effect({ attributes: ['FIRE'] }), matcher)).toBeNull();
    expect(classify(want, effect({ card_types: ['monster'] }), matcher)).toBe('unrestricted');
  });

  it('ranks an effect naming one of several described cards as partial', () => {
    const water = rule({ attributes: ['WATER'] });
    const many: ResolvedTarget = { kind: 'cards', rule: water, cards: [toadally, tunerFish], key: 'water' };
    const one: ResolvedTarget = { kind: 'cards', rule: water, cards: [toadally], key: 'toadally' };
    expect(classify(many, effect(null, { nameRefs: [12642] }), matcher)).toBe('partial');
    expect(classify(one, effect(null, { nameRefs: [12642] }), matcher)).toBe('name');
  });

  it('ranks an effect on itself as a partial fit for a description', () => {
    const water = rule({ attributes: ['WATER'] });
    const want: ResolvedTarget = { kind: 'cards', rule: water, cards: [toadally, tunerFish], key: 'water' };
    expect(classify(want, effect(null, { isSelf: true, owner: toadally }), matcher)).toBe('partial');
    expect(classify(want, effect(null, { isSelf: true, owner: card('Fire Guy', { id: 9, attribute_id: 5 }) }), matcher)).toBeNull();
  });

  it('gives "match" when the query has no target, and nothing for unknown names', () => {
    expect(classify({ kind: 'none' }, effect({ attributes: ['FIRE'] }), matcher)).toBe('match');
    expect(classify({ kind: 'unknown', name: 'Toadaly', suggestions: [] }, effect(null), matcher)).toBeNull();
  });
});

describe('addReason', () => {
  const reason = (effectId: number, tier: Reason['tier'], specificity: number, why = 'x'): Reason => ({
    effectId,
    tier,
    specificity,
    why,
    note: null,
  });

  it('keeps the best tier only, most specific first, at most three', () => {
    const byCard = new Map<number, Reason[]>();
    const reasons = [
      reason(1, 'unrestricted', 0),
      reason(2, 'property', 1),
      reason(3, 'unrestricted', 0),
      reason(4, 'property', 3),
      reason(5, 'property', 2),
      reason(6, 'property', 1),
    ];
    for (const r of reasons) addReason(byCard, 7, r);
    expect(byCard.get(7)!.map((r) => r.effectId)).toEqual([4, 5, 2]);
  });

  it('shows the same description of one effect once', () => {
    const byCard = new Map<number, Reason[]>();
    for (const r of [reason(1, 'match', 0), reason(1, 'match', 0), reason(1, 'match', 0, 'y')]) addReason(byCard, 7, r);
    expect(byCard.get(7)!.map((r) => r.why)).toEqual(['x', 'y']);
  });
});

describe('namedCardsIn', () => {
  const cards = [
    card('Pot of Greed', { id: 1 }),
    card('Dark Magician', { id: 2 }),
    card('Dark Magician Girl', { id: 3 }),
    card("Harpie's Feather Duster", { id: 4 }),
    card('Ash Blossom & Joyous Spring', { id: 5 }),
    card('Barrier', { id: 6 }),
    card('Greed', { id: 7 }),
  ];
  const pool = { cards, byId: new Map(cards.map((c) => [c.id, c])), names: buildNameIndex(cards) } as CardPool;
  const names = (request: string) => namedCardsIn(pool, request).map((c) => c.name);

  it('finds full names, ignoring case and punctuation', () => {
    expect(names('cards like pot of greed')).toEqual(['Pot of Greed']);
    expect(names('cards like harpies feather duster')).toEqual(["Harpie's Feather Duster"]);
  });

  it('prefers the longest name and skips names inside it', () => {
    expect(names('Dark Magician Girl support')).toEqual(['Dark Magician Girl']);
    expect(names('cards like Pot of Greed and Dark Magician')).toEqual(['Dark Magician', 'Pot of Greed']);
  });

  it('ignores short one-word names that are ordinary words', () => {
    expect(names('cards that make a barrier')).toEqual([]);
  });

  it('reads a shortened name after "like"', () => {
    expect(names('cards like ash blossom')).toEqual(['Ash Blossom & Joyous Spring']);
    expect(names('cards that draw 2')).toEqual([]);
  });
});

describe('getCardPool', () => {
  /** A client whose every query chain resolves to `result`. */
  const fakeDb = (result: Promise<unknown>) => {
    const chain: unknown = new Proxy({}, { get: (_, key) => (key === 'then' ? result.then.bind(result) : () => chain) });
    return { from: () => chain } as unknown as Db;
  };

  it('does not make later requests wait on a load that never settles', async () => {
    void getCardPool(fakeDb(Promise.race([]))); // the request that started this load was cancelled
    const pool = await getCardPool(fakeDb(Promise.resolve({ data: [], error: null })));
    expect(pool.cards).toEqual([]);
    expect(await getCardPool(fakeDb(Promise.race([])))).toBe(pool);
  });
});
