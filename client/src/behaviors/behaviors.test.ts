import { describe, expect, it } from 'vitest';
import { getCatalog } from '../content/catalog';
import type { WeaponDefinition, WeaponLevel } from '../content/schemas';
import { biomeAt, generateChunk } from '../systems/WorldDecor';
import { enemyBehaviors, pickupEffects, weaponBehaviors } from './registry';
import type {
  BlastSpec, CombatContext, EnemyContext, Mob, PickupContext, Point, ProjectileSpec, WeaponState, ZoneSpec,
} from './types';

function mob(x: number, y: number, speed = 50, hpFraction = 1):
  Mob & { telegraphs: boolean[]; hpFraction: number; burrowed: boolean } {
  const state = {
    x, y, velocityX: 0, velocityY: 0, speed, hpFraction, memory: {} as Record<string, number>,
    telegraphs: [] as boolean[], burrowed: false,
    setVelocity(vx: number, vy: number) { state.velocityX = vx; state.velocityY = vy; },
    telegraph(on: boolean) { state.telegraphs.push(on); },
    setBurrowed(on: boolean) { state.burrowed = on; },
  };
  return state;
}

function enemyContext(hero: Point, now = 0) {
  const log = {
    shots: [] as { vx: number; vy: number; damage: number }[],
    explosions: [] as { radius: number; damage: number }[],
    summons: [] as { id: string; count: number }[],
    shockwaves: [] as { radius: number; damage: number }[],
    heals: [] as { radius: number; fraction: number }[],
  };
  const context: EnemyContext & { now: number } = {
    hero, now,
    shoot: (_from, vx, vy, damage) => { log.shots.push({ vx, vy, damage }); },
    explode: (_mob, radius, damage) => { log.explosions.push({ radius, damage }); },
    summon: (id, count) => { log.summons.push({ id, count }); },
    shockwave: (_center, radius, damage) => { log.shockwaves.push({ radius, damage }); },
    healAround: (_healer, radius, fraction) => { log.heals.push({ radius, fraction }); return 1; },
  };
  return { context, log };
}

const enemy = (type: string) => enemyBehaviors[type]!;

