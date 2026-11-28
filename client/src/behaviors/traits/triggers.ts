import { z } from 'zod';

/**
 * When a hero trait fires. RunScene sends these events; a trigger answers whether its trait
 * fires now and keeps its own counters in `memory` (fresh for every run).
 */
export type TraitEvent =
  | { type: 'start' }
  /** Game time in ms, every frame. */
  | { type: 'tick'; now: number }
  | { type: 'kill'; elite: boolean }
  | { type: 'levelUp' }
  /** After the hero lost HP: what is left of max HP, and the game time. */
  | { type: 'hurt'; hpFraction: number; now: number };

export type TraitMemory = Record<string, number>;

export interface TraitTrigger<P> {
  readonly paramsSchema: z.ZodType<P>;
  fires(event: TraitEvent, params: P, memory: TraitMemory, rng: () => number): boolean;
}

export const StartParamsSchema = z.object({}).strict();
/** Once, as the run begins. */
export class StartTrigger implements TraitTrigger<z.infer<typeof StartParamsSchema>> {
  readonly paramsSchema = StartParamsSchema;
  fires(event: TraitEvent): boolean {
    return event.type === 'start';
  }
}

export const TimerParamsSchema = z.object({ everyMs: z.number().positive() }).strict();
/** Every `everyMs` of game time; the first time after one full interval. */
export class TimerTrigger implements TraitTrigger<z.infer<typeof TimerParamsSchema>> {
  readonly paramsSchema = TimerParamsSchema;
  fires(event: TraitEvent, params: z.infer<typeof TimerParamsSchema>, memory: TraitMemory): boolean {
    if (event.type !== 'tick') return false;
    memory.next ??= event.now + params.everyMs;
    if (event.now < memory.next) return false;
    memory.next = event.now + params.everyMs;
    return true;
  }
}

export const KillsParamsSchema = z.object({ every: z.number().int().positive() }).strict();
/** On every `every`-th kill of the run. */
export class KillsTrigger implements TraitTrigger<z.infer<typeof KillsParamsSchema>> {
  readonly paramsSchema = KillsParamsSchema;
  fires(event: TraitEvent, params: z.infer<typeof KillsParamsSchema>, memory: TraitMemory): boolean {
    if (event.type !== 'kill') return false;
    memory.count = (memory.count ?? 0) + 1;
    if (memory.count < params.every) return false;
    memory.count = 0;
    return true;
  }
}

export const EliteKillParamsSchema = z.object({}).strict();
/** When a mini-boss or the boss dies. */
export class EliteKillTrigger implements TraitTrigger<z.infer<typeof EliteKillParamsSchema>> {
  readonly paramsSchema = EliteKillParamsSchema;
  fires(event: TraitEvent): boolean {
    return event.type === 'kill' && event.elite;
  }
}

export const LevelUpParamsSchema = z.object({ every: z.number().int().positive().default(1) }).strict();
/** On every `every`-th level up in the run. */
export class LevelUpTrigger implements TraitTrigger<z.infer<typeof LevelUpParamsSchema>> {
  readonly paramsSchema = LevelUpParamsSchema;
  fires(event: TraitEvent, params: z.infer<typeof LevelUpParamsSchema>, memory: TraitMemory): boolean {
    if (event.type !== 'levelUp') return false;
    memory.count = (memory.count ?? 0) + 1;
    if (memory.count < params.every) return false;
    memory.count = 0;
    return true;
  }
}

export const LowHpParamsSchema = z.object({
  below: z.number().gt(0).lt(1),
  cooldownMs: z.number().positive(),
}).strict();
/** When a hit leaves the hero at `below` of max HP or less; then rests for `cooldownMs`. */
export class LowHpTrigger implements TraitTrigger<z.infer<typeof LowHpParamsSchema>> {
  readonly paramsSchema = LowHpParamsSchema;
  fires(event: TraitEvent, params: z.infer<typeof LowHpParamsSchema>, memory: TraitMemory): boolean {
    if (event.type !== 'hurt' || event.hpFraction > params.below) return false;
    if (event.now < (memory.ready ?? 0)) return false;
    memory.ready = event.now + params.cooldownMs;
    return true;
  }
}

export const HurtParamsSchema = z.object({
  chance: z.number().gt(0).max(1),
  cooldownMs: z.number().nonnegative().default(0),
}).strict();
/** With `chance` when the hero is hit, at most once per `cooldownMs`. */
export class HurtTrigger implements TraitTrigger<z.infer<typeof HurtParamsSchema>> {
  readonly paramsSchema = HurtParamsSchema;
  fires(event: TraitEvent, params: z.infer<typeof HurtParamsSchema>, memory: TraitMemory, rng: () => number): boolean {
    if (event.type !== 'hurt' || event.now < (memory.ready ?? 0)) return false;
    if (rng() >= params.chance) return false;
    memory.ready = event.now + params.cooldownMs;
    return true;
  }
}
