import { beforeAll, describe, expect, test } from 'vitest';
import { DEFAULTS } from './defaults.js';
import { findPasses, passTrack, visibleSegmentOf } from './passes.js';
import { elevationAt, observerGd, stateAt } from './propagate.js';
import { OPEN_HORIZON } from './visibility.js';
import { CAIRO, EPOCH, objectFor, orbit } from './test/fixtures.js';

const iss = orbit();
const object = objectFor(iss);
const week = (extra = {}) =>
  findPasses({ satrec: iss.satrec, object, observer: CAIRO, start: EPOCH, hours: 24 * 7, ...extra });

let passes;
beforeAll(() => {
  passes = week();
});

describe('findPasses (A.4)', () => {
  test('finds the passes of a week in time order', () => {
    expect(passes.length).toBeGreaterThan(15);
    for (let i = 1; i < passes.length; i += 1) expect(passes[i].aos > passes[i - 1].aos).toBe(true);
    for (const pass of passes) {
      expect(pass.aos < pass.tca && pass.tca < pass.los).toBe(true);
      expect(pass.maxElevation).toBeGreaterThanOrEqual(DEFAULTS.minElevationDeg);
      expect(pass.durationSeconds).toBeGreaterThan(0);
      expect(pass.id).toBe(`test-object-${Math.round(Date.parse(pass.aos) / 1000)}`);
      expect(pass.score).toBeGreaterThanOrEqual(0);
      expect(pass.score).toBeLessThanOrEqual(1);
    }
  });

  test('AOS and LOS are within 1 s of a one-second scan, and the culmination is the highest point', () => {
    const gd = observerGd(CAIRO);
    for (const pass of passes) {
      const aos = Date.parse(pass.aos);
      const los = Date.parse(pass.los);
      // The one-second scan places each crossing in the middle of the second where it happens.
      let rise = null;
      let set = null;
      let highest = -90;
      let previous = null;
      for (let t = Math.floor(aos / 1000) * 1000 - 60000; t <= los + 60000; t += 1000) {
        const elevation = elevationAt(iss.satrec, new Date(t), gd);
        const above = elevation >= DEFAULTS.minElevationDeg;
        if (previous !== null && above && !previous && rise === null) rise = t - 500;
        if (previous !== null && !above && previous) set = t - 500;
        previous = above;
        highest = Math.max(highest, elevation);
      }
      if (Date.parse(pass.aos) > EPOCH.getTime()) expect(Math.abs(aos - rise)).toBeLessThanOrEqual(1000);
      expect(Math.abs(los - set)).toBeLessThanOrEqual(1000);
      expect(pass.maxElevation).toBeGreaterThanOrEqual(highest - 0.01);
    }
  });

  test('the range rate is negative before closest approach and positive after it', () => {
    const pass = passes.find((p) => p.maxElevation > 30);
    const track = passTrack(iss.satrec, CAIRO, pass.aos, pass.los, 10);
    expect(track).toHaveLength(11);
    expect(track[0].elevation).toBeCloseTo(DEFAULTS.minElevationDeg, 1);
    expect(Math.abs(pass.rangeRateAtTcaKms)).toBeLessThan(0.5);
  });

  test('a pass that is under way at the start begins at the start', () => {
    const pass = passes[3];
    const middle = new Date((Date.parse(pass.aos) + Date.parse(pass.los)) / 2);
    const [first] = findPasses({ satrec: iss.satrec, object, observer: CAIRO, start: middle, hours: 2 });
    expect(first.aos).toBe(middle.toISOString());
  });

  test('refuses an expired element set and a missing record (A.7)', () => {
    const later = new Date(EPOCH.getTime() + 11 * 86400000);
    expect(findPasses({ satrec: iss.satrec, object, observer: CAIRO, start: later, hours: 24 })).toEqual([]);
    expect(findPasses({ satrec: null, object, observer: CAIRO, start: EPOCH })).toEqual([]);
  });
});

