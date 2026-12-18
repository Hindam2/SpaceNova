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

/** NORAD numbers per request: about 1,200 characters of address, well under the servers' limits. */
const BATCH = 200;

export default {
  /**
   * Log in, ask, log out. Space-Track no longer takes the query in the login form ("Single
   * command deprecated"), so the login's session cookie is sent with the query.
   */
  async fetch(get, { source, noradIds }) {
    const { SPACETRACK_USER: identity, SPACETRACK_PASSWORD: password } = process.env;
    if (!identity || !password) {
      throw new Error(
        'Space-Track needs SPACETRACK_USER and SPACETRACK_PASSWORD in the server .env.',
      );
    }
    if (!noradIds.length) return [];
    const login = await get(`${source.endpoint}/ajaxauth/login`, {
      method: 'POST',
      body: new URLSearchParams({ identity, password }),
      as: 'session',
    });
    if (!login.cookie || /"Login"\s*:\s*"Failed"/.test(login.text)) {
      throw new Error(
        'Space-Track refused the login: check SPACETRACK_USER (the account email) and SPACETRACK_PASSWORD.',
      );
    }
    const headers = { Cookie: login.cookie };
    try {
      // The catalog grows to thousands of objects, and one address with all their numbers is
      // refused as too long (414), so they are asked for in batches.
      const rows = [];
      for (let i = 0; i < noradIds.length; i += BATCH) {
        const batch = noradIds.slice(i, i + BATCH).join(',');
        rows.push(
          ...(await get(
            `${source.endpoint}/basicspacedata/query/class/gp/NORAD_CAT_ID/${batch}/format/json`,
            { headers },
          )),
        );
      }
      // One element set per object, should a batch answer an object twice.
      return [...new Map(rows.map((row) => [row.NORAD_CAT_ID, row])).values()];
    } finally {
      // Ends the session at Space-Track; a failed logout does not spoil the answer.
      await get(`${source.endpoint}/ajaxauth/logout`, { headers, as: 'text' }).catch(() => {});
    }
  },

  validate(raw) {
    const rows = checkSchema(SCHEMA, raw);
    const problems = rows.flatMap((row) =>
      checkTle(row.TLE_LINE1, row.TLE_LINE2).map((problem) => `${row.NORAD_CAT_ID}: ${problem}`),
    );
    if (problems.length) throw new InvalidResponse(problems);
    return rows;
  },

  /**
   * Element sets, plus the country and launch date the catalog leaves empty. Space-Track is asked
   * about catalog objects, so it never adds one; the store fills only fields nobody has set.
   */
  normalise(rows, { source, retrievedAt }) {
    return {
      objectDetails: rows.map((row) => ({
        noradId: Number(row.NORAD_CAT_ID),
        country: row.COUNTRY_CODE || null,
        launchDate: row.LAUNCH_DATE || null,
      })),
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
