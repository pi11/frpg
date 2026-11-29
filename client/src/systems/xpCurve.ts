import type { BalanceDefinition } from '../content/schemas';

/**
 * XP needed to go from `level` to the next one: a gentle polynomial, so early levels are a bit
 * slower than an exponent and late ones never stall, while the cubic term keeps them from flying by.
 */
export function xpToNext(rules: BalanceDefinition['xp'], level: number): number {
  const step = Math.max(0, level - 1);
  return Math.ceil(rules.base + rules.perLevel * step + rules.curve * step * step
    + rules.cube * step ** 3 - 1e-9);
}