describe('enemy behaviors', () => {
  it('chaser steers towards the hero', () => {
    const target = mob(0, 0, 60);
    enemy('chaser').update(target, enemyContext({ x: 100, y: 0 }).context, { turnRate: 100 }, 1000);
    expect(target.velocityX).toBeCloseTo(60);
    expect(target.velocityY).toBeCloseTo(0);
  });

  it('charger winds up, dashes in a fixed direction, then cools down', () => {
    const params = { turnRate: 10, chargeRange: 100, windupMs: 500, chargeSpeed: 200, chargeMs: 300, cooldownMs: 1000 };
    const target = mob(0, 0);
    const { context } = enemyContext({ x: 50, y: 0 });
    enemy('charger').update(target, context, params, 16);
    expect(target.telegraphs).toEqual([true]);
    expect(target.velocityX).toBe(0);
    context.now = 500;
    enemy('charger').update(target, context, params, 16);
    context.now = 516;
    enemy('charger').update(target, context, params, 16);
    expect(target.velocityX).toBe(200);
    expect(target.telegraphs).toEqual([true, false]);
    context.now = 900;
    enemy('charger').update(target, context, params, 16);
    context.now = 916;
    enemy('charger').update(target, context, params, 16);
    expect(target.telegraphs).toHaveLength(2);
  });

  it('ranged keeps its distance and fires a spread volley on cooldown', () => {
    const params = {
      turnRate: 100, preferredRange: 100, fireCooldownMs: 1000, projectileSpeed: 120,
      projectileDamage: 7, projectileSprite: 'projectiles/slug', lifetimeMs: 1000, shots: 3, spreadDegrees: 30,
    };
    const close = mob(0, 0, 50);
    const { context, log } = enemyContext({ x: 20, y: 0 });
    enemy('ranged').update(close, context, params, 1000);
    expect(close.velocityX).toBeLessThan(0);
    expect(log.shots).toHaveLength(0);
    context.now = 600;
    enemy('ranged').update(close, context, params, 16);
    expect(log.shots).toHaveLength(3);
    expect(log.shots[1]!.vx).toBeCloseTo(120);
    expect(log.shots.every((shot) => shot.damage === 7)).toBe(true);
  });

  it('exploder lights a fuse in range and explodes after it', () => {
    const params = { turnRate: 6, triggerRange: 24, fuseMs: 700, radius: 34, damage: 16 };
    const target = mob(0, 0);
    const { context, log } = enemyContext({ x: 10, y: 0 }, 100);
    enemy('exploder').update(target, context, params, 16);
    expect(target.telegraphs).toEqual([true]);
    context.now = 799;
    enemy('exploder').update(target, context, params, 16);
    expect(log.explosions).toHaveLength(0);
    context.now = 800;
    enemy('exploder').update(target, context, params, 16);
    expect(log.explosions).toEqual([{ radius: 34, damage: 16 }]);
  });

  it('weaver zigzags towards the hero at full speed', () => {
    const params = { turnRate: 1000, amplitude: 0.8, frequencyHz: 1 };
    const target = mob(0, 0, 100);
    const { context } = enemyContext({ x: 500, y: 0 });
    const sideways: number[] = [];
    for (let now = 0; now < 1000; now += 125) {
      context.now = now;
      enemy('weaver').update(target, context, params, 1000);
      expect(target.velocityX).toBeGreaterThan(0);
      expect(Math.hypot(target.velocityX, target.velocityY)).toBeCloseTo(100);
      sideways.push(target.velocityY);
    }
    expect(Math.max(...sideways)).toBeGreaterThan(50);
    expect(Math.min(...sideways)).toBeLessThan(-50);
  });

  it('burrower digs in, tunnels to the hero and bursts out with a shockwave', () => {
    const params = {
      turnRate: 10, surfaceMs: 1000, undergroundSpeed: 200, maxBurrowMs: 3000,
      emergeRange: 30, windupMs: 400, emergeRadius: 40, emergeDamage: 15,
    };
    const target = mob(0, 0);
    const { context, log } = enemyContext({ x: 300, y: 0 });
    enemy('burrower').update(target, context, params, 16);
    expect(target.burrowed).toBe(false);
    context.now = 1000;
    enemy('burrower').update(target, context, params, 16);
    expect(target.burrowed).toBe(true);
    target.x = 280;
    context.now = 1200;
    enemy('burrower').update(target, context, params, 16);
    expect(target.telegraphs).toEqual([true]);
    context.now = 1599;
    enemy('burrower').update(target, context, params, 16);
    expect(log.shockwaves).toHaveLength(0);
    context.now = 1600;
    enemy('burrower').update(target, context, params, 16);
    expect(target.burrowed).toBe(false);
    expect(log.shockwaves).toEqual([{ radius: 40, damage: 15 }]);
  });

  it('healer keeps back and heals allies on cooldown', () => {
    const params = { turnRate: 100, preferredRange: 150, healRadius: 90, healFraction: 0.2, cooldownMs: 2000 };
    const target = mob(0, 0);
    const { context, log } = enemyContext({ x: 50, y: 0 });
    enemy('healer').update(target, context, params, 1000);
    expect(target.velocityX).toBeLessThan(0);
    expect(log.heals).toHaveLength(0);
    context.now = 1000;
    enemy('healer').update(target, context, params, 16);
    expect(log.heals).toEqual([{ radius: 90, fraction: 0.2 }]);
    context.now = 2000;
    enemy('healer').update(target, context, params, 16);
    expect(log.heals).toHaveLength(1);
  });

  it('boss changes AI by HP and summons once per new phase', () => {
    const boss = getCatalog().enemies.junk_king!;
    const behavior = enemy('boss_phases');
    const target = mob(0, 0, 40, 1);
    const { context, log } = enemyContext({ x: 300, y: 0 });
    behavior.update(target, context, boss.ai.params, 16);
    expect(log.summons).toEqual([]);
    target.hpFraction = 0.5;
    behavior.update(target, context, boss.ai.params, 16);
    behavior.update(target, context, boss.ai.params, 16);
    expect(log.summons).toEqual([{ id: 'cleaner_bot', count: 10 }]);
    target.hpFraction = 0.2;
    behavior.update(target, context, boss.ai.params, 16);
    expect(log.summons.at(-1)).toEqual({ id: 'raider', count: 6 });
  });
});

