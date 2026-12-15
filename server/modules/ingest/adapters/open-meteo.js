/** Open-Meteo: hourly cloud cover for a week at one place, fetched when a screen asks for it. */

import Joi from 'joi';
import { checkSchema, InvalidResponse, utc } from '../validation.js';

const SCHEMA = Joi.object({
  hourly: Joi.object({
    time: Joi.array()
      .items(Joi.string().pattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/))
      .min(1)
      .required(),
    cloud_cover: Joi.array().items(Joi.number().min(0).max(100).allow(null)).required(),
  }).required(),
});

/** Places are kept to a tenth of a degree, about 11 km, which is finer than the forecast grid. */
export const placeKey = (latitude, longitude) => `${latitude.toFixed(1)},${longitude.toFixed(1)}`;

export default {
  async fetch(get, { source, latitude, longitude }) {
    return get(
      `${source.endpoint}?latitude=${latitude.toFixed(1)}&longitude=${longitude.toFixed(1)}` +
        '&hourly=cloud_cover&forecast_days=7&timezone=GMT',
    );
  },

  validate(raw) {
    const clean = checkSchema(SCHEMA, raw);
    const { time, cloud_cover: cover } = clean.hourly;
    if (time.length !== cover.length) {
      throw new InvalidResponse(['the hours and the cloud cover differ in length']);
    }
    return clean;
  },

  normalise({ hourly }, { latitude, longitude }) {
    const points = hourly.time.map((time, i) => ({
      t: utc(time).getTime(),
      cover: hourly.cloud_cover[i] === null ? null : hourly.cloud_cover[i] / 100,
      available: hourly.cloud_cover[i] !== null,
    }));
    return {
      cache: [{ key: placeKey(latitude, longitude), payload: { latitude, longitude, points } }],
    };
  },
};
