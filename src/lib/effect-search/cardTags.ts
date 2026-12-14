import { humanizeAction, humanizeTrigger } from './humanize';
import type { TagAction, TagEffect, TagOutput, TagTrigger } from './tagSchema';

export type CardTagEffect = Omit<TagEffect, 'actions' | 'triggers'> & {
  triggers: (TagTrigger & { text: string })[];
  actions: (TagAction & { text: string })[];
};

/** A card's effect tags, for the API: each effect with plain-English readings, plus the distinct terms used. */
export type CardTags = {
  effects: CardTagEffect[];
  /** Distinct vocabulary terms across all effects, sorted: what the card can be found by on /search. */
  summary: { verbs: string[]; events: string[]; zones: string[] };
};

const sorted = (s: Set<string>) => [...s].sort();

export const cardTags = (output: TagOutput): CardTags => {
  const verbs = new Set<string>();
  const events = new Set<string>();
  const zones = new Set<string>();
  const effects = output.effects.map((e) => {
    for (const t of e.triggers) {
      events.add(t.event);
      for (const z of t.from_zones) zones.add(z);
    }
    for (const a of e.actions) {
      verbs.add(a.verb);
      for (const z of [...a.from_zones, ...a.to_zones]) zones.add(z);
    }
    return {
      ...e,
      triggers: e.triggers.map((t) => ({ ...t, text: humanizeTrigger(t) })),
      actions: e.actions.map((a) => ({ ...a, text: humanizeAction(a) })),
    };
  });
  return { effects, summary: { verbs: sorted(verbs), events: sorted(events), zones: sorted(zones) } };
};
