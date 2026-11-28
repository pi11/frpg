import { describe, expect, it } from 'vitest';
import {
  EliteKillTrigger, HurtTrigger, KillsTrigger, LevelUpTrigger, LowHpTrigger, StartTrigger, TimerTrigger,
  type TraitMemory,
} from '../behaviors/traits/triggers';
import type { PickupContext } from '../behaviors/types';
import { getCatalog } from '../content/catalog';
import { HeroTraits, rankSprite, rankStats } from './heroRanks';

const { heroes, balance } = getCatalog();

function context(random = 0) {
  const log = { heal: [] as number[], caps: 0, blast: 0, magnet: 0, buffs: [] as string[] };
  const value: PickupContext = {
    rng: () => random, luck: () => 0, hero: { x: 0, y: 0 },
    heal: (fraction) => { log.heal.push(fraction); },
    attractAll: () => { log.magnet += 1; },
    blast: () => { log.blast += 1; },
    addCaps: (amount) => { log.caps += amount; },
    openChest: () => undefined,
    addBuff: (id) => { log.buffs.push(id); },
    addXpFraction: () => undefined,
    freezeEnemies: () => undefined,
    shieldFromShots: () => undefined,
  };
  return { value, log };
}

describe('trait triggers', () => {
  it('start fires once at the start, elite kills only on elites', () => {
    expect(new StartTrigger().fires({ type: 'start' })).toBe(true);
    expect(new StartTrigger().fires({ type: 'levelUp' })).toBe(false);
    const elite = new EliteKillTrigger();
    expect(elite.fires({ type: 'kill', elite: true })).toBe(true);
    expect(elite.fires({ type: 'kill', elite: false })).toBe(false);
  });

  it('timer fires every interval of game time, the first after one interval', () => {
    const timer = new TimerTrigger();
    const memory: TraitMemory = {};
    const at = (now: number) => timer.fires({ type: 'tick', now }, { everyMs: 1000 }, memory);
    expect([at(0), at(999), at(1000), at(1500), at(2000)]).toEqual([false, false, true, false, true]);
  });

  it('kills and level ups count their own events', () => {
    const kills = new KillsTrigger();
    const memory: TraitMemory = {};
    const fired = Array.from({ length: 7 }, () => kills.fires({ type: 'kill', elite: false }, { every: 3 }, memory));
    expect(fired).toEqual([false, false, true, false, false, true, false]);
    expect(kills.fires({ type: 'levelUp' }, { every: 1 }, {})).toBe(false);
    const levels = new LevelUpTrigger();
    expect(levels.fires({ type: 'levelUp' }, levels.paramsSchema.parse({}), {})).toBe(true);
  });

  it('low HP fires below the line and then rests', () => {
    const low = new LowHpTrigger();
    const memory: TraitMemory = {};
    const params = { below: 0.3, cooldownMs: 1000 };
    const hit = (hpFraction: number, now: number) => low.fires({ type: 'hurt', hpFraction, now }, params, memory);
    expect([hit(0.5, 0), hit(0.2, 10), hit(0.1, 500), hit(0.1, 1010)]).toEqual([false, true, false, true]);
  });

  it('hurt fires by chance and respects its cooldown', () => {
    const hurt = new HurtTrigger();
    const params = { chance: 0.2, cooldownMs: 1000 };
    const hit = { type: 'hurt' as const, hpFraction: 0.9, now: 0 };
    expect(hurt.fires(hit, params, {}, () => 0.5)).toBe(false);
    const memory: TraitMemory = {};
    expect(hurt.fires(hit, params, memory, () => 0.1)).toBe(true);
    expect(hurt.fires({ ...hit, now: 500 }, params, memory, () => 0.1)).toBe(false);
  });
});

describe('hero ranks', () => {
  it('every hero has one rank per price, each a little stronger and with its own trait', () => {
    for (const hero of Object.values(heroes)) {
      expect(hero.ranks.length, hero.id).toBe(balance.heroXp.rankCosts.length);
      const names = hero.ranks.map((rank) => rank.trait.name);
      expect(new Set(names).size, hero.id).toBe(names.length);
      for (const rank of hero.ranks) {
        expect(rank.trait.effect.type).not.toBe('chest');
        for (const effect of rank.stats) expect(effect.value, hero.id).toBeGreaterThan(0);
      }
    }
    const costs = balance.heroXp.rankCosts;
    costs.slice(1).forEach((cost, index) => expect(cost).toBeGreaterThan(costs[index]!));
  });

  it('adds up stats and traits of the ranks below and changes the look', () => {
    const wanderer = heroes.wanderer!;
    expect(rankStats(wanderer, 0)).toEqual([]);
    expect(rankStats(wanderer, 2)).toEqual([...wanderer.ranks[0]!.stats, ...wanderer.ranks[1]!.stats]);
    expect(rankStats(wanderer, 99)).toHaveLength(wanderer.ranks.flatMap((rank) => rank.stats).length);
    expect(rankSprite(wanderer, 0)).toBe(wanderer.sprite);
    expect(rankSprite(wanderer, 3)).toBe(`${wanderer.sprite}_r3`);
    expect(new HeroTraits(wanderer, 0).count).toBe(0);
    expect(new HeroTraits(wanderer, 5).count).toBe(5);
  });

  it('applies the effect of a trait that fires and names it', () => {
    const wanderer = heroes.wanderer!;
    const traits = new HeroTraits(wanderer, 4);
    const { value, log } = context();
    // Rank 4: a level up heals; rank 1 needs low HP.
    expect(traits.handle({ type: 'levelUp' }, value)).toEqual([wanderer.ranks[3]!.trait.name]);
    expect(log.heal).toHaveLength(1);
    expect(traits.handle({ type: 'hurt', hpFraction: 0.9, now: 0 }, value)).toEqual([]);
    expect(traits.handle({ type: 'hurt', hpFraction: 0.1, now: 0 }, value)).toEqual([wanderer.ranks[0]!.trait.name]);
    expect(traits.name('trait:wanderer:1')).toBe(wanderer.ranks[0]!.trait.name);
  });
});
