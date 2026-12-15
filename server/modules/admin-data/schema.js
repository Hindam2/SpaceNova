import Joi from 'joi';
import { paging } from '../../lib/query.js';

export const sourcePatch = Joi.object({ enabled: Joi.boolean().required() });

/** The search, sorting and paging of admin.catalogue() in src/api/admin.js. */
export const catalogueQuery = Joi.object({
  q: Joi.string().trim().max(100).allow(''),
  sort: Joi.valid('name', 'noradId', 'operator', 'country', 'status').default('name'),
  direction: Joi.valid('asc', 'desc').default('asc'),
  ...paging(15),
});

const text = (max) => Joi.string().trim().max(max).allow('', null);

/** What an Admin corrects on a record (SRS 5.11). Orbital elements only ever come from a provider. */
export const objectPatch = Joi.object({
  name: Joi.string().trim().min(1).max(80),
  operator: text(120),
  country: text(60),
  status: Joi.valid('active', 'inactive', 'decayed'),
  standardMagnitude: Joi.number().min(-30).max(30).allow(null),
}).min(1);