function combat(stats: Partial<Record<string, number>> = {}, enemies: Point[] = [{ x: 100, y: 0 }]) {
  const log = {
    projectiles: [] as ProjectileSpec[], zones: [] as ZoneSpec[], hits: [] as number[],
    orbiters: [] as number[], auras: [] as number[],
    strikes: [] as { target: Point; damage: number }[], bolts: [] as number[],
    blasts: [] as BlastSpec[], beams: [] as [Point, Point][],
  };
  const lastHit = new Map<string, number>();
  const context: CombatContext & { now: number } = {
    hero: { x: 0, y: 0 }, now: 0,
    rng: () => 0,
    stat: (key) => stats[key] ?? 0,
    nearestTo: (center, range, skip) => enemies
      .filter((item) => !skip.has(item) && Math.hypot(item.x - center.x, item.y - center.y) <= range)
      .sort((a, b) => Math.hypot(a.x - center.x, a.y - center.y) - Math.hypot(b.x - center.x, b.y - center.y))[0] ?? null,
    strike: (target, damage) => { log.strikes.push({ target, damage }); },
    drawBolt: (path) => { log.bolts.push(path.length); },
    nearestEnemy: () => enemies[0] ?? null,
    randomEnemyWithin: () => enemies[0] ?? null,
    damageInRadius: (_center, _radius, damage, limit) => {
      if (limit) {
        if (context.now - (lastHit.get(limit.owner) ?? -Infinity) < limit.cooldownMs) return 0;
        lastHit.set(limit.owner, context.now);
      }
      log.hits.push(damage);
      return 1;
    },
    spawnProjectile: (spec) => { log.projectiles.push(spec); },
    spawnZone: (spec) => { log.zones.push(spec); },
    scheduleBlast: (spec) => { log.blasts.push(spec); },
    drawBeam: (from, to) => { log.beams.push([from, to]); },
    placeOrbiters: (_owner, _sprite, positions) => { log.orbiters.push(positions.length); },
    showAura: (_owner, radius) => { log.auras.push(radius); },
  };
  return { context, log };
}

function weapon(id: string): { definition: WeaponDefinition; level: (n: number) => WeaponLevel } {
  const definition = getCatalog().weapons[id]!;
  return { definition, level: (n) => definition.levels[n - 1]! };
}
const state = (): WeaponState => ({ level: 1, clock: 0, activeUntil: 0, angle: 0 });

