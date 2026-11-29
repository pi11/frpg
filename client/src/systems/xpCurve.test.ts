import { describe, expect, it } from 'vitest';
import { getCatalog } from '../content/catalog';
import { xpToNext } from './xpCurve';

describe('xpToNext', () => {
  const rules = { base: 6, perLevel: 1, curve: 0.3, cube: 0.025 };

  it('follows base + perLevel·s + curve·s² + cube·s³, rounded up', () => {
    expect(xpToNext(rules, 1)).toBe(6);
    expect(xpToNext(rules, 2)).toBe(8);
    expect(xpToNext(rules, 11)).toBe(71);
    expect(xpToNext({ ...rules, cube: 0 }, 11)).toBe(46);
  });

  it('never shrinks and grows slower than the old exponent late in a run', () => {
    const { xp } = getCatalog().balance;
    for (let level = 1; level < 40; level += 1) expect(xpToNext(xp, level + 1)).toBeGreaterThanOrEqual(xpToNext(xp, level));
    expect(xpToNext(xp, 1)).toBeGreaterThanOrEqual(5);
    expect(xpToNext(xp, 20)).toBeLessThan(Math.ceil(5 * 1.33 ** 19));
  });
});
