import { kpBand, xrayClass } from '../../../src/mock/weather.js';
import { ApiError } from '../../lib/errors.js';
import { getSettings } from '../../lib/settings.js';
import { sourceMeta } from '../ingest/degraded.js';
import { CacheEntry, DataSource } from '../ingest/schema.js';
import { SpaceWeatherSample } from './schema.js';

/** The headline values, as spaceWeather.summary() in src/api/space-weather.js. */
export async function summary(now = new Date()) {
  const [settings, source, sample, flares, outlook] = await Promise.all([
    getSettings(),
    DataSource.findById('noaa-swpc').lean(),
    SpaceWeatherSample.findOne().sort({ timestamp: -1 }).lean(),
    CacheEntry.findById('noaa-swpc:flares').lean(),
    CacheEntry.findById('noaa-swpc:outlook').lean(),
  ]);
  const meta = sourceMeta([source], settings, now);
  if (!sample) {
    throw new ApiError('No space weather has been received yet.', {
      status: 503,
      code: 'data_unavailable',
    });
  }
  return {
    data: {
      updatedAt: sample.timestamp,
      kp: sample.kp,
      kpBand: sample.kp === null ? null : kpBand(sample.kp),
      solarWindSpeedKms: sample.solarWindSpeed,
      bzNt: sample.bz,
      xrayClass: sample.xrayFlux ? xrayClass(sample.xrayFlux) : null,
      f107: sample.f107,
      // No provider gives one chance of aurora for the whole Earth. The fixture made one up from Kp.
      auroraProbability: null,
      latestFlare: flares?.payload[0] ?? null,
      nextOutlook: outlook?.payload[0] ?? null,
    },
    meta,
  };
}
