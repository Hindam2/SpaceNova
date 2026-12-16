import Joi from 'joi';

/** GET /api/engineering/decay, the query of engineering.decay() in src/api/engineering.js. */
export const decayQuery = Joi.object({
  q: Joi.string().trim().max(100).allow(''),
  status: Joi.array()
    .items(Joi.valid('stable', 'decaying', 'imminent'))
    .single()
    .default([]),
  sort: Joi.valid(
    'perigeeKm',
    'apogeeKm',
    'lifetimeDays',
    'altitudeLossKmPerDay',
    'name',
    'bstar',
  ).default('perigeeKm'),
  direction: Joi.valid('asc', 'desc').default('asc'),
  page: Joi.number().integer().min(1).default(1),
  pageSize: Joi.number().integer().min(1).max(100).default(20),
});
