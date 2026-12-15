import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../../test/helpers.js';
import { HttpError, RateLimited } from './http.js';
import { sampleGet } from './samples/index.js';
import { DataSource } from './schema.js';
import { tick } from './scheduler.js';
import { runSource } from './service.js';
import { InvalidResponse } from './validation.js';

/* Runs, retries, rate limits and source health (SRS 5.10.1, 5.10.2, 5.10.13 and G.2). */

const MINUTE = 60_000;
const health = async (id) => (await DataSource.findById(id).lean()).health;
/** A get() that fails the given number of times, each with the error made, then answers from the samples. */
function failing(times, error) {
  const samples = sampleGet();
  const calls = [];
  const get = async (url, options) => {
    calls.push(Date.now());
    if (calls.length <= times) throw error();
    return samples(url, options);
  };
  return Object.assign(get, { calls });
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

test('a run that succeeds records when, how many requests and how fast', async () => {
  const now = new Date();
  await runSource('noaa-swpc', { get: sampleGet(), now });

  const after = await health('noaa-swpc');
  expect(after).toMatchObject({
    status: 'nominal',
    lastSuccessAt: now,
    lastAttemptAt: now,
    lastError: null,
  });
  expect(after.nextRunAt).toEqual(new Date(now.getTime() + 15 * MINUTE));
  expect(after.requests).toHaveLength(6);
  expect(after.latenciesMs).toHaveLength(6);
  expect(after.recordsStored).toBeGreaterThan(0);
});

test('a timeout is tried twice more with longer waits, then the source is offline', async () => {
  const get = failing(3, () => new TypeError('fetch failed'));
  const now = new Date();
  await expect(runSource('launch-library', { get, now, delays: [20, 60] })).rejects.toThrow(
    'fetch failed',
  );

  const [first, second, third] = get.calls;
  expect(get.calls).toHaveLength(3);
  expect(second - first).toBeGreaterThanOrEqual(19);
  expect(third - second).toBeGreaterThanOrEqual(59);
  expect(await health('launch-library')).toMatchObject({
    status: 'offline',
    lastFailureAt: now,
    lastError: 'fetch failed',
    failures: [now],
    // Tried again a quarter of its interval later, but never sooner than 15 minutes.
    nextRunAt: new Date(now.getTime() + 15 * MINUTE),
  });
  expect(console.warn).toHaveBeenCalledWith('Ingestion from Launch Library 2 failed: fetch failed');
});

test('a server error that clears on the next try is a success', async () => {
  const get = failing(
    1,
    () => new HttpError('ll.thespacedevs.com/2.3.0/launches/upcoming/ answered 503.', 503),
  );
  await runSource('launch-library', { get, delays: [1, 1] });
  expect(get.calls).toHaveLength(3);
  expect((await health('launch-library')).status).toBe('nominal');
});

test('a response that fails validation marks the source degraded, without retrying', async () => {
  const get = vi.fn(
    sampleGet({ 'noaa-swpc/solar-wind-speed.json': () => '[{"proton_speed": "fast"}]' }),
  );
  await expect(runSource('noaa-swpc', { get })).rejects.toThrow(InvalidResponse);
  expect(get).toHaveBeenCalledTimes(6);
  const after = await health('noaa-swpc');
  expect(after).toMatchObject({ status: 'degraded', failures: [] });
  expect(after.validationFailures).toHaveLength(1);
  expect(after.lastError).toMatch(/"wind\[0\].time_tag" is required/);
});

test('a provider that asks for fewer requests is left alone until the time it gives', async () => {
  const get = failing(1, () => new HttpError('api.nasa.gov/DONKI/CME answered 429.', 429, 120));
  const now = new Date();
  await expect(runSource('nasa-donki', { get, now })).rejects.toThrow(RateLimited);
  expect(get.calls).toHaveLength(1);

  const after = await health('nasa-donki');
  expect(after.status).toBe('rate-limited');
  expect(after.rateLimitedUntil.getTime()).toBeGreaterThanOrEqual(now.getTime() + 120_000);
  expect(after.nextRunAt).toEqual(after.rateLimitedUntil);

  await expect(runSource('nasa-donki', { get })).rejects.toMatchObject({
    status: 429,
    code: 'rate_limited',
  });
  expect(get.calls).toHaveLength(1);
});

test('a source never makes more requests in an hour than its limit', async () => {
  const oldest = new Date(Date.now() - 50 * MINUTE);
  const earlier = [oldest, ...Array(13).fill(new Date(Date.now() - MINUTE))];
  await DataSource.updateOne({ _id: 'launch-library' }, { 'health.requests': earlier });

  const get = vi.fn(sampleGet());
  await expect(runSource('launch-library', { get })).rejects.toThrow(
    /its 15 requests of this hour/,
  );
  // The fifteenth was allowed, the sixteenth was not made.
  expect(get).toHaveBeenCalledOnce();
  expect(await health('launch-library')).toMatchObject({
    status: 'rate-limited',
    rateLimitedUntil: new Date(oldest.getTime() + 60 * MINUTE),
  });
});

test('the schedule runs the enabled sources that are due, and only those', async () => {
  const now = new Date();
  const at = (id, nextRunAt) =>
    DataSource.updateOne({ _id: id }, { 'health.nextRunAt': nextRunAt });
  await at('celestrak-gp', new Date(now.getTime() + MINUTE));
  await at('noaa-swpc', new Date(now.getTime() - MINUTE));
  await at('nasa-donki', null);
  await DataSource.updateOne({ _id: 'nasa-donki' }, { 'health.rateLimitedUntil': null });
  await at('launch-library', new Date(now.getTime() + MINUTE));

  const runs = await tick({ now, get: sampleGet() });
  expect(runs.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
  const attempted = (await DataSource.find({ 'health.lastAttemptAt': now }, '_id').lean()).map(
    (source) => source._id,
  );
  // Not Celestrak (not due), Space-Track (off), Launch Library (not due) or Open-Meteo (on demand).
  expect(attempted.sort()).toEqual(['nasa-donki', 'noaa-swpc']);
});

test('an Admin reads the health of every source', async () => {
  await api.get('/api/admin/sources').set('X-Dev-User', 'layla-haddad').expect(403);
  const { body } = await api.get('/api/admin/sources').set('X-Dev-User', 'omar-farouk').expect(200);

  expect(body.data.sources.map((source) => source.id)).toEqual([
    'celestrak-gp',
    'space-track',
    'launch-library',
    'noaa-swpc',
    'nasa-donki',
    'open-meteo',
  ]);
  const [celestrak, spaceTrack, launchLibrary, noaa, , openMeteo] = body.data.sources;
  expect(noaa).toMatchObject({
    health: 'nominal',
    healthLabel: 'Nominal',
    healthTone: 'good',
    ttlMinutes: 15,
    servingFromCache: false,
    failuresLastDay: 0,
    validationFailuresLastDay: 1,
    meanLatencyMs: expect.any(Number),
    notes: null,
  });
  expect(noaa.requestsLastHour).toBeGreaterThanOrEqual(12);
  expect(celestrak).toMatchObject({
    health: 'pending',
    healthLabel: 'Not run yet',
    ttlMinutes: 360,
  });
  expect(spaceTrack.enabled).toBe(false);
  expect(launchLibrary).toMatchObject({
    health: 'rate-limited',
    notes: expect.stringContaining('15 requests'),
  });
  expect(openMeteo).toMatchObject({
    nextRefreshAt: null,
    notes: expect.stringContaining('60 minutes'),
  });
  expect(body.data.summary).toEqual({ nominal: 2, degraded: 1, offline: 0, servingFromCache: 0 });
  expect(body.data.degradedModeLimitHours).toBe(48);
});
