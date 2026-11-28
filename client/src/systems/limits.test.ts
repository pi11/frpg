import { describe, expect, it } from 'vitest';
import { getCatalog } from '../content/catalog';
import { enemyPace, refillBudget, softCap } from './limits';

describe('limits', () => {
  it('weakens only the part above the soft cap', () => {
    expect(softCap(120, 150, 0.4)).toBe(120);
    expect(softCap(200, 150, 0.4)).toBe(170);
  });

  it('refills at a steady rate and never stores more than a second', () => {
    expect(refillBudget(0, 200, 500)).toBe(100);
    expect(refillBudget(150, 200, 5000)).toBe(200);
    expect(refillBudget(Infinity, 200, 16)).toBe(200);
  });

  it('slows enemies most at the start and reaches movementScale later', () => {
    const run = { movementScale: 0.75, earlyEnemyPace: { factor: 0.8, fullAtSecond: 120 } };
    expect(enemyPace(run, 0)).toBeCloseTo(0.6);
    expect(enemyPace(run, 60)).toBeCloseTo(0.675);
    expect(enemyPace(run, 120)).toBeCloseTo(0.75);
    expect(enemyPace(run, 500)).toBeCloseTo(0.75);
    // Content: every moving thing is 25 % slower than before, enemies even more at first.
    const balance = getCatalog().balance.run;
    expect(balance.movementScale).toBe(0.675);
    expect(enemyPace(balance, 0)).toBeLessThan(balance.movementScale);
  });
});
