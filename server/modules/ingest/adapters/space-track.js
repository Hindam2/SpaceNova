/** Space-Track: the current general perturbation element sets of the objects already in the catalog. */

import Joi from 'joi';
import { checkTle, parseTle } from '../tle.js';
import { checkSchema, InvalidResponse } from '../validation.js';

const SCHEMA = Joi.array()
  .items(
    Joi.object({
      NORAD_CAT_ID: Joi.number().integer().required(),
      TLE_LINE1: Joi.string().required(),
      TLE_LINE2: Joi.string().required(),
    }),
  )
  .required();

export default {
  /** One request: the login form also takes the query, so no session cookie has to be kept. */
  async fetch(get, { source, noradIds }) {
    const { SPACETRACK_USER: identity, SPACETRACK_PASSWORD: password } = process.env;
    if (!identity || !password) {
      throw new Error(
        'Space-Track needs SPACETRACK_USER and SPACETRACK_PASSWORD in the server .env.',
      );
    }
    if (!noradIds.length) return [];
    const query = `${source.endpoint}/basicspacedata/query/class/gp/NORAD_CAT_ID/${noradIds.join(',')}/format/json`;
    return get(`${source.endpoint}/ajaxauth/login`, {
      method: 'POST',
      body: new URLSearchParams({ identity, password, query }),
    });
  },

  validate(raw) {
    const rows = checkSchema(SCHEMA, raw);
    const problems = rows.flatMap((row) =>
      checkTle(row.TLE_LINE1, row.TLE_LINE2).map((problem) => `${row.NORAD_CAT_ID}: ${problem}`),
    );
    if (problems.length) throw new InvalidResponse(problems);
    return rows;
  },

  /** Element sets only: Space-Track is asked about catalog objects, so it never adds one. */
  normalise(rows, { source, retrievedAt }) {
    return {
      elementSets: rows.map(({ TLE_LINE1: line1, TLE_LINE2: line2 }) => {
        const { intlDes, ...orbit } = parseTle(line1, line2);
        return {
          line1,
          line2,
          ...orbit,
          source: source._id,
          sourceLabel: source.name,
          retrievedAt,
        };
      }),
    };
  },
};
