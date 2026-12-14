import { describe, expect, it } from 'vitest';
import { cardTags } from './cardTags';
import { tagOutputSchema } from './tagSchema';

const output = tagOutputSchema.parse({
  effects: [
    {
      effect_index: 0,
      snippet: 'You can discard this card; add 1 "Dark Magician" from your Deck to your hand.',
      effect_type: 'ignition',
      opt: 'hard',
      actions: [
        { verb: 'discard', is_self: true, is_cost: true, from_zones: ['hand'] },
        { verb: 'add_to_hand', quantity: 1, name_refs: ['Dark Magician'], from_zones: ['deck'], to_zones: ['hand'], from_side: 'you' },
      ],
    },
    {
      effect_index: 1,
      snippet: 'If this card is sent to the GY: Special Summon 1 Aqua monster from your GY.',
      effect_type: 'trigger',
      triggers: [{ event: 'send_to_gy', subject_is_self: true }],
      actions: [{ verb: 'special_summon', quantity: 1, target: { races: ['Aqua'], card_types: ['monster'] }, from_zones: ['gy'], from_side: 'you' }],
    },
  ],
});

describe('cardTags', () => {
  it('reads each trigger and action in plain English', () => {
    const { effects } = cardTags(output);
    expect(effects[0]!.actions.map((a) => a.text)).toEqual([
      'Cost: discards this card from the hand',
      'Adds 1 "Dark Magician" from your Deck to the hand',
    ]);
    expect(effects[1]!.actions[0]!.text).toBe('Special Summons 1 Aqua monster from your GY');
    expect(effects[1]!.triggers[0]!.text).toMatch(/sent to the GY/i);
    // The tag fields themselves are kept.
    expect(effects[0]).toMatchObject({ effect_index: 0, effect_type: 'ignition', opt: 'hard' });
    expect(effects[0]!.actions[1]).toMatchObject({ verb: 'add_to_hand', name_refs: ['Dark Magician'] });
  });

  it('summarizes the distinct verbs, events and zones', () => {
    expect(cardTags(output).summary).toEqual({
      verbs: ['add_to_hand', 'discard', 'special_summon'],
      events: ['send_to_gy'],
      zones: ['deck', 'gy', 'hand'],
    });
  });

  it('handles a card with no effects', () => {
    expect(cardTags({ effects: [], unmapped: [] })).toEqual({ effects: [], summary: { verbs: [], events: [], zones: [] } });
  });
});