describe('weapon behaviors', () => {
  it('projectile adds projectileCount shots, bonus damage and pierce', () => {
    const laser = weapon('laser_rifle');
    const { context, log } = combat({ projectileCount: 1, damage: 3 });
    const result = weaponBehaviors.projectile!.fire(context, laser.definition, laser.level(3),
      laser.definition.behavior.params, state());
    expect(result).toBe('fired');
    expect(log.projectiles).toHaveLength(laser.level(3).shots + 1);
    expect(log.projectiles[0]!.damage).toBe(laser.level(3).damage + 3);
    expect(log.projectiles[0]!.pierce).toBe(laser.level(3).pierce);
  });

  it('projectile waits without a target', () => {
    const pistol = weapon('scrap_pistol');
    const { context } = combat({}, []);
    expect(weaponBehaviors.projectile!.fire(context, pistol.definition, pistol.level(1),
      pistol.definition.behavior.params, state())).toBe('skip');
  });

  it('orbit spins drones while active and limits hits per cooldown', () => {
    const drone = weapon('orbit_drone');
    const behavior = weaponBehaviors.orbit!;
    const params = drone.definition.behavior.params;
    const { context, log } = combat({ projectileCount: 1 });
    const own = state();
    behavior.fire(context, drone.definition, drone.level(2), params, own);
    behavior.update!(context, drone.definition, drone.level(2), params, own, 16);
    expect(log.orbiters.at(-1)).toBe(drone.level(2).shots + 1);
    const hits = log.hits.length;
    behavior.update!(context, drone.definition, drone.level(2), params, own, 16);
    expect(log.hits.length).toBe(hits);
    context.now = own.activeUntil;
    behavior.update!(context, drone.definition, drone.level(2), params, own, 16);
    expect(log.orbiters.at(-1)).toBe(0);
  });

  it('aura damages quietly around the hero with area bonus', () => {
    const aura = weapon('rad_aura');
    const { context, log } = combat({ area: 0.5 });
    const result = weaponBehaviors.aura!.fire(context, aura.definition, aura.level(1),
      aura.definition.behavior.params, state());
    weaponBehaviors.aura!.update!(context, aura.definition, aura.level(1),
      aura.definition.behavior.params, state(), 16);
    expect(result).toBe('silent');
    expect(log.hits).toEqual([aura.level(1).damage]);
    expect(log.auras).toEqual([aura.level(1).radius! * 1.5]);
  });

  it('zone throws burning patches with duration and area bonuses', () => {
    const bomb = weapon('firebomb');
    const { context, log } = combat({ duration: 1, area: 1 });
    weaponBehaviors.zone!.fire(context, bomb.definition, bomb.level(3), bomb.definition.behavior.params, state());
    expect(log.zones).toHaveLength(bomb.level(3).shots);
    expect(log.zones[0]!.durationMs).toBe(bomb.level(3).durationMs! * 2);
    expect(log.zones[0]!.radius).toBe(bomb.level(3).radius! * 2);
  });
});

describe('extra weapon behaviors', () => {
  const fire = (id: string, n: number, context: CombatContext) => {
    const { definition, level } = weapon(id);
    return weaponBehaviors[definition.behavior.type]!
      .fire(context, definition, level(n), definition.behavior.params, state());
  };

  it('chain strikes each enemy once, weaker with every jump', () => {
    const enemies = [{ x: 50, y: 0 }, { x: 100, y: 0 }, { x: 150, y: 0 }, { x: 500, y: 0 }];
    const { context, log } = combat({ damage: 2 }, enemies);
    expect(fire('tesla_coil', 1, context)).toBe('fired');
    const base = weapon('tesla_coil').level(1).damage + 2;
    expect(log.strikes.map((hit) => hit.target)).toEqual(enemies.slice(0, 3));
    expect(log.strikes[0]!.damage).toBe(base);
    expect(log.strikes[2]!.damage).toBeCloseTo(base * 0.85 ** 2);
    expect(log.bolts).toEqual([4]);
    expect(fire('tesla_coil', 1, combat({}, []).context)).toBe('skip');
  });

  it('chain stops after its jumps', () => {
    const enemies = Array.from({ length: 12 }, (_, index) => ({ x: 10 + index * 5, y: 0 }));
    const { context, log } = combat({}, enemies);
    fire('tesla_coil', 1, context);
    expect(log.strikes).toHaveLength(weapon('tesla_coil').level(1).jumps! + 1);
  });

  it('boomerang pierces everything and comes back', () => {
    const { context, log } = combat({ projectileCount: 1, duration: 0.5 });
    expect(fire('saw_blade', 1, context)).toBe('fired');
    expect(log.projectiles).toHaveLength(2);
    expect(log.projectiles[0]).toMatchObject({ pierce: Infinity, returnAfterMs: 720, returnSpeed: 260 });
    expect(fire('saw_blade', 1, combat({}, []).context)).toBe('skip');
  });

  it('mines lie still near the hero and scale with area and duration', () => {
    const { context, log } = combat({ area: 0.5, duration: 1 }, []);
    expect(fire('trap_mine', 3, context)).toBe('fired');
    const level = weapon('trap_mine').level(3);
    expect(log.projectiles).toHaveLength(level.shots);
    expect(log.projectiles[0]).toMatchObject({
      vx: 0, vy: 0, blastRadius: level.radius! * 1.5, lifetimeMs: level.durationMs! * 2,
    });
  });

  it('rockets home in and explode', () => {
    const { context, log } = combat({ area: 1 });
    expect(fire('rocket_tube', 1, context)).toBe('fired');
    expect(log.projectiles[0]!.turnRate).toBeGreaterThan(0);
    expect(log.projectiles[0]!.blastRadius).toBe(weapon('rocket_tube').level(1).radius! * 2);
    expect(fire('rocket_tube', 1, combat({}, []).context)).toBe('skip');
  });
});

