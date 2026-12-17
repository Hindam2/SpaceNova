import { gmstFor } from '../../../src/engine/propagate.js';
import { moonPhase, skyCondition, sunLookAngles } from '../../../src/engine/sun.js';
import { ApiError } from '../../lib/errors.js';
import { getSettings } from '../../lib/settings.js';
import { placeKey } from '../ingest/adapters/open-meteo.js';
import { ageMeta } from '../ingest/degraded.js';
import { CacheEntry, DataSource } from '../ingest/schema.js';
import { runSource } from '../ingest/service.js';
import { intervalMinutes } from '../ingest/sources.js';

/** The Sun and the Moon at a place: whether the sky is dark enough to observe, and when that next changes. */
function skyAt(location, threshold, now = new Date()) {
  const sun = sunLookAngles(now, location, gmstFor(now));
  const currentlyDark = sun.elevation <= threshold;

  // Walk forward to the next time the sky crosses the darkness threshold.
  let nextChangeAt = null;
  for (let m = 5; m <= 60 * 26; m += 5) {
    const t = new Date(now.getTime() + m * 60000);
    const e = sunLookAngles(t, location, gmstFor(t)).elevation;
    if (currentlyDark ? e > threshold : e <= threshold) {
      nextChangeAt = t.toISOString();
      break;
    }
  }

  return {
    location,
    sunElevation: sun.elevation,
    sunAzimuth: sun.azimuth,
    condition: skyCondition(sun.elevation),
    dark: currentlyDark,
    threshold,
    nextChangeAt,
    moon: moonPhase(now),
  };
}

/** The Sun and the Moon at a place now, for the header strip and the dashboard. */
export async function sky({ lat, lon, alt }, now = new Date()) {
  const { twilightThresholdDeg } = await getSettings();
  return {
    data: skyAt({ latitude: lat, longitude: lon, altitudeM: alt }, twilightThresholdDeg, now),
    meta: {
      source: 'engine',
      sourceLabel: 'Computed from the solar and lunar models',
      kind: 'computed',
      retrievedAt: now.toISOString(),
    },
  };
}

/** Fetches under way, so that people asking for one place at once share one request. */
const fetching = new Map();

/**
 * The hourly cloud cover at a place for the coming week, as passes.cloudForecast() in
 * src/api/passes.js. It is fetched when somebody asks and kept for the source's time to live.
 * When the provider cannot be asked, the forecast stored before is served by the degraded rules.
 */
export async function cloudForecast({ lat, lon }, now = new Date()) {
  const key = `open-meteo:${placeKey(lat, lon)}`;
  const [settings, source] = await Promise.all([
    getSettings(),
    DataSource.findById('open-meteo').lean(),
  ]);
  let entry = await CacheEntry.findById(key).lean();

  if (source.enabled && !(entry?.expiresAt > now)) {
    if (!fetching.has(key)) {
      const run = runSource('open-meteo', { context: { latitude: lat, longitude: lon } });
      fetching.set(
        key,
        run.finally(() => fetching.delete(key)),
      );
    }
    // A failed fetch is in the source's health already.
    entry = await fetching.get(key).then(
      () => CacheEntry.findById(key).lean(),
      () => entry,
    );
  }
  if (!entry) {
    throw new ApiError(`${source.name} has no forecast for this place, and cannot be asked now.`, {
      status: 503,
      code: 'data_unavailable',
    });
  }

  const meta = ageMeta({
    id: source._id,
    name: source.name,
    retrievedAt: entry.retrievedAt,
    ttlMinutes: intervalMinutes(source, settings),
    limitHours: settings.degradedModeLimitHours,
    now,
  });
  const { points } = entry.payload;
  const horizon = points.findLast((point) => point.available);
  return {
    data: {
      // Every third hour is enough for the chart.
      points: points
        .filter((_, i) => i % 3 === 0)
        .map(({ t, cover, available }) => ({ t: new Date(t).toISOString(), cover, available })),
      horizonAt: horizon ? new Date(horizon.t).toISOString() : null,
    },
    meta,
  };
}
