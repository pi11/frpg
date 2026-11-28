/** Value above `limit` counts only by `factor`. */
export function softCap(value: number, limit: number, factor: number): number {
  return value <= limit ? value : limit + (value - limit) * factor;
}

/** Refills a damage budget at `perSecond`; it never holds more than one second's worth. */
export function refillBudget(budget: number, perSecond: number, deltaMs: number): number {
  return Math.min(perSecond, budget + perSecond * deltaMs / 1000);
}

/**
 * Factor of enemy speed at `seconds` of game time: movementScale, times earlyEnemyPace.factor
 * at the start rising linearly to 1 at earlyEnemyPace.fullAtSecond.
 */
export function enemyPace(
  run: { movementScale: number; earlyEnemyPace: { factor: number; fullAtSecond: number } },
  seconds: number,
): number {
  const { factor, fullAtSecond } = run.earlyEnemyPace;
  const progress = Math.min(1, Math.max(0, seconds / fullAtSecond));
  return run.movementScale * (factor + (1 - factor) * progress);
}