describe('heavy weapon behaviors', () => {
  const params = (id: string) => weapon(id).definition.behavior.params;
  const behavior = (id: string) => weaponBehaviors[weapon(id).definition.behavior.type]!;
  const fire = (id: string, context: CombatContext, own = state()) =>
    behavior(id).fire(context, weapon(id).definition, weapon(id).level(1), params(id), own);

  it('barrage marks spots and lands shells one after another', () => {
    const { context, log } = combat({ area: 1, damage: 5, projectileCount: 1 });
    expect(fire('mortar', context)).toBe('fired');
    const level = weapon('mortar').level(1);
    expect(log.blasts).toHaveLength(level.shots + 1);
    expect(log.blasts[0]).toMatchObject({ x: 100, radius: level.radius! * 2, damage: level.damage + 5 });
    expect(log.blasts[1]!.delayMs).toBeGreaterThan(log.blasts[0]!.delayMs);
    expect(fire('mortar', combat({}, []).context)).toBe('skip');
  });

  it('beam sweeps while active, limits hits and rests', () => {
    const { context, log } = combat({ projectileCount: 1 });
    const own = state();
    const { definition, level } = weapon('beam_cutter');
    const update = (): void => behavior('beam_cutter')
      .update!(context, definition, level(1), params('beam_cutter'), own, 16);
    update();
    expect(log.beams).toHaveLength(0);
    fire('beam_cutter', context, own);
    update();
    expect(log.beams).toHaveLength(level(1).shots + 1);
    expect(own.angle).toBeGreaterThan(0);
    expect(log.hits).toEqual([level(1).damage]);
    context.now = own.activeUntil;
    update();
    expect(log.beams).toHaveLength(level(1).shots + 1);
  });

  it('turret stays where it was placed, shoots and expires', () => {
    const { context, log } = combat({ attackSpeed: 1 });
    const own = state();
    const { definition, level } = weapon('sentry_turret');
    const update = (): void => behavior('sentry_turret')
      .update!(context, definition, level(1), params('sentry_turret'), own, 16);
    fire('sentry_turret', context, own);
    (context.hero as Point).x = 500;
    update();
    update();
    expect(log.projectiles).toHaveLength(1);
    expect(log.projectiles[0]!.at).toEqual({ x: 0, y: 0 });
    expect(log.projectiles[0]!.vx).toBeGreaterThan(0);
    context.now = 121;
    update();
    expect(log.projectiles).toHaveLength(2);
    fire('sentry_turret', context, own);
    expect(own.posts).toHaveLength(level(1).shots);
    context.now = 1e6;
    update();
    expect(log.orbiters.at(-1)).toBe(0);
  });

  it('cryo shards chill and the gravity trap pulls', () => {
    const { context, log } = combat();
    fire('cryo_cannon', context);
    expect(log.projectiles[0]!.chillMs).toBeGreaterThan(0);
    fire('gravity_trap', context);
    expect(log.zones[0]!.pull).toBeGreaterThan(0);
    fire('scrap_pistol', context);
    expect(log.projectiles.at(-1)!.chillMs).toBeUndefined();
  });
});

