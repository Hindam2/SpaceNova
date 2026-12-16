import Joi from 'joi';

const id = Joi.string().max(100);

/** POST /api/passes/predict, the query of passes.predict() in src/api/passes.js. */
export const predictBody = Joi.object({
  objectIds: Joi.array().items(id).min(1).max(100).required(),
  locationId: id,
  hours: Joi.number()
    .min(1)
    .max(24 * 30)
    .default(72),
  visibleOnly: Joi.boolean().default(false),
  minScore: Joi.number().min(0).max(1).default(0),
  thresholds: Joi.object({
    minElevationDeg: Joi.number().min(0).max(90),
    twilightThresholdDeg: Joi.number().min(-18).max(0),
    requireIllumination: Joi.boolean(),
  }).default({}),
});

/** GET /api/passes/:objectId?aos=&locationId= */
export const detailQuery = Joi.object({
  aos: Joi.date().iso().required(),
  locationId: id,
});

/** The fields of a predicted pass the success estimate reads. A screen sends what it already has. */
const passFields = Joi.object({
  id: Joi.string().max(200).required(),
  tca: Joi.date().iso().required(),
  maxElevation: Joi.number().min(-90).max(90).required(),
  azimuthTca: Joi.number().min(0).max(360).required(),
  durationSeconds: Joi.number().min(0).max(86400).required(),
  magnitude: Joi.number().allow(null),
  sunElevation: Joi.number().min(-90).max(90).required(),
  cloudCover: Joi.number().min(0).max(1).allow(null),
  freshness: Joi.object({ ageHours: Joi.number().allow(null) }).unknown(true),
}).unknown(true);

/** POST /api/ai/pass-success */
export const successBody = Joi.object({
  locationId: id,
  passes: Joi.array().items(passFields).min(1).max(200).required(),
});
