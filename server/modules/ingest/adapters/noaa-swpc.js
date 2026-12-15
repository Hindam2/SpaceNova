/** NOAA SWPC: the planetary K index and its forecast, solar wind, X-ray flux, F10.7 and flares. */

import Joi from 'joi';
import { xrayClass } from '../../../../src/mock/weather.js';
import { checkSchema, utc } from '../validation.js';

const PRODUCTS = {
  kp: 'products/noaa-planetary-k-index-forecast.json',
  wind: 'products/summary/solar-wind-speed.json',
  mag: 'products/summary/solar-wind-mag-field.json',
  radio: 'products/summary/10cm-flux.json',
  xrays: 'json/goes/primary/xrays-6-hour.json',
  flares: 'json/goes/primary/xray-flares-7-day.json',
};

const time = Joi.string()
  .pattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z?$/)
  .required();
// An instrument gap shows as null, which is a missing value rather than a broken response.
const reading = Joi.number().allow(null).required();
const rows = (keys) =>
  Joi.array()
    .items(Joi.object({ time_tag: time, ...keys }))
    .min(1)
    .required();

const SCHEMA = Joi.object({
  kp: rows({
    kp: Joi.number().min(0).max(9).required(),
    observed: Joi.valid('observed', 'estimated', 'predicted').required(),
  }),
  wind: rows({ proton_speed: reading }),
  mag: rows({ bz_gsm: reading, bt: reading }),
  radio: rows({ flux: reading }),
  xrays: rows({ flux: reading, energy: Joi.string().required() }),
  flares: Joi.array()
    .items(
      Joi.object({
        begin_time: time,
        max_time: time,
        end_time: time.allow(null),
        max_class: Joi.string().required(),
        max_xrlong: Joi.number().min(0).required(),
      }),
    )
    .required(),
});

/** NOAA's radio blackout scale from the peak X-ray flux of a flare. */
function radioBlackout(flux) {
  const scale = [
    [2e-3, 'R5'],
    [1e-3, 'R4'],
    [1e-4, 'R3'],
    [5e-5, 'R2'],
    [1e-5, 'R1'],
  ].find(([least]) => flux >= least);
  return scale?.[1] ?? null;
}

const latest = (list) => list.reduce((a, b) => (utc(b.time_tag) > utc(a.time_tag) ? b : a));

export default {
  async fetch(get, { source }) {
    const raw = {};
    for (const [name, path] of Object.entries(PRODUCTS)) {
      raw[name] = await get(`${source.endpoint}/${path}`);
    }
    return raw;
  },

  validate: (raw) => checkSchema(SCHEMA, raw),

  normalise({ kp, wind, mag, radio, xrays, flares }, { source, retrievedAt }) {
    // The rows of today that are still to come are marked "estimated" as well, so go by the time.
    const past = kp.filter((row) => utc(row.time_tag) <= retrievedAt);
    const measured = past.length ? latest(past) : null;
    const longBand = xrays.filter((row) => row.energy === '0.1-0.8nm');
    const xray = longBand.length ? latest(longBand) : null;
    const times = [latest(wind), latest(mag), xray].filter(Boolean).map((row) => utc(row.time_tag));

    const sample = {
      timestamp: new Date(Math.max(...times)),
      kp: measured?.kp ?? null,
      kpAt: measured ? utc(measured.time_tag) : null,
      solarWindSpeed: latest(wind).proton_speed,
      bz: latest(mag).bz_gsm,
      bt: latest(mag).bt,
      xrayFlux: xray?.flux ?? null,
      f107: latest(radio).flux,
      sourceId: source._id,
    };

    const today = retrievedAt.toISOString().slice(0, 10);
    const days = new Map();
    for (const row of kp.filter((row) => row.time_tag.slice(0, 10) > today)) {
      const date = `${row.time_tag.slice(0, 10)}T00:00:00.000Z`;
      days.set(date, Math.max(days.get(date) ?? 0, row.kp));
    }
    // The three-day forecast product has the risks; this one has only Kp.
    const outlook = [...days].map(([date, maxKp]) => ({
      date,
      maxKp,
      radioBlackoutRisk: null,
      radiationStormRisk: null,
      geomagneticStormRisk: null,
    }));

    const flareList = flares
      .map((flare) => ({
        id: `flare-${flare.begin_time}`,
        class: flare.max_class,
        tone: xrayClass(flare.max_xrlong).tone,
        peakFlux: flare.max_xrlong,
        beganAt: utc(flare.begin_time).toISOString(),
        peakedAt: utc(flare.max_time).toISOString(),
        endedAt: flare.end_time ? utc(flare.end_time).toISOString() : null,
        region: null,
        radioBlackout: radioBlackout(flare.max_xrlong),
      }))
      .sort((a, b) => b.beganAt.localeCompare(a.beganAt));

    return {
      samples: [sample],
      cache: [
        { key: 'flares', payload: flareList },
        { key: 'outlook', payload: outlook },
      ],
    };
  },
};