describe('pickup effects', () => {
  function pickupContext(random: number, luck = 0) {
    const log = { caps: 0, heal: 0, attract: 0, blast: 0, chest: [] as number[][],
      buffs: [] as unknown[][], xp: 0, freeze: 0, shield: [] as unknown[][],
      opened: new Map<string, number>() };
    const context: PickupContext = {
      rng: () => random, luck: () => luck, hero: { x: 0, y: 0 },
      heal: (fraction) => { log.heal += fraction; },
      attractAll: () => { log.attract += 1; },
      blast: (_center, _radius, damage) => { log.blast += damage; },
      addCaps: (amount) => { log.caps += amount; },
      openChest: (id, slots, items, caps, perMissing) => {
        log.chest.push([items, caps, perMissing, slots]);
        log.opened.set(id, (log.opened.get(id) ?? 0) + 1);
      },
      chestsOpened: (id) => log.opened.get(id) ?? 0,
      addBuff: (...args) => { log.buffs.push(args); },
      addXpFraction: (fraction) => { log.xp += fraction; },
      freezeEnemies: (durationMs) => { log.freeze += durationMs; },
      shieldFromShots: (...args) => { log.shield.push(args); },
    };
    return { context, log };
  }
  const apply = (id: string, context: PickupContext) => {
    const pickup = getCatalog().pickups[id]!;
    pickupEffects[pickup.effect.type]!.apply(context, pickup.effect.params, id);
  };

  it('applies caps, heal, magnet and blast', () => {
    const { context, log } = pickupContext(0.99);
    apply('caps_stash', context);
    apply('medkit', context);
    apply('magnet', context);
    apply('pulse_bomb', context);
    const params = (id: string) => getCatalog().pickups[id]!.effect.params as Record<string, unknown>;
    expect(log.caps).toBe((params('caps_stash').amount as number[])[1]);
    expect(log.heal).toBe(params('medkit').fraction);
    expect(log.attract).toBe(1);
    expect(log.blast).toBe(params('pulse_bomb').damage);
  });

  it('applies timed bonuses, experience and freeze', () => {
    const { context, log } = pickupContext(0);
    apply('rage_shot', context);
    apply('data_disk', context);
    apply('cryo_bomb', context);
    const params = (id: string) => getCatalog().pickups[id]!.effect.params as Record<string, number>;
    expect(log.buffs).toEqual([['rage_shot', 'attackSpeed', params('rage_shot').amount, params('rage_shot').durationMs]]);
    expect(log.xp).toBe(params('data_disk').fraction);
    expect(log.freeze).toBe(params('cryo_bomb').durationMs);
    apply('bullet_shield', context);
    expect(log.shield).toEqual([['bullet_shield', params('bullet_shield').durationMs]]);
  });

  it('a bonus cannot change run-long stats', () => {
    const schema = pickupEffects.buff!.paramsSchema;
    expect(schema.safeParse({ stat: 'maxHp', amount: 1, durationMs: 1 }).success).toBe(false);
    expect(schema.safeParse({ stat: 'damage', amount: 1, durationMs: 1 }).success).toBe(true);
  });

  it('chest rolls more items with luck', () => {
    const unlucky = pickupContext(0.4, 0);
    const lucky = pickupContext(0.4, 1);
    apply('chest', unlucky.context);
    apply('chest', lucky.context);
    const [fewest, most] = (getCatalog().pickups.chest!.effect.params as { items: [number, number] }).items;
    expect(unlucky.log.chest[0]![0]).toBeLessThan(most);
    expect(unlucky.log.chest[0]![0]).toBeGreaterThanOrEqual(fewest);
    expect(lucky.log.chest[0]![0]).toBe(most);
    // Caps for each upgrade a maxed-out run can no longer get, within the content range.
    const [low, high] = (getCatalog().pickups.chest!.effect.params as { capsPerMissing: [number, number] }).capsPerMissing;
    expect(unlucky.log.chest[0]![2]).toBeGreaterThanOrEqual(low);
    expect(unlucky.log.chest[0]![2]).toBeLessThanOrEqual(high);
    expect(high).toBeGreaterThan(0);
  });

  it('a supply crate gives upgrades only a few times a run, then caps for every slot', () => {
    const params = getCatalog().pickups.supply_crate!.effect.params as {
      items: [number, number]; capsPerMissing: [number, number]; itemsPerRun: number;
    };
    expect(params.itemsPerRun).toBeGreaterThan(0);
    const { context, log } = pickupContext(0.4);
    for (let index = 0; index <= params.itemsPerRun; index += 1) apply('supply_crate', context);
    for (const [items, , , slots] of log.chest.slice(0, params.itemsPerRun)) expect(items).toBe(slots);
    const [items, , perMissing, slots] = log.chest[params.itemsPerRun]!;
    expect(items).toBe(0);
    expect(slots).toBeGreaterThan(0);
    expect(perMissing).toBeGreaterThan(0);
    // Boss chests have no limit.
    expect((getCatalog().pickups.chest!.effect.params as { itemsPerRun?: number }).itemsPerRun).toBeUndefined();
  });
});

