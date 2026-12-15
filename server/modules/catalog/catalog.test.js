import { expect, test } from 'vitest';
import { api } from '../../test/helpers.js';
import { sampleGet } from '../ingest/samples/index.js';
import { DataSource } from '../ingest/schema.js';
import { runSource } from '../ingest/service.js';

/* The catalog routes (SRS 5.3 and 5.4), first on the seed, then after a recorded Celestrak run. */

const ISS = '25544-iss-zarya';
// A seeded object that the recorded run does not deliver.
const STARLINK = '53012-starlink-4217';
const list = (query = '') => api.get(`/api/objects${query}`).expect(200);
const ids = ({ body }) => body.data.rows.map((object) => object.id);

test('before a provider has delivered, the catalog is the fixture and says so', async () => {
  const { body } = await list('?pageSize=5');
  expect(body.data).toMatchObject({ page: 1, pageSize: 5, total: 62, pages: 13, from: 1, to: 5 });
  expect(body.meta).toMatchObject({
    kind: 'fixture',
    fixtureNotice: expect.stringContaining('Nothing has come from Celestrak GP or Space-Track yet'),
  });
  expect(Object.keys(body.meta.facets)).toEqual([
    'category',
    'orbitClass',
    'country',
    'type',
    'status',
  ]);
  const names = body.data.rows.map((object) => object.name);
  expect(names).toEqual(names.toSorted((a, b) => a.localeCompare(b)));
  expect(body.data.rows[0].freshness).toMatchObject({ key: expect.any(String), usable: true });
});

test('filters, searches and sorts as the fixture module does', async () => {
  const { body } = await list('?orbitClass=LEO&orbitClass=MEO&sort=perigeeKm&direction=desc');
  const perigees = body.data.rows.map((object) => object.perigeeKm);
  expect(perigees).toEqual(perigees.toSorted((a, b) => b - a));
  expect(body.data.rows.every((object) => ['LEO', 'MEO'].includes(object.orbitClass))).toBe(true);

  expect(ids(await list('?q=zarya'))).toEqual([ISS]);
  expect(ids(await list('?q=2554'))).toContain(ISS);
  // By the start of the number: 2554, 25540 to 25549, 255400 to 255499 and so on.
  expect(ids(await list('?q=5544'))).not.toContain(ISS);
  expect(ids(await list('?q=a.b'))).toEqual([]);
  await api.get('/api/objects?sort=massKg').expect(422);
});

test('the history of element sets gives each the change from the one before', async () => {
  const { body } = await api.get(`/api/objects/${ISS}/element-sets`).expect(200);
  const { object, sets } = body.data;
  expect(object).toEqual({ id: ISS, name: 'ISS (ZARYA)', noradId: 25544 });
  expect(sets).toHaveLength(8);
  expect(sets[0].delta.meanMotion).toBeCloseTo(sets[0].meanMotion - sets[1].meanMotion, 12);
  expect(sets.at(-1).delta).toBeNull();
  expect(sets[0].epoch > sets[1].epoch).toBe(true);
});

test('after a provider has delivered, lists hold only what it delivered', async () => {
  await runSource('celestrak-gp', { get: sampleGet() });

  const page = await list('?pageSize=100');
  expect(page.body.meta).toMatchObject({ source: 'celestrak-gp', kind: 'provider', cached: false });
  expect(page.body.meta.fixtureNotice).toBeUndefined();
  expect(ids(page)).toContain(ISS);
  expect(ids(page)).not.toContain(STARLINK);
  expect(page.body.data.rows.every((object) => object.dataSource === 'celestrak-gp')).toBe(true);

  const suggest = (q) => api.get(`/api/objects/suggest?q=${q}`).expect(200);
  // The seeded Starlink is the only one, and the run did not deliver it.
  expect((await suggest('starlink')).body.data).toEqual([]);
  const { body } = await suggest('iridium');
  expect(body.data).toHaveLength(2);
  expect(body.data[0]).toEqual({
    id: expect.any(String),
    name: expect.stringMatching(/^IRIDIUM/),
    noradId: expect.any(Number),
    categoryLabel: 'Communications',
    orbitClass: 'LEO',
  });
});

test('an object that no provider delivered can still be opened, and says so', async () => {
  const { body } = await api.get(`/api/objects/${STARLINK}`).expect(200);
  expect(body.data).toMatchObject({ id: STARLINK, dataSource: 'fixture-catalogue' });
  expect(body.meta).toMatchObject({
    kind: 'fixture',
    fixtureNotice: expect.stringContaining('No provider has delivered this object'),
  });
  // A stored selection finds it as well.
  expect(ids(await list(`?objectIds=${STARLINK}&objectIds=${ISS}`)).sort()).toEqual(
    [STARLINK, ISS].sort(),
  );
});

test('an object, its history and its tracking record come from the run', async () => {
  const { body: iss } = await api.get(`/api/objects/${ISS}`).expect(200);
  expect(iss.meta.kind).toBe('provider');
  expect(iss.data.elementSet).toMatchObject({
    source: 'celestrak-gp',
    line1: expect.stringMatching(/^1 25544U/),
  });

  const { body: history } = await api.get(`/api/objects/${ISS}/element-sets`).expect(200);
  expect(history.data.sets).toEqual([
    expect.objectContaining({ id: expect.stringMatching(/^es-25544-/), delta: null }),
  ]);

  const path = `/api/tracking/element-sets?objectIds=${STARLINK}&objectIds=gone&objectIds=${ISS}`;
  const { body: tracked } = await api.get(path).expect(200);
  expect(tracked.data.map((row) => row.objectId)).toEqual([STARLINK, ISS]);
  expect(tracked.data[1]).toMatchObject({ noradId: 25544, elementSet: iss.data.elementSet });
  expect(tracked.meta).toMatchObject({ kind: 'provider', note: expect.any(String) });

  await api.get('/api/objects/gone').expect(404);
  await api.get('/api/objects/gone/element-sets').expect(404);
});

test('past its time to live the catalog carries a banner, and past the limit it is not served', async () => {
  const delivered = (hours) =>
    DataSource.updateOne(
      { _id: 'celestrak-gp' },
      { 'health.lastSuccessAt': new Date(Date.now() - hours * 3_600_000) },
    );
  await delivered(7);
  const { body } = await list();
  expect(body.meta).toMatchObject({
    degraded: true,
    cached: true,
    degradedReason: expect.stringContaining('Celestrak GP has sent nothing new for 7 hours'),
  });

  await delivered(49);
  const { body: gone } = await api.get('/api/objects').expect(503);
  expect(gone.error.code).toBe('data_unavailable');
  await api.get(`/api/objects/${ISS}`).expect(503);
  // The names still answer a picker.
  await api.get('/api/objects/suggest?q=iss').expect(200);
  await api.get('/api/objects/facets').expect(200);
});
