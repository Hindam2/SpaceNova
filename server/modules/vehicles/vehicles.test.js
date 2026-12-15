import { expect, test } from 'vitest';
import { engineering } from '../../../src/api/engineering.js';
import { db } from '../../../src/mock/db.js';
import { as } from '../../test/helpers.js';

/* Launch vehicle designs (SRS 5.8): each Engineer's own, analysed on the server. */

const nadia = as('nadia-petrova'); // owns the three seeded designs
const pavel = as('pavel-novak');
const json = (value) => JSON.parse(JSON.stringify(value));
const unslotted = (stack) => stack.map(({ componentId, count }) => ({ componentId, count }));
const { stack: UPPER } = db().vehicleDesigns.find(({ id }) => id === 'hydrolox-upper');

test('an Engineer finds their designs and the component library as the fixture serves them', async () => {
  const { body } = await nadia.get('/api/vehicles').expect(200);
  expect(body.data).toEqual(json((await engineering.vehicles.list()).data));
  expect(body.meta).toMatchObject({ sourceLabel: 'Saved vehicle designs' });

  const library = await engineering.vehicles.components();
  const { body: served } = await nadia.get('/api/vehicles/components').expect(200);
  expect(served.data).toEqual(json(library.data));
  const { source, sourceLabel, note } = library.meta;
  expect(served.meta).toMatchObject({ source, sourceLabel, note, kind: 'fixture' });

  const fixture = (await engineering.vehicles.get('two-stage-kerolox')).data;
  const { body: one } = await nadia.get('/api/vehicles/two-stage-kerolox').expect(200);
  expect(one.data.design).toEqual(
    json({ ...fixture.design, stack: unslotted(fixture.design.stack) }),
  );
  expect(one.data.analysis.totalDeltaVMs).toBe(fixture.analysis.totalDeltaVMs);
  expect(one.data.parts.map(({ id, count }) => [id, count])).toEqual(
    fixture.parts.map(({ id, count }) => [id, count]),
  );
  expect(one.meta).toMatchObject({
    sourceLabel: 'Computed by the staging analysis',
    kind: 'computed',
  });

  await as('layla-haddad').get('/api/vehicles').expect(403);
  await as('omar-farouk').get('/api/vehicles/components').expect(403);
  await as(null).get('/api/vehicles').expect(401);
});

test("another Engineer's designs are not found", async () => {
  expect((await pavel.get('/api/vehicles').expect(200)).body.data).toEqual([]);
  await pavel.get('/api/vehicles/two-stage-kerolox').expect(404);
  await pavel.put('/api/vehicles/two-stage-kerolox', { name: 'Taken', stack: UPPER }).expect(404);
  const { body } = await pavel.delete('/api/vehicles/two-stage-kerolox').expect(404);
  expect(body.error.message).toBe('Design not found.');
  expect((await nadia.get('/api/vehicles').expect(200)).body.data).toHaveLength(3);
});

test('an Engineer saves a design, changes it and deletes it', async () => {
  const { body } = await pavel
    .post('/api/vehicles', { name: '  Upper stage study ', notes: 'A copy.', stack: UPPER })
    .expect(201);
  const design = body.data;
  expect(design).toEqual({
    id: expect.stringMatching(/^upper-stage-study-[0-9a-f]{8}$/),
    name: 'Upper stage study',
    notes: 'A copy.',
    stack: unslotted(UPPER),
    createdAt: design.updatedAt,
    updatedAt: expect.any(String),
  });
  await pavel.post('/api/vehicles', { name: 'Second study', stack: UPPER }).expect(201);

  // A change moves the design to the top of the list.
  const path = `/api/vehicles/${design.id}`;
  const stack = [{ ...UPPER[0], count: 2 }, ...UPPER.slice(1)];
  const { body: changed } = await pavel.put(path, { name: 'Upper stage, two', stack }).expect(200);
  expect(changed.data).toMatchObject({ id: design.id, notes: '', stack: unslotted(stack) });
  expect(Date.parse(changed.data.updatedAt)).toBeGreaterThan(Date.parse(design.createdAt));
  const { body: list } = await pavel.get('/api/vehicles').expect(200);
  expect(list.data.map(({ name, partCount }) => [name, partCount])).toEqual([
    ['Upper stage, two', UPPER.length],
    ['Second study', UPPER.length],
  ]);

  await pavel.delete(path).expect(200);
  await pavel.get(path).expect(404);
});

test('a design that breaks a rule says which, in the message the builder shows', async () => {
  const { body } = await pavel.post('/api/vehicles', { name: 'X', stack: UPPER }).expect(422);
  expect(body.error).toMatchObject({
    message: 'Give the design a name.',
    fields: { name: 'Give the design a name.' },
  });
  const { body: empty } = await pavel
    .post('/api/vehicles', { name: 'Empty', stack: [] })
    .expect(422);
  expect(empty.error.message).toBe('A design needs at least one component.');
  const { body: parts } = await pavel
    .post('/api/vehicles', {
      name: 'Odd parts',
      stack: [{ componentId: 'warp-core' }, { componentId: 'merlin-1d', count: 41 }],
    })
    .expect(422);
  expect(parts.error.fields).toEqual({
    'stack.0.componentId': 'Choose components from the library.',
    'stack.1.count': 'A component stands for 1 to 40 identical units.',
  });
  await pavel.post('/api/vehicles', { name: 'No stack' }).expect(400);
});
