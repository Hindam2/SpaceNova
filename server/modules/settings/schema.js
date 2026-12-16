import Joi from 'joi';

const within = (min, max) =>
  Joi.number()
    .min(min)
    .max(max)
    .required()
    .messages({ 'number.min': `Use ${min} to ${max}.`, 'number.max': `Use ${min} to ${max}.` });
const weight = within(0, 1);
// Cached data is kept for at most 7 days (SRS 6.6.3).
const cacheMinutes = within(1, 7 * 24 * 60);

/** The whole settings document. The ranges are the ones the sliders on the Platform settings screen offer. */
export const settingsSchema = Joi.object({
  minElevationDeg: within(0, 40),
  coarseStepSeconds: within(5, 120),
  refineToleranceSeconds: within(1, 30),
  propagationHorizonDays: within(1, 30),
  twilightThresholdDeg: within(-18, 0),
  requireIllumination: Joi.boolean().required(),
  applyHorizonMask: Joi.boolean().required(),
  freshness: Joi.object({
    freshHours: within(1, 720),
    usableHours: within(1, 720),
  }).custom((value, helpers) =>
    value.usableHours > value.freshHours ? value : helpers.error('freshness.order'),
  ),
  positionErrorKmPerDay: within(0, 100),
  positionErrorKmBase: within(0, 100),
  scoreWeights: Joi.object({
    elevation: weight,
    duration: weight,
    illumination: weight,
    sky: weight,
    freshness: weight,
  }).custom((value, helpers) =>
    Object.values(value).some((number) => number > 0) ? value : helpers.error('scoreWeights.zero'),
  ),
  // P4: the share of cloud from which a pass is labelled "Likely clouded out".
  cloudCoverThreshold: within(0, 1),
  turnaroundMinutes: within(0, 15),
  cacheTtlMinutes: Joi.object({
    elementSets: cacheMinutes,
    spaceWeather: cacheMinutes,
    launches: cacheMinutes,
    events: cacheMinutes,
  }),
  degradedModeLimitHours: within(1, 168),
})
  .prefs({ convert: false })
  .messages({
    'freshness.order': 'The usable band has to end after the fresh band.',
    'scoreWeights.zero': 'At least one weight has to be above zero.',
  });
