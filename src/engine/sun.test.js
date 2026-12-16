import { describe, expect, test } from 'vitest';
import {
  daysSinceJ2000,
  eclipseState,
  EARTH_RADIUS_KM,
  julianDate,
  moonLookAngles,
  moonPhase,
  moonPosition,
  phaseAngle,
  RAD,
  skyCondition,
  sunLookAngles,
  sunPosition,
  sunUnitVector,
} from './sun.js';
import { gmstFor } from './propagate.js';

const degrees = (radians) => (((radians * RAD) % 360) + 360) % 360;

describe('time', () => {
  test('the J2000.0 epoch is Julian date 2451545.0', () => {
    const j2000 = new Date('2000-01-01T12:00:00Z');
    expect(julianDate(j2000)).toBe(2451545);
    expect(daysSinceJ2000(j2000)).toBe(0);
  });

  test('Greenwich sidereal time at J2000.0 is 280.46 degrees', () => {
    expect(degrees(gmstFor(new Date('2000-01-01T12:00:00Z')))).toBeCloseTo(280.4606, 3);
  });
});

describe('sunPosition', () => {
  test('agrees with the published example of Meeus (example 25.a) within 0.02 degrees', () => {
    // 1992 October 13.0 TD: right ascension 198.38083 degrees, declination -7.78507 degrees.
    // TD ran about 59 s ahead of UTC then.
    const sun = sunPosition(new Date('1992-10-12T23:59:01Z'));
    expect(degrees(sun.ra)).toBeCloseTo(198.38, 1);
    expect(Math.abs(degrees(sun.ra) - 198.38083)).toBeLessThan(0.02);
    expect(Math.abs(sun.dec * RAD - -7.78507)).toBeLessThan(0.02);
    expect(sun.distanceKm / 149597870.7).toBeCloseTo(0.9976, 3);
  });

  test('sits on the equator at the March equinox and near +23.4 degrees in June', () => {
    expect(Math.abs(sunPosition(new Date('2026-03-20T14:46:00Z')).dec * RAD)).toBeLessThan(0.02);
    expect(sunPosition(new Date('2026-06-21T08:24:00Z')).dec * RAD).toBeCloseTo(23.44, 1);
  });

  test('gives a unit vector', () => {
    const { x, y, z } = sunUnitVector(new Date('2026-05-01T00:00:00Z'));
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 12);
  });
});

describe('sunLookAngles', () => {
  const cairo = { latitude: 30.0444, longitude: 31.2357 };

  test('the Sun is high over Cairo at local noon and below the horizon at midnight', () => {
    const noon = new Date('2026-06-21T09:55:00Z');
    const midnight = new Date('2026-06-21T21:55:00Z');
    const high = sunLookAngles(noon, cairo, gmstFor(noon));
    expect(high.elevation).toBeGreaterThan(82);
    expect(high.elevation).toBeLessThan(84);
    expect(sunLookAngles(midnight, cairo, gmstFor(midnight)).elevation).toBeLessThan(-30);
  });

  test('rises in the east and sets in the west', () => {
    const morning = new Date('2026-03-21T04:30:00Z');
    const evening = new Date('2026-03-21T16:30:00Z');
    const rise = sunLookAngles(morning, cairo, gmstFor(morning));
    const set = sunLookAngles(evening, cairo, gmstFor(evening));
    expect(rise.azimuth).toBeGreaterThan(80);
    expect(rise.azimuth).toBeLessThan(100);
    expect(set.azimuth).toBeGreaterThan(260);
    expect(set.azimuth).toBeLessThan(280);
  });
});

describe('skyCondition', () => {
  test.each([
    [5, 'day', false],
    [-3, 'civil', false],
    [-9, 'nautical', false],
    [-15, 'astronomical', true],
    [-25, 'night', true],
  ])('a Sun at %d degrees is %s', (elevation, key, dark) => {
    expect(skyCondition(elevation)).toMatchObject({ key, dark });
  });
});

describe('eclipseState', () => {
  const sun = { x: 1, y: 0, z: 0 };
  const behind = (height) => ({ x: -7000, y: height, z: 0 });

  test('a satellite on the day side is sunlit', () => {
    expect(eclipseState({ x: 7000, y: 0, z: 0 }, sun)).toEqual({ state: 'sunlit', illuminated: true });
  });

  test('a satellite straight behind the Earth is in the umbra', () => {
    expect(eclipseState(behind(0), sun).state).toBe('umbra');
    expect(eclipseState(behind(6300), sun).state).toBe('umbra');
  });

  test('a satellite at the edge of the shadow is in the penumbra', () => {
    // At 7000 km behind the Earth the umbra ends near 6345.9 km and the penumbra near 6411.0 km.
    expect(eclipseState(behind(6380), sun)).toEqual({ state: 'penumbra', illuminated: false });
  });

  test('a satellite outside the cone is sunlit even on the night side', () => {
    expect(eclipseState(behind(EARTH_RADIUS_KM + 200), sun).state).toBe('sunlit');
  });
});

describe('phaseAngle', () => {
  const sun = { x: 1, y: 0, z: 0 };

  test('is 180 degrees when the observer sees the unlit side', () => {
    expect(phaseAngle({ x: 7000, y: 0, z: 0 }, { x: 6378, y: 0, z: 0 }, sun)).toBeCloseTo(180, 6);
  });

  test('is 90 degrees when the Sun lights the satellite from the side', () => {
    expect(phaseAngle({ x: 0, y: 7000, z: 0 }, { x: 0, y: 6378, z: 0 }, sun)).toBeCloseTo(90, 6);
  });
});

describe('the Moon', () => {
  test('its position agrees with the published example of Meeus (example 47.a) within 0.3 degrees', () => {
    // 1992 April 12.0 TD: right ascension 134.6885 degrees, declination +13.7684 degrees.
    const moon = moonPosition(new Date('1992-04-11T23:59:01Z'));
    expect(Math.abs(degrees(moon.ra) - 134.6885)).toBeLessThan(0.3);
    expect(Math.abs(moon.dec * RAD - 13.7684)).toBeLessThan(0.3);
    // Published distance 368409.7 km.
    expect(Math.abs(moon.distanceKm - 368409.7)).toBeLessThan(500);
  });

  test('is above the horizon about half the time', () => {
    let up = 0;
    for (let hour = 0; hour < 24 * 30; hour += 1) {
      const date = new Date(Date.UTC(2026, 0, 1, hour));
      if (moonLookAngles(date, { latitude: 30, longitude: 31 }, gmstFor(date)).elevation > 0) up += 1;
    }
    expect(up / (24 * 30)).toBeGreaterThan(0.4);
    expect(up / (24 * 30)).toBeLessThan(0.6);
  });

  test.each([
    ['2024-01-11T11:57:00Z', 'New moon', 0],
    ['2024-01-25T17:54:00Z', 'Full moon', 1],
  ])('the phase on %s is %s', (date, name, illumination) => {
    const phase = moonPhase(new Date(date));
    expect(phase.name).toBe(name);
    expect(phase.illumination).toBeCloseTo(illumination, 1);
  });

  test('names every part of the cycle', () => {
    const start = Date.parse('2024-01-11T11:57:00Z');
    const names = new Set();
    for (let day = 0; day < 30; day += 0.25) names.add(moonPhase(new Date(start + day * 86400000)).name);
    expect([...names]).toEqual(
      expect.arrayContaining([
        'New moon',
        'Waxing crescent',
        'First quarter',
        'Waxing gibbous',
        'Full moon',
        'Waning gibbous',
        'Last quarter',
        'Waning crescent',
      ]),
    );
  });
});
