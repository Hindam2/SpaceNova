import { expect, test } from 'vitest';
import { as } from './helpers.js';

/* Records that keep the moment they were made, whatever changes around them later (task 13). */

const PROJECT =
  '/api/workspaces/pass-prediction-accuracy/projects/pass-prediction-accuracy-baseline-comparison';
const QUERY = {
  queryLabel: 'LEO payloads above 50 degrees inclination',
  queryJson: JSON.stringify({ orbitClass: 'LEO', type: 'payload', inclinationMin: 50 }),
};

test('a frozen dataset keeps its rows when the catalogue changes and the query runs again', async () => {
  const mohammed = as('mohammed-essam');
  const { body: frozen } = await mohammed.post(`${PROJECT}/datasets`, QUERY).expect(201);
  const path = `${PROJECT}/datasets/${frozen.data.id}`;
  const before = (await mohammed.get(path).expect(200)).body.data.dataset;
  expect(before.rows.map(({ name }) => name)).toContain('AQUA');

  await as('elena-vasquez')
    .patch('/api/admin/catalogue/27424-aqua', { name: 'AQUA (EOS PM-1)' })
    .expect(200);
  const { body: again } = await mohammed.post(`${PROJECT}/datasets`, QUERY).expect(201);
  expect(again.data.rows.map(({ name }) => name)).toContain('AQUA (EOS PM-1)');
  expect(again.data.checksum).not.toBe(before.checksum);

  expect((await mohammed.get(path).expect(200)).body.data.dataset).toEqual(before);
});

test("a plan keeps the thresholds it was saved with when its site's own change", async () => {
  const layla = as('layla-haddad');
  const [{ id }] = (await layla.get('/api/plans').expect(200)).body.data;
  const before = (await layla.get(`/api/plans/${id}`).expect(200)).body.data;

  const raised = before.thresholds.minElevationDeg + 7;
  await layla.patch(`/api/locations/${before.locationId}`, { minElevationDeg: raised }).expect(200);
  expect((await layla.get(`/api/plans/${id}`).expect(200)).body.data).toEqual(before);

  // And no route changes them.
  await layla.patch(`/api/plans/${id}`, { thresholds: { minElevationDeg: raised } }).expect(400);
});
