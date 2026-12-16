import { describe, expect, test } from 'vitest';
import { DEFAULTS } from './defaults.js';
import {
  cloudLookup,
  configFor,
  observerOf,
  passDetail,
  planHours,
  planWindows,
  predictPasses,
  thresholdsOf,
} from './planner.js';
import { gmstFor } from './propagate.js';
import { RAD } from './sun.js';
import { buildTle } from './tle.js';
import { EPOCH, objectFor, orbit } from './test/fixtures.js';

const location = {
  id: 'loc-cairo',
  name: 'Cairo rooftop',
  latitude: 30.0444,
  longitude: 31.2357,
  altitudeM: 23,
  minElevationDeg: 10,
  bortleClass: 8,
};
const leo = objectFor(orbit(), { id: 'leo' });
// A geostationary satellite at 31 degrees east, almost straight south of Cairo.
const geoLines = buildTle({
  noradId: 99200,
  intlDes: '26002A',
  epoch: EPOCH,
  inclination: 0.02,
  raan: 0,
  eccentricity: 0.0001,
  argPerigee: 0,
  // Right ascension = sidereal time + 31 degrees puts it over 31 degrees east at the epoch.
  meanAnomaly: (gmstFor(EPOCH) * RAD + 31 + 360) % 360,
  meanMotion: 1.00273791,
});
const geo = objectFor(geoLines, { id: 'geo', name: 'GEO TEST' });

describe('predictPasses', () => {
  const result = predictPasses({ objects: [leo, geo], location, hours: 48, now: EPOCH });

  test('lists the passes of a low orbit in time order with the location on each', () => {
    expect(result.passes.length).toBeGreaterThan(3);
    expect(result.passes.every((p) => p.locationId === 'loc-cairo')).toBe(true);
    expect(result.counts.total).toBe(result.passes.length);
    expect(result.counts.visible + result.counts.aboveHorizonOnly).toBe(result.counts.total);
  });

  test('reports an object that never sets instead of leaving it out', () => {
    expect(result.alwaysUp).toHaveLength(1);
    expect(result.alwaysUp[0]).toMatchObject({ objectId: 'geo' });
    expect(result.alwaysUp[0].elevation).toBeGreaterThan(40);
  });

  test('refuses expired and unreadable element sets and says why (A.7)', () => {
    const old = { ...leo, id: 'old', elementSet: { ...leo.elementSet, epoch: '2026-01-01T00:00:00Z' } };
    const broken = { ...leo, id: 'broken', elementSet: { epoch: EPOCH.toISOString(), line1: 'x', line2: 'y' } };
    const { refused } = predictPasses({ objects: [old, broken], location, hours: 24, now: EPOCH });
    expect(refused.map((r) => [r.objectId, r.reason])).toEqual([
      ['old', 'Element set is beyond the propagation horizon.'],
      ['broken', 'Element set could not be parsed.'],
    ]);
  });

  test('filters by visibility and score, and marks a missing forecast as degraded', () => {
    const visible = predictPasses({ objects: [leo], location, hours: 48, visibleOnly: true, now: EPOCH });
    expect(visible.passes.every((p) => p.visibility.visible)).toBe(true);
    const good = predictPasses({ objects: [leo], location, hours: 48, minScore: 0.5, now: EPOCH });
    expect(good.passes.every((p) => p.score >= 0.5)).toBe(true);
    expect(result.degraded).toBe(true);
    const clear = predictPasses({ objects: [leo], location, hours: 48, cloudCoverAt: () => 0, now: EPOCH });
    expect(clear.degraded).toBe(false);
  });
});

describe('settings for a location', () => {
  test('the location and the planner override the defaults', () => {
    expect(configFor({ minElevationDeg: 20 }).minElevationDeg).toBe(20);
    expect(configFor({}, DEFAULTS, { minElevationDeg: 5, twilightThresholdDeg: -6 })).toMatchObject({
      minElevationDeg: 5,
      twilightThresholdDeg: -6,
    });
    expect(thresholdsOf(configFor({}))).toMatchObject({ minElevationDeg: 10, cloudCoverThreshold: 0.6 });
    expect(observerOf({ latitude: 1, longitude: 2 })).toEqual({ latitude: 1, longitude: 2, altitudeM: 0, horizonMask: undefined });
  });
});

describe('passDetail', () => {
  test('finds the pass nearest the asked time, with its track', () => {
    const [first] = predictPasses({ objects: [leo], location, hours: 48, now: EPOCH }).passes;
    const detail = passDetail({ object: leo, location, aos: first.aos, now: EPOCH });
    expect(detail.pass.id).toBe(first.id);
    expect(detail.track).toHaveLength(73);
  });

  test('says when the pass is gone or the element set is unreadable', () => {
    const later = new Date(EPOCH.getTime() + 20 * 86400000);
    expect(passDetail({ object: leo, location, aos: later.toISOString(), now: later }).pass).toBeNull();
    // A pass from long ago is gone, even when another pass is coming up soon.
    const [first] = predictPasses({ objects: [leo], location, hours: 48, now: EPOCH }).passes;
    const soonAfter = new Date(new Date(first.aos).getTime() - 3600000);
    const monthAgo = new Date(EPOCH.getTime() - 30 * 86400000).toISOString();
    expect(passDetail({ object: leo, location, aos: monthAgo, now: soonAfter }).pass).toBeNull();
    const broken = { ...leo, elementSet: { epoch: EPOCH, line1: 'x', line2: 'y' } };
    expect(passDetail({ object: broken, location, aos: EPOCH.toISOString(), now: EPOCH })).toEqual({ error: 'bad_elements' });
  });
});

describe('plans', () => {
  test('planWindows resolves the conflicts of a prediction, and planHours spans the plan', () => {
    const predicted = predictPasses({ objects: [leo, objectFor(orbit({ raan: 125 }), { id: 'twin' })], location, hours: 48, now: EPOCH });
    const { kept, dropped } = planWindows(predicted);
    expect(kept.length + dropped.length).toBe(predicted.passes.length);
    expect(dropped.length).toBeGreaterThan(0);
    expect(planHours({ startsAt: '2026-03-20T00:00:00Z', endsAt: '2026-03-22T00:00:00Z' })).toBe(48);
    expect(planHours({ startsAt: '2026-03-20T00:00:00Z', endsAt: '2026-03-20T00:10:00Z' })).toBe(1);
  });
});

describe('cloudLookup', () => {
  const points = [
    { t: '2026-03-20T00:00:00Z', cover: 0.2, available: true },
    { t: '2026-03-20T03:00:00Z', cover: 0.9, available: true },
    { t: '2026-03-20T06:00:00Z', cover: null, available: false },
  ];
  const at = cloudLookup(points);

  test('takes the nearest point within two hours', () => {
    expect(at(new Date('2026-03-20T01:00:00Z'))).toBe(0.2);
    expect(at(new Date('2026-03-20T02:00:00Z'))).toBe(0.9);
  });

  test('gives null past the forecast or for an unavailable point', () => {
    expect(at(new Date('2026-03-20T06:00:00Z'))).toBeNull();
    expect(cloudLookup()(new Date())).toBeNull();
  });
});
