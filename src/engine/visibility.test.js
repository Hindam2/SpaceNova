import { describe, expect, test } from 'vitest';
import { DEFAULTS } from './defaults.js';
import { evaluateVisibility, maskElevationAt, OPEN_HORIZON } from './visibility.js';

const good = {
  maxElevation: 45,
  azimuthAtMax: 180,
  eclipseState: 'sunlit',
  sunElevation: -15,
  horizonMask: OPEN_HORIZON,
};

describe('maskElevationAt', () => {
  const mask = OPEN_HORIZON.map((_, i) => (i === 9 ? 30 : 0)); // 30 degrees at azimuth 90

  test('reads a slot and interpolates between slots', () => {
    expect(maskElevationAt(mask, 90)).toBe(30);
    expect(maskElevationAt(mask, 85)).toBeCloseTo(15, 9);
    expect(maskElevationAt(mask, 95)).toBeCloseTo(15, 9);
    expect(maskElevationAt(mask, 180)).toBe(0);
  });

  test('wraps around north and accepts negative bearings', () => {
    const north = OPEN_HORIZON.map((_, i) => (i === 0 ? 20 : 0));
    expect(maskElevationAt(north, 355)).toBeCloseTo(10, 9);
    expect(maskElevationAt(north, -5)).toBeCloseTo(10, 9);
  });

  test('an empty mask obstructs nothing', () => {
    expect(maskElevationAt(undefined, 90)).toBe(0);
    expect(maskElevationAt([], 90)).toBe(0);
  });
});

describe('evaluateVisibility (A.5)', () => {
  test('a high, sunlit pass in a dark sky is visible', () => {
    const result = evaluateVisibility(good);
    expect(result.visible).toBe(true);
    expect(result.failedClauses).toEqual([]);
    expect(result.reason).toBeNull();
    expect(result.clauses.map((c) => c.key)).toEqual(['elevation', 'illumination', 'darkness', 'horizon']);
  });

  test.each([
    [{ maxElevation: 8 }, 'elevation'],
    [{ eclipseState: 'umbra' }, 'illumination'],
    [{ eclipseState: 'penumbra' }, 'illumination'],
    [{ sunElevation: -6 }, 'darkness'],
  ])('fails the right clause for %o', (change, key) => {
    const result = evaluateVisibility({ ...good, ...change });
    expect(result.visible).toBe(false);
    expect(result.failedClauses).toEqual([key]);
  });

  test('a building in the way fails the horizon clause, and the mask can be switched off', () => {
    const wall = OPEN_HORIZON.map(() => 50);
    const blocked = evaluateVisibility({ ...good, horizonMask: wall });
    expect(blocked.failedClauses).toEqual(['horizon']);
    expect(blocked.abovehorizon).toBe(false);
    expect(blocked.obstructionDeg).toBe(50);
    expect(evaluateVisibility({ ...good, horizonMask: wall }, { ...DEFAULTS, applyHorizonMask: false }).visible).toBe(true);
  });

  test('for radio work an eclipsed pass counts when illumination is not required', () => {
    const config = { ...DEFAULTS, requireIllumination: false };
    expect(evaluateVisibility({ ...good, eclipseState: 'umbra' }, config).visible).toBe(true);
  });

  test('names only the first failure in the reason', () => {
    const result = evaluateVisibility({ ...good, maxElevation: 5, sunElevation: 10 });
    expect(result.failedClauses).toEqual(['elevation', 'darkness']);
    expect(result.reason).toBe('Reaches the minimum elevation');
  });
});
