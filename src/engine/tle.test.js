import { describe, expect, test } from 'vitest';
import {
  apsides,
  buildTle,
  epochFromLine1,
  meanMotionFromAltitude,
  periodMinutes,
  semiMajorAxis,
  tleChecksum,
  tleEpoch,
} from './tle.js';
import { satrecFor } from './propagate.js';
import { ISS_2008 } from './test/fixtures.js';

describe('tleChecksum', () => {
  test('matches the published check digits of a real element set', () => {
    expect(tleChecksum(ISS_2008.line1)).toBe(Number(ISS_2008.line1.at(-1)));
    expect(tleChecksum(ISS_2008.line2)).toBe(Number(ISS_2008.line2.at(-1)));
  });

  test('counts a minus sign as one and ignores letters, spaces and points', () => {
    expect(tleChecksum('-')).toBe(1);
    expect(tleChecksum('A .+ 9')).toBe(9);
    expect(tleChecksum('99')).toBe(8);
  });
});

describe('epochs', () => {
  test('reads the epoch of a real element set', () => {
    // Day 264.51782528 of 2008 is 20 September, 12:25:40.1 UTC.
    const epoch = epochFromLine1(ISS_2008.line1);
    expect(epoch.toISOString()).toBe('2008-09-20T12:25:40.104Z');
  });

  test('two-digit years from 57 belong to the 1900s', () => {
    const line1 = `1 00005U 58002B   58001.00000000  .00000000  00000-0  00000-0 0  9999`;
    expect(epochFromLine1(line1).getUTCFullYear()).toBe(1958);
  });

  test('writes and reads back the same instant', () => {
    const date = new Date('2026-07-04T18:30:15.250Z');
    const field = tleEpoch(date);
    expect(field).toHaveLength(14);
    const line1 = `1 99999U 26001A   ${field}  .00000000  00000-0  00000-0 0  9999`;
    expect(Math.abs(epochFromLine1(line1) - date)).toBeLessThan(5);
  });
});

describe('buildTle', () => {
  const elements = {
    noradId: 12345,
    intlDes: '26010C',
    epoch: new Date('2026-02-01T06:00:00Z'),
    inclination: 97.4,
    raan: 15.25,
    eccentricity: 0.0012,
    argPerigee: 270.5,
    meanAnomaly: 89.75,
    meanMotion: 15.2,
    ndot: -0.00001,
    bstar: -0.00012,
  };

  test('produces two 69-character lines with valid check digits', () => {
    const { line1, line2 } = buildTle(elements);
    for (const line of [line1, line2]) {
      expect(line).toHaveLength(69);
      expect(tleChecksum(line)).toBe(Number(line.at(-1)));
    }
  });

  test('is read back by SGP4 with the same elements', () => {
    const { line1, line2 } = buildTle(elements);
    const satrec = satrecFor(line1, line2);
    expect(satrec).not.toBeNull();
    expect(satrec.inclo * (180 / Math.PI)).toBeCloseTo(97.4, 3);
    expect(satrec.ecco).toBeCloseTo(0.0012, 6);
    // SGP4 keeps the mean motion after removing the Kozai correction, a little above the input.
    expect((satrec.no * 1440) / (2 * Math.PI)).toBeCloseTo(15.2, 1);
    expect(satrec.bstar).toBeCloseTo(-0.00012, 8);
  });

  test('handles a zero B* and missing optional fields', () => {
    const { line1 } = buildTle({ ...elements, bstar: 0, ndot: undefined, nddot: undefined });
    expect(line1.slice(53, 61)).toBe(' 00000-0');
  });
});

describe('orbit sizes', () => {
  test('a 400 km circular orbit has a period of about 92.6 minutes', () => {
    const n = meanMotionFromAltitude(400);
    expect(periodMinutes(n)).toBeCloseTo(92.56, 1);
    expect(semiMajorAxis(n)).toBeCloseTo(6778.137, 3);
  });

  test('a geostationary mean motion gives the geostationary radius', () => {
    expect(semiMajorAxis(1.00273791)).toBeCloseTo(42164.2, 0);
  });

  test('apsides follow the eccentricity', () => {
    const { apogeeKm, perigeeKm } = apsides(meanMotionFromAltitude(500), 0.01);
    const a = 6378.137 + 500;
    expect(apogeeKm).toBeCloseTo(a * 1.01 - 6378.137, 3);
    expect(perigeeKm).toBeCloseTo(a * 0.99 - 6378.137, 3);
  });
});