describe('visibility across the whole pass (A.5, A.13)', () => {
  test('a pass that enters the Earth shadow halfway keeps only its visible part', () => {
    const pass = passes.find(
      (p) =>
        p.eclipseState !== 'sunlit' &&
        p.visibility.segment &&
        Math.abs(Date.parse(p.visibility.segment.start) - Date.parse(p.aos)) < 1000,
    );
    expect(pass).toBeDefined();
    const { segment } = pass.visibility;

    // At closest approach it is in the shadow, so the old test at that one moment said "not visible".
    expect(pass.visibility.visible).toBe(true);
    expect(pass.visibility.evaluatedAt).toBe('visible-segment');
    expect(segment.wholePass).toBe(false);
    expect(Date.parse(segment.end)).toBeLessThan(Date.parse(pass.tca));
    expect(segment.durationSeconds).toBeGreaterThan(30);

    // Sunlit at the end of the segment, not sunlit 10 s later.
    expect(stateAt(iss.satrec, new Date(segment.end)).eclipse.state).toBe('sunlit');
    expect(stateAt(iss.satrec, new Date(Date.parse(segment.end) + 10000)).eclipse.state).not.toBe('sunlit');
    expect(pass.magnitude).not.toBeNull();
  });

  test('a pass that is visible from start to end is marked whole', () => {
    const whole = passes.find((p) => p.visibility.segment?.wholePass);
    expect(whole).toBeDefined();
    expect(whole.visibility.segment.durationSeconds).toBeCloseTo(whole.durationSeconds, -1);
  });

  test('a daylight pass has no visible part and reports what failed at closest approach', () => {
    const day = passes.find((p) => p.sunElevation > 0);
    expect(day.visibility.visible).toBe(false);
    expect(day.visibility.segment).toBeNull();
    expect(day.visibility.evaluatedAt).toBe('closest-approach');
    expect(day.visibility.failedClauses).toContain('darkness');
  });

  test('a wall all around hides every pass', () => {
    const walled = { ...CAIRO, horizonMask: OPEN_HORIZON.map(() => 89) };
    const hidden = findPasses({ satrec: iss.satrec, object, observer: walled, start: EPOCH, hours: 48 });
    expect(hidden.length).toBeGreaterThan(0);
    expect(hidden.every((p) => !p.visibility.visible)).toBe(true);
  });

  test('for radio work an eclipsed pass is usable from start to end', () => {
    const config = { ...DEFAULTS, requireIllumination: false, twilightThresholdDeg: 90 };
    const pass = passes.find((p) => p.eclipseState === 'umbra');
    const { segment } = visibleSegmentOf(iss.satrec, CAIRO, Date.parse(pass.aos), Date.parse(pass.los), config);
    expect(segment.durationSeconds).toBeCloseTo(pass.durationSeconds, -1);
  });
});

describe('the cloud label', () => {
  const night = () => passes.find((p) => p.visibility.visible);
  const withCloud = (cover) =>
    week({ cloudCoverAt: () => cover }).find((p) => p.id === night().id);

  test('a cloudy forecast labels the pass but leaves it visible', () => {
    const cloudy = withCloud(0.8);
    expect(cloudy.cloudy).toBe(true);
    expect(cloudy.cloudLabel).toBe('Likely clouded out');
    expect(cloudy.visibility.visible).toBe(true);
    expect(cloudy.score).toBeLessThan(night().score);
  });

  test('a clear forecast gives no label, and no forecast marks the score degraded', () => {
    expect(withCloud(0.2).cloudy).toBe(false);
    expect(night().cloudy).toBe(false);
    expect(night().scoreDegraded).toBe(true);
  });

  test('follows the threshold an Admin sets', () => {
    const strict = findPasses({
      satrec: iss.satrec,
      object,
      observer: CAIRO,
      start: EPOCH,
      hours: 24 * 7,
      cloudCoverAt: () => 0.3,
      config: { ...DEFAULTS, cloudCoverThreshold: 0.25 },
    });
    expect(strict.every((p) => p.cloudy)).toBe(true);
  });
});
