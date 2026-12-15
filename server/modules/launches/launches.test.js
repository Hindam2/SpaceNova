import { expect, test } from 'vitest';
import { api } from '../../test/helpers.js';
import { sampleGet } from '../ingest/samples/index.js';
import { runSource } from '../ingest/service.js';

/* The launch routes (SRS 5.6), first on the seed, then after a recorded Launch Library run. */

const list = (query = '') => api.get(`/api/launches${query}`).expect(200);
const isSorted = (values, order) => values.every((v, i) => i === 0 || order(values[i - 1], v) <= 0);

test('before Launch Library has delivered, the schedule is the fixture and says so', async () => {
  const { body } = await list('?pageSize=5');
  expect(body.data).toMatchObject({ page: 1, pageSize: 5, total: 32, pages: 7 });
  expect(body.meta).toMatchObject({ kind: 'fixture', fixtureNotice: expect.any(String) });
  expect(body.meta.providers).toEqual(body.meta.providers.toSorted());
  expect(body.meta.statuses.length).toBeGreaterThan(1);
  expect(body.data.rows[0]).toMatchObject({
    id: expect.any(String),
    windowOpen: expect.any(String),
    statusKey: expect.any(String),
    upcoming: expect.any(Boolean),
    source: 'fixture',
  });
  expect(
    isSorted(
      body.data.rows.map((launch) => launch.net),
      (a, b) => a.localeCompare(b),
    ),
  ).toBe(true);
});

test('filters by what is still to come, by status and by provider', async () => {
  const now = new Date().toISOString();
  const coming = (await list('?upcoming=true&pageSize=100')).body.data.rows;
  expect(coming.length).toBeGreaterThan(0);
  expect(coming.every((launch) => launch.upcoming && launch.net >= now)).toBe(true);

  const { body } = await list('?upcoming=false&statusKey=success&sort=net&direction=desc');
  const done = body.data.rows;
  expect(done.every((launch) => !launch.upcoming && launch.statusKey === 'success')).toBe(true);
  expect(
    isSorted(
      done.map((launch) => launch.net),
      (a, b) => b.localeCompare(a),
    ),
  ).toBe(true);

  const [provider] = coming.map((launch) => launch.provider);
  const theirs = (await list(`?provider=${encodeURIComponent(provider)}`)).body.data.rows;
  expect(theirs.every((launch) => launch.provider === provider)).toBe(true);
  await api.get('/api/launches?sort=payloadMassKg').expect(422);
});

test('a recorded run replaces the fixture schedule', async () => {
  await runSource('launch-library', { get: sampleGet() });

  const { body } = await list('?pageSize=100');
  expect(body.meta).toMatchObject({ source: 'launch-library', kind: 'provider', cached: false });
  expect(body.meta.fixtureNotice).toBeUndefined();
  expect(body.data.total).toBe(3);
  expect(body.data.rows.every((launch) => launch.source === 'launch-library')).toBe(true);

  const [first] = body.data.rows;
  const { body: one } = await api.get(`/api/launches/${first.id}`).expect(200);
  expect(one.data).toEqual({ launch: first });
  await api.get('/api/launches/gone').expect(404);

  const { body: next } = await api.get('/api/launches/next?count=2').expect(200);
  expect(next.data.length).toBeLessThanOrEqual(2);
  expect(next.data.every((launch) => launch.upcoming)).toBe(true);
});
