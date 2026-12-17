import { describe, expect, test } from 'vitest';
import { activityFactor, DECAY_DISCLAIMER, estimateDecay } from './decay.js';
import { satrecFor } from './propagate.js';
import { meanMotionFromAltitude } from './tle.js';

const now = new Date('2026-01-01T00:00:00Z');
const orbitAt = (altitudeKm, extra = {}) =>
  estimateDecay({ meanMotion: meanMotionFromAltitude(altitudeKm), eccentricity: 0.0005, bstar: 1e-4, now, ...extra });

// The ISS element set recorded from Celestrak on 15 December 2026.
const ISS = {
  line1: '1 25544U 98067A   26349.38640789  .00005131  00000+0  98215-4 0  9997',
  line2: '2 25544  51.6314 123.2927 0007080 131.1337 229.0264 15.49881569599848',
};

describe('activityFactor', () => {
  test('rises with solar flux and with geomagnetic storms', () => {
    expect(activityFactor(70, 0)).toBeCloseTo(0.65, 12);
    expect(activityFactor(190, 0)).toBeCloseTo(1.65, 12);
    expect(activityFactor(110, 9)).toBeCloseTo(0.65 + 40 / 120 + 0.35, 12);
  });

  test('is clamped for extreme indices', () => {
    expect(activityFactor(10, -5)).toBeCloseTo(0.65, 12);
    expect(activityFactor(600, 20)).toBeCloseTo(0.65 + 1.6 + 0.35, 12);
    expect(activityFactor()).toBeCloseTo(activityFactor(110, 2), 12);
  });
});

describe('estimateDecay (A.10)', () => {
  test('the ISS loses of the order of 100 m a day, as it really does', () => {
    const satrec = satrecFor(ISS.line1, ISS.line2);
    const estimate = estimateDecay({
      meanMotion: (satrec.no * 1440) / (2 * Math.PI),
      eccentricity: satrec.ecco,
      bstar: satrec.bstar,
      f107: 130,
      kp: 2,
      now,
    });
    expect(estimate.altitudeLossKmPerDay * 1000).toBeGreaterThan(50);
    expect(estimate.altitudeLossKmPerDay * 1000).toBeLessThan(200);
  });

  test('a high orbit or a non-positive drag term is stable, with no window', () => {
    for (const estimate of [orbitAt(800), orbitAt(400, { bstar: 0 }), orbitAt(400, { bstar: -1e-4 })]) {
      expect(estimate).toMatchObject({ status: 'stable', lifetimeDays: null, windowStart: null, altitudeLossKmPerDay: 0 });
    }
  });

  test('a lower orbit decays faster, and a more active Sun faster still', () => {
    expect(orbitAt(250).lifetimeDays).toBeLessThan(orbitAt(300).lifetimeDays);
    expect(orbitAt(300, { f107: 250 }).lifetimeDays).toBeLessThan(orbitAt(300, { f107: 70 }).lifetimeDays);
    expect(orbitAt(300, { bstar: 3e-4 }).altitudeLossKmPerDay).toBeCloseTo(3 * orbitAt(300).altitudeLossKmPerDay, 9);
  });

  test('an object near the end is imminent, with a window of at least a day', () => {
    const estimate = orbitAt(160);
    expect(estimate.status).toBe('imminent');
    expect(estimate.confidence).toBe('low');
    expect(estimate.windowDays[1] - estimate.windowDays[0]).toBeGreaterThanOrEqual(2);
    expect(estimate.windowDays[0]).toBeGreaterThanOrEqual(0);
  });

  test('the window is the lifetime plus or minus 35 per cent, as dates', () => {
    const estimate = orbitAt(280);
    const [from, to] = estimate.windowDays;
    expect(from).toBeCloseTo(estimate.lifetimeDays * 0.65, 6);
    expect(to).toBeCloseTo(estimate.lifetimeDays * 1.35, 6);
    expect(new Date(estimate.windowStart) - now).toBeCloseTo(from * 86400000, -1);
    expect(new Date(estimate.windowEnd) - now).toBeCloseTo(to * 86400000, -1);
    expect(estimate.confidence).toBe('very low');
  });

  test('the lifetime is clipped between 0.2 and 4000 days', () => {
    expect(orbitAt(121, { bstar: 0.05, f107: 300, kp: 9 }).lifetimeDays).toBe(0.2);
    expect(orbitAt(650, { bstar: 1e-6, f107: 70, kp: 0 }).lifetimeDays).toBe(4000);
  });

  test('gives the apsides it worked from, and a disclaimer for every screen', () => {
    const estimate = orbitAt(400);
    expect(estimate.perigeeKm).toBeLessThan(400);
    expect(estimate.apogeeKm).toBeGreaterThan(400);
    expect(DECAY_DISCLAIMER).toMatch(/Not suitable for operational re-entry planning/);
  });
});
