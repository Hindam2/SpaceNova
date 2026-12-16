import { describe, expect, test } from 'vitest';
import { angularSeparation, FEATURES, passFeatures } from './pass-features.js';

const pass = {
  tca: '2026-03-25T17:35:00Z',
  maxElevation: 60,
  azimuthTca: 200,
  durationSeconds: 420,
  magnitude: -2.1,
  sunElevation: -14,
  cloudCover: 0.3,
  freshness: { ageHours: 30 },
};
const location = { latitude: 30.0444, longitude: 31.2357, bortleClass: 8 };

describe('angularSeparation', () => {
  test('measures angles on the sky', () => {
    expect(angularSeparation(0, 0, 90, 0)).toBeCloseTo(90, 9);
    expect(angularSeparation(10, 90, 250, 90)).toBeCloseTo(0, 6);
    expect(angularSeparation(0, 0, 180, 0)).toBeCloseTo(180, 9);
    expect(angularSeparation(0, 45, 0, -45)).toBeCloseTo(90, 9);
  });
});

describe('passFeatures', () => {
  test('gives every column, in minutes and degrees', () => {
    const row = passFeatures(pass, location);
    expect(Object.keys(row)).toEqual(FEATURES);
    expect(row).toMatchObject({
      maxElevation: 60,
      durationMinutes: 7,
      magnitude: -2.1,
      sunElevation: -14,
      cloudCover: 0.3,
      bortleClass: 8,
      elementSetAgeHours: 30,
    });
    expect(row.moonSeparation).toBeGreaterThanOrEqual(0);
    expect(row.moonSeparation).toBeLessThanOrEqual(180);
    expect(row.moonIllumination).toBeGreaterThanOrEqual(0);
    expect(row.moonIllumination).toBeLessThanOrEqual(1);
  });

  test('marks missing values as null for the model to handle', () => {
    const row = passFeatures({ ...pass, magnitude: null, cloudCover: undefined, freshness: undefined }, { ...location, bortleClass: undefined });
    expect(row.magnitude).toBeNull();
    expect(row.cloudCover).toBeNull();
    expect(row.bortleClass).toBeNull();
    expect(row.elementSetAgeHours).toBeNull();
  });

  test('a Moon below the horizon counts as dark', () => {
    // New moon on 2024-01-11, and the Moon is down at local midnight in Cairo.
    const row = passFeatures({ ...pass, tca: '2024-01-11T22:00:00Z' }, location);
    expect(row.moonIllumination).toBe(0);
  });
});
