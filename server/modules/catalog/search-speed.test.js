import { beforeAll, expect, test } from 'vitest';
import { api } from '../../test/helpers.js';
import { DataSource } from '../ingest/schema.js';
import { SpaceObject } from './schema.js';

/*
 * Catalog search on a catalog the size of the whole public one, about 30,000 objects in orbit:
 * every answer within 300 ms (completion plan, P2 task 8).
 */

const SIZE = 30_000;
const LIMIT_MS = 300;
const NAMES = ['STARLINK', 'COSMOS', 'ONEWEB', 'IRIDIUM', 'GPS', 'FENGYUN 1C DEB', 'SL-16 R/B'];
const CLASSES = ['LEO', 'LEO', 'LEO', 'MEO', 'GEO', 'HEO'];

/** A plausible object: names, numbers and orbits spread like the real catalog's. */
function object(i) {
  const noradId = 100_000 + i;
  const perigeeKm = 300 + ((i * 7919) % 36_000);
  return {
    _id: `${noradId}-object-${i}`,
    noradId,
    intlDes: `${1960 + (i % 66)}-${String(i % 999).padStart(3, '0')}A`,
    name: `${NAMES[i % NAMES.length]} ${i}`,
    category: ['communications', 'navigation', 'debris', 'science'][i % 4],
    categoryLabel: ['Communications', 'Navigation', 'Debris', 'Science'][i % 4],
    type: ['payload', 'debris', 'rocket-body'][i % 3],
    operator: i % 5 ? null : 'SpaceX',
    country: ['US', 'CIS', 'PRC', 'UK', null][i % 5],
    status: i % 3 ? 'active' : 'inactive',
    orbitClass: CLASSES[i % CLASSES.length],
    perigeeKm,
    apogeeKm: perigeeKm + (i % 500),
    inclination: (i * 37) % 180,
    periodMinutes: 90 + (i % 1300),
    standardMagnitude: (i % 100) / 10,
    elementSet: {
      id: `es-${noradId}`,
      noradId,
      epoch: new Date(Date.now() - (i % 72) * 3_600_000),
    },
    dataSource: 'celestrak-gp',
  };
}

beforeAll(async () => {
  await SpaceObject.insertMany(
    Array.from({ length: SIZE }, (_, i) => object(i)),
    { lean: true },
  );
  await DataSource.updateOne({ _id: 'celestrak-gp' }, { 'health.lastSuccessAt': new Date() });
}, 60_000);

const QUERIES = [
  '/api/objects',
  '/api/objects?q=starlink',
  '/api/objects?q=12345',
  '/api/objects?q=spacex&sort=perigeeKm&direction=desc',
  '/api/objects?orbitClass=GEO&type=payload&page=40',
  '/api/objects?sort=launchDate&page=1000',
  '/api/objects/suggest?q=cos&limit=24',
  '/api/objects/facets',
];

test.each(QUERIES)(`%s answers within ${LIMIT_MS} ms`, async (path) => {
  await api.get(path).expect(200);
  // The best of three, so one pause of the test machine does not count as the query's.
  const times = [];
  for (let run = 0; run < 3; run += 1) {
    const started = performance.now();
    await api.get(path).expect(200);
    times.push(performance.now() - started);
  }
  expect(Math.min(...times)).toBeLessThan(LIMIT_MS);
});
