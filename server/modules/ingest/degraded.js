/**
 * Degraded mode (SRS 5.10.10, 5.10.11 and G.2): how old data may be and still be served.
 * The read routes call these with the sources behind their data and put the result in meta.
 */

import { ApiError } from '../../lib/errors.js';
import { intervalMinutes } from './sources.js';

// A scheduled run starts within a minute of its time and takes a few more, so data is not called
// stale in the moment between its time to live running out and the next run ending.
const GRACE_MINUTES = 5;

const utc = (date) => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const span = (minutes) =>
  minutes < 120 ? `${minutes} minutes` : `${Math.floor(minutes / 60)} hours`;

/**
 * The meta of data a source delivered at `retrievedAt`: as it is within its time to live, with a
 * staleness banner up to the degraded-mode limit, and after that a 503 instead of the data.
 */
export function ageMeta({ id, name, retrievedAt, ttlMinutes, limitHours, now = new Date() }) {
  const age = Math.floor((now - retrievedAt) / 60_000);
  const meta = {
    source: id,
    sourceLabel: name,
    kind: 'provider',
    retrievedAt: retrievedAt.toISOString(),
    cacheAgeMinutes: age,
  };
  if (age <= ttlMinutes + GRACE_MINUTES) return { ...meta, cached: false };
  if (age <= limitHours * 60) {
    return {
      ...meta,
      cached: true,
      degraded: true,
      degradedReason: `${name} has sent nothing new for ${span(age)}. This is its data of ${utc(retrievedAt)}.`,
    };
  }
  throw new ApiError(
    `${name} has sent nothing for more than ${limitHours} hours, so its old data is no longer shown.`,
    { status: 503, code: 'data_unavailable' },
  );
}

/**
 * The meta of one kind of data, from the sources that deliver it: the one that delivered last
 * decides. Before any of them has delivered, the data is the seeded fixture and says so.
 */
export function sourceMeta(sources, settings, now = new Date()) {
  const [newest] = sources
    .filter((source) => source.health?.lastSuccessAt)
    .sort((a, b) => b.health.lastSuccessAt - a.health.lastSuccessAt);
  if (!newest) {
    return {
      source: 'fixture',
      sourceLabel: 'Bundled fixture',
      kind: 'fixture',
      fixtureNotice: `Nothing has come from ${sources.map((source) => source.name).join(' or ')} yet. These are generated values for trying the screens, not observations.`,
    };
  }
  return ageMeta({
    id: newest._id,
    name: newest.name,
    retrievedAt: newest.health.lastSuccessAt,
    ttlMinutes: intervalMinutes(newest, settings),
    limitHours: settings.degradedModeLimitHours,
    now,
  });
}
