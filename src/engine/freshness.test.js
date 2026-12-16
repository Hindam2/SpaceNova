import { describe, expect, test } from 'vitest';
import { DEFAULTS } from './defaults.js';
import { freshnessOf, stalenessPenalty } from './freshness.js';

const now = new Date('2026-03-20T00:00:00Z');
const hoursAgo = (hours) => new Date(now.getTime() - hours * 3600000);

describe('freshnessOf (A.7)', () => {
  test.each([
    [0, 'fresh', true],
    [23.9, 'fresh', true],
    [24, 'usable', true],
    [167.9, 'usable', true],
    [168, 'stale', true],
    [239.9, 'stale', true],
    [240, 'expired', false],
  ])('an epoch %d hours old is %s', (hours, key, usable) => {
    const result = freshnessOf(hoursAgo(hours), now);
    expect(result.key).toBe(key);
    expect(result.usable).toBe(usable);
    expect(result.ageHours).toBeCloseTo(hours, 9);
  });

  test('the error band grows with age from the base value', () => {
    expect(freshnessOf(now, now).estimatedErrorKm).toBe(DEFAULTS.positionErrorKmBase);
    expect(freshnessOf(hoursAgo(48), now).estimatedErrorKm).toBeCloseTo(1 + 2 * 1.5, 9);
  });

  test('an epoch in the future counts as fresh with the base error', () => {
    const result = freshnessOf(new Date(now.getTime() + 3600000), now);
    expect(result.key).toBe('fresh');
    expect(result.estimatedErrorKm).toBe(DEFAULTS.positionErrorKmBase);
  });

  test('follows the bands an Admin sets', () => {
    const config = { ...DEFAULTS, propagationHorizonDays: 2, freshness: { freshHours: 6, usableHours: 12 } };
    expect(freshnessOf(hoursAgo(7), now, config).key).toBe('usable');
    expect(freshnessOf(hoursAgo(13), now, config).key).toBe('stale');
    expect(freshnessOf(hoursAgo(48), now, config).key).toBe('expired');
  });
});

describe('stalenessPenalty', () => {
  test.each([
    ['fresh', 0],
    ['usable', 0.25],
    ['stale', 0.7],
    ['expired', 1],
  ])('%s costs %d', (key, penalty) => {
    expect(stalenessPenalty({ key })).toBe(penalty);
  });
});
