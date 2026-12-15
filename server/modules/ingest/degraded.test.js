import { expect, test } from 'vitest';
import { DEFAULTS } from '../../../src/engine/defaults.js';
import { sourceMeta } from './degraded.js';
import { SOURCES } from './sources.js';

/* The rules of degraded mode (SRS G.2), on sources that last delivered some time before NOW. */

const NOW = new Date('2026-12-15T12:00:00Z');
const ago = (minutes) => new Date(NOW.getTime() - minutes * 60_000);
const source = (id, lastSuccessAt) => ({
  ...SOURCES.find((one) => one._id === id),
  health: { lastSuccessAt },
});
const celestrak = (minutes) =>
  source('celestrak-gp', minutes === undefined ? undefined : ago(minutes));
const settings = (changes = {}) => ({ ...structuredClone(DEFAULTS), ...changes });

test('within its time to live the data is served as it is', () => {
  expect(sourceMeta([celestrak(300)], DEFAULTS, NOW)).toEqual({
    source: 'celestrak-gp',
    sourceLabel: 'Celestrak GP',
    kind: 'provider',
    retrievedAt: '2026-12-15T07:00:00.000Z',
    cacheAgeMinutes: 300,
    cached: false,
  });
  // A scheduled run that ends a few minutes after the time to live raises no banner.
  expect(sourceMeta([celestrak(364)], DEFAULTS, NOW).degraded).toBeUndefined();
});

test('past its time to live it is served with a banner that names the source and the age', () => {
  expect(sourceMeta([celestrak(7 * 60)], DEFAULTS, NOW)).toMatchObject({
    cached: true,
    cacheAgeMinutes: 420,
    degraded: true,
    degradedReason:
      'Celestrak GP has sent nothing new for 7 hours. This is its data of 2026-12-15 05:00 UTC.',
  });
  expect(sourceMeta([source('noaa-swpc', ago(25))], DEFAULTS, NOW).degradedReason).toBe(
    'NOAA SWPC has sent nothing new for 25 minutes. This is its data of 2026-12-15 11:35 UTC.',
  );
});

test('up to the degraded-mode limit it is served, after it not at all', () => {
  expect(sourceMeta([celestrak(48 * 60)], DEFAULTS, NOW).degraded).toBe(true);
  expect(() => sourceMeta([celestrak(48 * 60 + 1)], DEFAULTS, NOW)).toThrow(
    expect.objectContaining({
      status: 503,
      code: 'data_unavailable',
      message:
        'Celestrak GP has sent nothing for more than 48 hours, so its old data is no longer shown.',
    }),
  );
});

test('the limit and the time to live come from Platform settings', () => {
  expect(() =>
    sourceMeta([celestrak(13 * 60)], settings({ degradedModeLimitHours: 12 }), NOW),
  ).toThrow(/more than 12 hours/);
  const longer = settings({ cacheTtlMinutes: { ...DEFAULTS.cacheTtlMinutes, elementSets: 720 } });
  expect(sourceMeta([celestrak(600)], longer, NOW).cached).toBe(false);
  // Never shorter than the provider's terms allow: Celestrak is asked at most every six hours.
  const shorter = settings({ cacheTtlMinutes: { ...DEFAULTS.cacheTtlMinutes, elementSets: 60 } });
  expect(sourceMeta([celestrak(300)], shorter, NOW).cached).toBe(false);
});

test('of two sources of the same data, the one that delivered last decides', () => {
  const meta = sourceMeta([celestrak(50 * 60), source('space-track', ago(60))], DEFAULTS, NOW);
  expect(meta).toMatchObject({ source: 'space-track', cached: false });
});

test('before any source has delivered, the data is the fixture and says so', () => {
  expect(sourceMeta([celestrak(), source('space-track')], DEFAULTS, NOW)).toEqual({
    source: 'fixture',
    sourceLabel: 'Bundled fixture',
    kind: 'fixture',
    fixtureNotice:
      'Nothing has come from Celestrak GP or Space-Track yet. These are generated values for trying the screens, not observations.',
  });
});