describe('world decor', () => {
  const { locations, structures } = getCatalog();
  const decor = locations.shelter_outskirts!.decor;

  it('generates the same chunk for the same seed and different ones otherwise', () => {
    expect(generateChunk(42, 3, -2, decor, structures)).toEqual(generateChunk(42, 3, -2, decor, structures));
    expect(generateChunk(42, 3, -2, decor, structures)).not.toEqual(generateChunk(43, 3, -2, decor, structures));
  });

  it('keeps items inside their chunk and within the configured counts', () => {
    const mostCrates = Math.max(...Object.values(structures)
      .map((item) => item.items.filter((part) => part.kind === 'crate').length));
    for (let cx = -3; cx <= 3; cx += 1) {
      const items = generateChunk(7, cx, 1, decor, structures);
      for (const item of items) {
        expect(item.x).toBeGreaterThanOrEqual(cx * decor.chunkSize);
        expect(item.x).toBeLessThanOrEqual((cx + 1) * decor.chunkSize);
      }
      const crates = items.filter((item) => item.kind === 'crate').length;
      expect(crates).toBeLessThanOrEqual(Math.max(decor.crates.perChunk[1], mostCrates));
      expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
    }
  });

  it('shares a biome inside a region and uses every biome across the map', () => {
    const region = decor.biomeChunks;
    expect(biomeAt(5, 0, 0, decor)).toBe(biomeAt(5, region - 1, region - 1, decor));
    expect(biomeAt(5, -1, -1, decor)).toBe(biomeAt(5, -region, -region, decor));
    const seen = new Set<string>();
    for (let index = 0; index < 60; index += 1) seen.add(biomeAt(5, index * region, 0, decor).id);
    expect(seen.size).toBe(decor.biomes.length);
  });

  it('scatters landmarks over every location, never near the start', () => {
    for (const location of Object.values(locations)) {
      let landmarks = 0;
      for (let cx = -8; cx <= 8; cx += 1) {
        for (let cy = -8; cy <= 8; cy += 1) {
          for (const item of generateChunk(11, cx, cy, location.decor, structures)) {
            const hazard = location.decor.hazards.some((entry) => entry.sprite === item.sprite);
            if (item.kind === 'landmark') landmarks += 1;
            if (item.kind === 'landmark' || hazard) {
              expect(Math.hypot(item.x, item.y), item.sprite).toBeGreaterThan(80);
            }
          }
        }
      }
      expect(landmarks, location.id).toBeGreaterThan(5);
    }
  });
});
