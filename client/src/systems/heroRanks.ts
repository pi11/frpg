import { pickupEffects, traitTriggers } from '../behaviors/registry';
import type { TraitEvent, TraitMemory } from '../behaviors/traits/triggers';
import type { PickupContext } from '../behaviors/types';
import type { HeroDefinition, HeroRank, StatEffect } from '../content/schemas';

/**
 * Hero ranks bought with the hero's own experience: stat changes, the look of the hero and a
 * small trait per rank. Ranks add up, so rank 3 has everything of ranks 1–3.
 */

export function clampRank(hero: HeroDefinition, rank: number): number {
  return Math.max(0, Math.min(hero.ranks.length, Math.floor(rank)));
}

/** The ranks a hero has at `rank`, first one first. */
export function ranksUpTo(hero: HeroDefinition, rank: number): HeroRank[] {
  return hero.ranks.slice(0, clampRank(hero, rank));
}

export function rankStats(hero: HeroDefinition, rank: number): StatEffect[] {
  return ranksUpTo(hero, rank).flatMap((item) => item.stats);
}

/** Atlas key of the hero at this rank: `<sprite>_r<rank>`, the plain sprite at rank 0. */
export function rankSprite(hero: HeroDefinition, rank: number): string {
  const level = clampRank(hero, rank);
  return level ? `${hero.sprite}_r${level}` : hero.sprite;
}

interface ActiveTrait {
  readonly id: string;
  readonly name: string;
  readonly trigger: string;
  readonly triggerParams: unknown;
  readonly effect: string;
  readonly effectParams: unknown;
  readonly memory: TraitMemory;
}

/** The traits of one run: sends events to the triggers and applies the effects that fire. */
export class HeroTraits {
  private readonly traits: ActiveTrait[];

  constructor(hero: HeroDefinition, rank: number) {
    this.traits = ranksUpTo(hero, rank).map((item, index) => {
      const trigger = traitTriggers[item.trait.trigger.type];
      const effect = pickupEffects[item.trait.effect.type];
      if (!trigger || !effect) throw new Error(`hero ${hero.id} rank ${index + 1}: unknown trait`);
      return {
        id: `trait:${hero.id}:${index + 1}`, name: item.trait.name,
        trigger: item.trait.trigger.type, triggerParams: trigger.paramsSchema.parse(item.trait.trigger.params),
        effect: item.trait.effect.type, effectParams: effect.paramsSchema.parse(item.trait.effect.params),
        memory: {},
      };
    });
  }

  get count(): number {
    return this.traits.length;
  }

  /** Name of a trait by the id its effects use (`trait:<hero>:<rank>`). */
  name(id: string): string | undefined {
    return this.traits.find((trait) => trait.id === id)?.name;
  }

  /** Returns the names of the traits that fired, for a short label in the run. */
  handle(event: TraitEvent, context: PickupContext): string[] {
    const fired: string[] = [];
    for (const trait of this.traits) {
      if (!traitTriggers[trait.trigger]!.fires(event, trait.triggerParams, trait.memory, () => context.rng())) continue;
      pickupEffects[trait.effect]!.apply(context, trait.effectParams, trait.id);
      fired.push(trait.name);
    }
    return fired;
  }
}
