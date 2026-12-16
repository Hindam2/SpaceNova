/**
 * Shared inputs for the engine tests: element sets built the way the fixtures build them,
 * at a fixed epoch, so every run propagates the same orbits.
 */
import { buildTle, meanMotionFromAltitude } from '../tle.js';
import { satrecFor } from '../propagate.js';

export const EPOCH = new Date('2026-03-20T00:00:00Z');

/** A real historical ISS element set (CelesTrak documentation example, 2008). */
export const ISS_2008 = {
  line1: '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927',
  line2: '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537',
};

export const CAIRO = { latitude: 30.0444, longitude: 31.2357, altitudeM: 23 };

/** An element set and its SGP4 record for a near-circular orbit at the given height. */
export function orbit({
  altitudeKm = 420,
  inclination = 51.64,
  raan = 120,
  meanAnomaly = 0,
  epoch = EPOCH,
  noradId = 99001,
} = {}) {
  const lines = buildTle({
    noradId,
    intlDes: '26001A',
    epoch,
    inclination,
    raan,
    eccentricity: 0.0004,
    argPerigee: 90,
    meanAnomaly,
    meanMotion: meanMotionFromAltitude(altitudeKm),
    bstar: 0.0001,
  });
  return { ...lines, satrec: satrecFor(lines.line1, lines.line2) };
}

/** A catalog record of the kind findPasses reads. */
export function objectFor({ line1, line2 }, extra = {}) {
  return {
    id: 'test-object',
    name: 'TEST OBJECT',
    noradId: 99001,
    standardMagnitude: -1.8,
    elementSet: { epoch: EPOCH.toISOString(), line1, line2 },
    ...extra,
  };
}
