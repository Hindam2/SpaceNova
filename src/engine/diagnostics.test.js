import { describe, expect, test } from 'vitest';
import { decayEstimates, elementSetResiduals, haversine } from './diagnostics.js';
import { buildTle, meanMotionFromAltitude } from './tle.js';

const now = new Date('2026-03-20T00:00:00Z');
const DAY = 86400000;

/** An element set of the same orbit, taken some days before now and moved on to its own epoch. */
function setFrom(daysAgo, { meanMotion = meanMotionFromAltitude(420), id = `set-${daysAgo}` } = {}) {
  const epoch = new Date(now.getTime() - daysAgo * DAY);
  const lines = buildTle({
    noradId: 99300, intlDes: '26003A', epoch, inclination: 51.6, raan: 100, eccentricity: 0.0004,
    argPerigee: 90, meanAnomaly: (daysAgo * 37) % 360, meanMotion, bstar: 0.0002,
  });
  return { id, epoch: epoch.toISOString(), ...lines };
}

describe('haversine', () => {
  test('gives the distance between Cairo and Alexandria, about 180 km', () => {
    expect(haversine(30.0444, 31.2357, 31.2001, 29.9187)).toBeCloseTo(180, -1);
    expect(haversine(10, 20, 10, 20)).toBe(0);
  });
});

describe('elementSetResiduals', () => {
  test('compares each older set with the newest one, now', () => {
    const history = [setFrom(0), setFrom(2), setFrom(6)];
    const residuals = elementSetResiduals(history, now);
    expect(residuals.map((r) => r.elementSetId)).toEqual(['set-2', 'set-6']);
    for (const r of residuals) {
      expect(r.positionErrorKm).toBeGreaterThan(0);
      expect(r.groundErrorKm).toBeGreaterThan(0);
      expect(r.epochAgeHours).toBeCloseTo(Number(r.elementSetId.split('-')[1]) * 24, 6);
      expect(r.predictedBandKm).toBe(r.freshness.estimatedErrorKm);
    }
  });

  test('the same orbit at the same phase gives no difference', () => {
    const [same] = elementSetResiduals([setFrom(0), { ...setFrom(0), id: 'copy' }], now);
    expect(same.positionErrorKm).toBeCloseTo(0, 9);
    expect(same.altitudeErrorKm).toBeCloseTo(0, 9);
  });

  test('an unreadable set gets no figure, and an empty history gives none', () => {
    const [broken] = elementSetResiduals([setFrom(0), { id: 'bad', epoch: now.toISOString(), line1: 'x', line2: 'y' }], now);
    expect(broken).toMatchObject({ elementSetId: 'bad', positionErrorKm: null });
    expect(elementSetResiduals([], now)).toEqual([]);
  });
});

describe('decayEstimates', () => {
  const object = (id, orbitClass, altitudeKm) => ({
    id, name: id.toUpperCase(), noradId: 1, orbitClass, categoryLabel: 'Test', type: 'payload',
    elementSet: { epoch: now.toISOString(), meanMotion: meanMotionFromAltitude(altitudeKm), eccentricity: 0.0005, bstar: 2e-4 },
  });

  test('estimates the low-orbit objects only, with the day’s activity', () => {
    const rows = decayEstimates([object('low', 'LEO', 250), object('geo', 'GEO', 35786), { id: 'none', orbitClass: 'LEO' }], { f107: 150, kp: 3 }, now);
    expect(rows.map((r) => r.objectId)).toEqual(['low']);
    expect(rows[0]).toMatchObject({ name: 'LOW', bstar: 2e-4, freshness: { key: 'fresh' } });
    expect(['decaying', 'imminent']).toContain(rows[0].status);
    const quiet = decayEstimates([object('low', 'LEO', 250)], { f107: 70, kp: 0 }, now)[0];
    expect(quiet.lifetimeDays).toBeGreaterThan(rows[0].lifetimeDays);
  });

  test('missing indices fall back to average activity', () => {
    const [missing] = decayEstimates([object('low', 'LEO', 250)], { f107: null, kp: null }, now);
    const [average] = decayEstimates([object('low', 'LEO', 250)], { f107: 110, kp: 2 }, now);
    expect(missing.lifetimeDays).toBeCloseTo(average.lifetimeDays, 9);
    expect(decayEstimates([object('low', 'LEO', 250)], undefined, now)[0].lifetimeDays).toBeCloseTo(average.lifetimeDays, 9);
  });
});
