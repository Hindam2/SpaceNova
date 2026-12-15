/** Celestrak GP: the element sets of the catalog groups, in the two-line format. */

import { CATEGORY_LABELS } from '../../../../src/mock/seed-objects.js';
import { checkTle, parseTle } from '../tle.js';
import { InvalidResponse } from '../validation.js';

/** The group behind each catalog category. An object in two groups takes the first one's category. */
export const GROUPS = {
  stations: 'station',
  resource: 'earth-observation',
  weather: 'weather',
  gnss: 'navigation',
  geo: 'communications',
  'iridium-NEXT': 'communications',
  science: 'science',
  engineering: 'technology',
  amateur: 'amateur',
  visual: 'rocket-body',
  'cosmos-2251-debris': 'debris',
};

/** The vehicles that visit a station share its group. */
const VISITING = /PROGRESS|SOYUZ|DRAGON|CYGNUS|TIANZHOU|SHENZHOU|SZ-|HTV|STARLINER/;
const ROCKET_BODY = /\bR\/B\b/;

function typeOf(name, category) {
  if (category === 'station') return 'station';
  if (ROCKET_BODY.test(name)) return 'rocket-body';
  return /\bDEB\b/.test(name) ? 'debris' : 'payload';
}

/** Three lines per object: the name, then the two lines of the element set. */
function entries(group, text) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  const problems =
    lines.length && lines.length % 3 === 0 ? [] : [`${group}: not three lines per object`];
  const found = [];
  for (let i = 0; i + 2 < lines.length; i += 3) {
    const [name, line1, line2] = [lines[i].trim(), lines[i + 1].trimEnd(), lines[i + 2].trimEnd()];
    problems.push(...checkTle(line1, line2).map((problem) => `${group}, ${name}: ${problem}`));
    found.push({ name, line1, line2 });
  }
  if (problems.length) throw new InvalidResponse(problems);
  return found;
}

export default {
  async fetch(get, { source }) {
    const raw = {};
    for (const group of Object.keys(GROUPS)) {
      raw[group] = await get(`${source.endpoint}?GROUP=${group}&FORMAT=tle`, { as: 'text' });
    }
    return raw;
  },

  validate(raw) {
    return Object.fromEntries(
      Object.keys(GROUPS).map((group) => [group, entries(group, raw[group] ?? '')]),
    );
  },

  normalise(groups, { source, retrievedAt }) {
    const objects = new Map();
    const elementSets = [];
    for (const [group, groupCategory] of Object.entries(GROUPS)) {
      for (const { name, line1, line2 } of groups[group]) {
        // "visual" is the brightest objects; only its rocket bodies are missing from the other groups.
        if (group === 'visual' && !ROCKET_BODY.test(name)) continue;
        const { noradId, intlDes, ...orbit } = parseTle(line1, line2);
        if (objects.has(noradId)) continue;

        const category = group === 'stations' && VISITING.test(name) ? 'crew' : groupCategory;
        const type = typeOf(name, category);
        objects.set(noradId, {
          noradId,
          name,
          intlDes,
          category,
          categoryLabel: CATEGORY_LABELS[category],
          type,
          status: type === 'rocket-body' || category === 'debris' ? 'inactive' : 'active',
        });
        elementSets.push({
          noradId,
          line1,
          line2,
          ...orbit,
          source: source._id,
          sourceLabel: source.name,
          retrievedAt,
        });
      }
    }
    return { objects: [...objects.values()], elementSets };
  },
};
