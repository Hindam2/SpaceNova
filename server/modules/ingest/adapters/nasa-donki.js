/** NASA DONKI: coronal mass ejections of the last week. Flares come from NOAA instead. */

import Joi from 'joi';
import { checkSchema, parseJson } from '../validation.js';

const SCHEMA = Joi.array()
  .items(
    Joi.object({
      activityID: Joi.string().required(),
      startTime: Joi.date().iso().required(),
      cmeAnalyses: Joi.array()
        .items(
          Joi.object({
            isMostAccurate: Joi.boolean(),
            speed: Joi.number().min(0).allow(null),
            halfAngle: Joi.number().min(0).allow(null),
            type: Joi.string().allow(null),
            enlilList: Joi.array()
              .items(Joi.object({ estimatedShockArrivalTime: Joi.date().iso().allow(null) }))
              .allow(null),
          }),
        )
        .allow(null),
    }),
  )
  .required();

const day = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);

export default {
  async fetch(get, { source }) {
    const key = process.env.NASA_API_KEY || 'DEMO_KEY';
    const text = await get(
      `${source.endpoint}/CME?startDate=${day(7)}&endDate=${day(0)}&api_key=${key}`,
      { as: 'text' },
    );
    // A week without ejections is an empty body rather than an empty list.
    return text.trim() ? parseJson(text) : [];
  },

  validate: (raw) => checkSchema(SCHEMA, raw),

  normalise(rows, { source }) {
    const cmes = rows
      .map(({ activityID, startTime, cmeAnalyses }) => {
        const analysis = cmeAnalyses?.find((one) => one.isMostAccurate) ?? cmeAnalyses?.[0];
        const arrival = analysis?.enlilList?.find((run) => run.estimatedShockArrivalTime);
        return {
          id: activityID,
          launchedAt: startTime.toISOString(),
          speedKms: analysis?.speed ?? null,
          halfAngleDeg: analysis?.halfAngle ?? null,
          type: analysis?.type ?? null,
          // Without a model run nobody has said whether it reaches the Earth.
          earthDirected: analysis?.enlilList ? Boolean(arrival) : null,
          estimatedArrival: arrival?.estimatedShockArrivalTime.toISOString() ?? null,
          source: source._id,
        };
      })
      .sort((a, b) => b.launchedAt.localeCompare(a.launchedAt));
    return { cache: [{ key: 'cmes', payload: cmes }] };
  },
};
