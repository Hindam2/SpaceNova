import { ApiError } from '../../lib/errors.js';
import { getSettings } from '../../lib/settings.js';
import { SpaceObject } from '../catalog/schema.js';
import { ADAPTERS } from './adapters/index.js';
import { guarded, httpGet, RateLimited } from './http.js';
import { DataSource } from './schema.js';
import { intervalMinutes } from './sources.js';
import { store } from './store.js';
import { InvalidResponse } from './validation.js';

/** Runs in progress. An on-demand source can run for two places at once, but not twice for one. */
const running = new Set();

/** Write down how a run went (SRS 5.10.13), and when the source is to be asked next. */
async function recordHealth(source, settings, now, meter, { stored, error }) {
  const interval = intervalMinutes(source, settings) * 60_000;
  const set = { 'health.lastAttemptAt': now };
  const push = {
    'health.requests': {
      $each: meter.made.map((at) => new Date(at)),
      $slice: -source.rateLimitPerHour,
    },
    'health.latenciesMs': { $each: meter.latenciesMs, $slice: -20 },
  };
  const update = { $set: set, $push: push };

  if (!error) {
    Object.assign(set, {
      'health.status': 'nominal',
      'health.lastSuccessAt': now,
      'health.lastError': null,
      'health.rateLimitedUntil': null,
      'health.nextRunAt': new Date(now.getTime() + interval),
    });
    update.$inc = { 'health.recordsStored': stored };
  } else {
    const limited = error instanceof RateLimited;
    const invalid = error instanceof InvalidResponse;
    Object.assign(set, {
      'health.status': limited ? 'rate-limited' : invalid ? 'degraded' : 'offline',
      'health.lastFailureAt': now,
      'health.lastError': error.message,
      // Keep trying while the stored data ages (G.2), but not so often that the provider minds.
      'health.nextRunAt': limited
        ? error.until
        : new Date(now.getTime() + Math.max(15 * 60_000, interval / 4)),
    });
    if (limited) set['health.rateLimitedUntil'] = error.until;
    else
      push[invalid ? 'health.validationFailures' : 'health.failures'] = {
        $each: [now],
        $slice: -100,
      };
    console.warn(`Ingestion from ${source.name} failed: ${error.message}`);
  }
  await DataSource.updateOne({ _id: source._id }, update);
}

/**
 * One ingestion run: fetch, validate, normalise and store, then record the source's health
 * (SRS G.2). A response that fails validation throws before anything is written, so the data
 * already stored stays as it was. `context` says what the run is for, such as the place of a
 * cloud forecast. `get` and `delays` are for tests.
 */
export async function runSource(
  sourceId,
  { get = httpGet, context = {}, now = new Date(), delays } = {},
) {
  const source = await DataSource.findById(sourceId).lean();
  const adapter = ADAPTERS[sourceId];
  if (!source || !adapter) {
    throw new ApiError('Data source not found.', { status: 404, code: 'not_found' });
  }
  if (source.health?.rateLimitedUntil > now) {
    throw new ApiError(
      `${source.name} may not be asked again before ${source.health.rateLimitedUntil.toISOString()}.`,
      {
        status: 429,
        code: 'rate_limited',
      },
    );
  }
  const key = `${sourceId} ${JSON.stringify(context)}`;
  if (running.has(key)) {
    throw new ApiError(`${source.name} is running already.`, { status: 409, code: 'running' });
  }

  running.add(key);
  const settings = await getSettings();
  const meter = {
    previous: (source.health?.requests ?? []).map((at) => at.getTime()),
    made: [],
    latenciesMs: [],
  };
  const run = { source, retrievedAt: now, settings, ...context };
  try {
    // Space-Track is asked about the objects the catalog already has.
    if (sourceId === 'space-track') run.noradIds = await SpaceObject.distinct('noradId');
    const raw = await adapter.fetch(guarded(get, source, meter, delays), run);
    const stored = await store(adapter.normalise(adapter.validate(raw), run), run);
    await recordHealth(source, settings, now, meter, { stored });
    return stored;
  } catch (error) {
    await recordHealth(source, settings, now, meter, { error });
    throw error;
  } finally {
    running.delete(key);
  }
}
