import { describe, expect, test } from 'vitest';
import { estimateMagnitude, phaseFunction, visibilityClass } from './magnitude.js';

describe('phaseFunction', () => {
  test('is 1 when fully lit, 1/pi from the side and 0 from behind', () => {
    expect(phaseFunction(0)).toBeCloseTo(1, 12);
    expect(phaseFunction(90)).toBeCloseTo(1 / Math.PI, 12);
    expect(phaseFunction(180)).toBeCloseTo(0, 12);
  });

  test('clamps angles outside 0 to 180 degrees', () => {
    expect(phaseFunction(-20)).toBe(phaseFunction(0));
    expect(phaseFunction(200)).toBe(phaseFunction(180));
  });
});

describe('estimateMagnitude (A.6)', () => {
  test('gives back the standard magnitude at the standard conditions', () => {
    // 1000 km away and lit from the side. The old formula returned 5.49 here.
    expect(estimateMagnitude(5, 1000, 90)).toBeCloseTo(5, 12);
  });

  test('fades by 5 log10 of the range ratio', () => {
    expect(estimateMagnitude(-1.8, 2000, 90) - estimateMagnitude(-1.8, 1000, 90)).toBeCloseTo(1.505, 3);
  });

  test('a fully lit satellite is 1.24 magnitudes brighter than one lit from the side', () => {
    expect(estimateMagnitude(0, 1000, 0)).toBeCloseTo(-2.5 * Math.log10(Math.PI), 9);
  });

  test('is null when it cannot be computed', () => {
    expect(estimateMagnitude(null, 1000, 90)).toBeNull();
    expect(estimateMagnitude(undefined, 1000, 90)).toBeNull();
    expect(estimateMagnitude(5, 0, 90)).toBeNull();
    expect(estimateMagnitude(5, 1000, 180)).toBeNull();
  });
});

describe('visibilityClass', () => {
  test.each([
    [null, 'unknown'],
    [-3, 'brilliant'],
    [1, 'bright'],
    [4, 'visible'],
    [6, 'marginal'],
    [8, 'optical'],
  ])('magnitude %s is %s', (magnitude, key) => {
    expect(visibilityClass(magnitude).key).toBe(key);
  });
});
