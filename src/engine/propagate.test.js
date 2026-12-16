import { describe, expect, test } from 'vitest';
import {
  dopplerShiftHz,
  elevationAt,
  footprintAngle,
  footprintRadius,
  groundTrack,
  lookAngles,
  lookAnglesFromState,
  observerGd,
  phaseAngleFor,
  satrecFor,
  stateAt,
} from './propagate.js';
import { EARTH_RADIUS_KM } from './sun.js';
import { CAIRO, EPOCH, ISS_2008, orbit } from './test/fixtures.js';

describe('satrecFor', () => {
  test('parses a real element set and returns the same record for the same lines', () => {
    const first = satrecFor(ISS_2008.line1, ISS_2008.line2);
    expect(first).not.toBeNull();
    expect(first.satnum).toBe('25544');
    expect(satrecFor(ISS_2008.line1, ISS_2008.line2)).toBe(first);
  });

  test('returns null for lines that are not an element set', () => {
    expect(satrecFor('1 garbage', '2 garbage')).toBeNull();
    expect(satrecFor(ISS_2008.line2, ISS_2008.line1)).toBeNull();
    expect(satrecFor(undefined, undefined)).toBeNull();
    const letters = ISS_2008.line2.replace('51.6416', 'abcdefg');
    expect(satrecFor(ISS_2008.line1, letters)).toBeNull();
  });
});

describe('stateAt', () => {
  const { satrec } = orbit({ altitudeKm: 420 });

  test('puts a 420 km orbit at about 420 km and 7.66 km/s', () => {
    const state = stateAt(satrec, EPOCH);
    expect(state.altitudeKm).toBeGreaterThan(395);
    expect(state.altitudeKm).toBeLessThan(445);
    expect(state.speedKms).toBeCloseTo(7.66, 1);
    // Geodetic latitude runs a little past the inclination.
    expect(Math.abs(state.latitude)).toBeLessThanOrEqual(52);
    expect(state.footprintRadiusKm).toBeGreaterThan(2000);
    expect(['sunlit', 'penumbra', 'umbra']).toContain(state.eclipse.state);
  });

  test('returns null without a record or when SGP4 fails', () => {
    expect(stateAt(null, EPOCH)).toBeNull();
    // A decayed orbit: SGP4 reports an error long after the epoch.
    const decayed = orbit({ altitudeKm: 90 }).satrec;
    expect(stateAt(decayed, new Date(EPOCH.getTime() + 400 * 86400000))).toBeNull();
    expect(elevationAt(decayed, new Date(EPOCH.getTime() + 400 * 86400000), observerGd(CAIRO))).toBeNull();
  });

  test('reproduces the published SGP4 position of the 2008 ISS element set at its epoch', () => {
    // Vallado's reference implementation gives this position at the epoch, in km.
    const satrec = satrecFor(ISS_2008.line1, ISS_2008.line2);
    const state = stateAt(satrec, new Date('2008-09-20T12:25:40.104Z'));
    expect(Math.hypot(state.eci.x, state.eci.y, state.eci.z)).toBeCloseTo(6720.6, 0);
  });
});

describe('look angles', () => {
  // A satellite 500 km straight above an observer on the equator at the prime meridian.
  const overhead = (velocityX) => ({
    ecf: { x: EARTH_RADIUS_KM + 500, y: 0, z: 0 },
    velocity: { x: velocityX, y: 0, z: 7.6 },
    gmst: 0,
  });
  const equator = { latitude: 0, longitude: 0, altitudeM: 0 };

  test('a satellite straight overhead is at 90 degrees and 500 km', () => {
    const look = lookAnglesFromState(overhead(0), EPOCH, equator);
    expect(look.elevation).toBeCloseTo(90, 6);
    expect(look.rangeKm).toBeCloseTo(500, 6);
  });

  test('the range rate is negative while the satellite comes closer and positive while it leaves', () => {
    expect(lookAnglesFromState(overhead(-2), EPOCH, equator).rangeRateKms).toBeCloseTo(-2, 9);
    expect(lookAnglesFromState(overhead(3), EPOCH, equator).rangeRateKms).toBeCloseTo(3, 9);
  });

  test('lookAngles and elevationAt agree for a real orbit', () => {
    const { satrec } = orbit();
    const when = new Date(EPOCH.getTime() + 3600000);
    const look = lookAngles(satrec, when, CAIRO);
    expect(look.elevation).toBeCloseTo(elevationAt(satrec, when, observerGd(CAIRO)), 9);
    expect(look.azimuth).toBeGreaterThanOrEqual(0);
    expect(look.azimuth).toBeLessThan(360);
    expect(lookAngles(null, when, CAIRO)).toBeNull();
  });
});

describe('dopplerShiftHz', () => {
  test('raises the frequency of an approaching satellite and lowers it for a receding one', () => {
    // 437 MHz at 7 km/s is about 10.2 kHz.
    expect(dopplerShiftHz(437e6, -7)).toBeCloseTo(10204, 0);
    expect(dopplerShiftHz(437e6, 7)).toBeCloseTo(-10204, 0);
    expect(dopplerShiftHz(437e6, 0)).toBe(-0);
  });
});

describe('footprint', () => {
  test('a 400 km orbit is above the horizon within about 2200 km', () => {
    // Central angle acos(R / (R + h)) = 19.8 degrees.
    expect(footprintRadius(400)).toBeCloseTo(2202.1, 1);
    expect(footprintAngle(400)).toBeCloseTo(19.8, 1);
  });

  test('a minimum elevation shrinks the circle, and a negative altitude counts as 1 km', () => {
    expect(footprintRadius(400, 10)).toBeLessThan(footprintRadius(400, 0));
    expect(footprintRadius(-50)).toBeCloseTo(footprintRadius(1), 9);
  });
});

describe('groundTrack', () => {
  test('splits the track where it crosses the antimeridian', () => {
    const { satrec } = orbit();
    const segments = groundTrack(satrec, EPOCH, { beforeMinutes: 0, afterMinutes: 200, stepSeconds: 60 });
    expect(segments.length).toBeGreaterThan(1);
    for (const segment of segments) {
      for (let i = 1; i < segment.length; i += 1) {
        expect(Math.abs(segment[i].longitude - segment[i - 1].longitude)).toBeLessThan(180);
      }
    }
  });

  test('skips the moments SGP4 cannot compute', () => {
    const decayed = orbit({ altitudeKm: 90 }).satrec;
    expect(groundTrack(decayed, new Date(EPOCH.getTime() + 400 * 86400000))).toEqual([]);
  });
});

describe('phaseAngleFor', () => {
  test('is between 0 and 180 degrees', () => {
    const { satrec } = orbit();
    const state = stateAt(satrec, EPOCH);
    const phase = phaseAngleFor(state, EPOCH, CAIRO);
    expect(phase).toBeGreaterThanOrEqual(0);
    expect(phase).toBeLessThanOrEqual(180);
  });
});
