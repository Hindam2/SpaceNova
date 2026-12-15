import { expect, test } from 'vitest';
import { as } from '../../test/helpers.js';

/* Observation plans (SRS 5.5): saved with the thresholds in force, reopened, renamed, deleted. */

const layla = as('layla-haddad');
const chen = as('chen-wei');
const ISS = '25544-iss-zarya';

test('each person lists only their own plans, newest first, with the name of the site', async () => {
  const { body } = await layla.get('/api/plans').expect(200);
  expect(body.data.map(({ id }) => id)).toEqual([
    'fayoum-weekend',
    'amateur-radio-session',
    'decay-study-week-6',
    'tonight-from-the-rooftop',
  ]);
  expect(body.data[0]).toMatchObject({
    locationId: 'fayoum-desert-site',
    locationName: 'Fayoum desert site',
    spanDays: 3,
    minScore: expect.any(Number),
    visibleOnly: expect.any(Boolean),
    thresholds: { minElevationDeg: 10, twilightThresholdDeg: -12, propagationHorizonDays: 10 },
  });
  expect(body.data[0]).not.toHaveProperty('userId');
  expect(body.meta).toMatchObject({ kind: 'user', sourceLabel: 'Saved observation plans' });

  expect((await chen.get('/api/plans').expect(200)).body.data).toEqual([]);
  await as(null).get('/api/plans').expect(401);
});

test('a saved plan keeps the thresholds it was saved with, and reopens as it was', async () => {
  const { body: site } = await chen
    .post('/api/locations', { name: 'Roof', latitude: 30, longitude: 31, minElevationDeg: 15 })
    .expect(201);
  const { body } = await chen
    .post('/api/plans', {
      name: 'ISS this week',
      locationId: site.data.id,
      objectIds: [ISS],
      spanDays: 3,
      minScore: 40,
      visibleOnly: false,
      notes: 'Bring the tripod.',
    })
    .expect(201);
  const plan = body.data;
  expect(plan).toMatchObject({
    name: 'ISS this week',
    locationName: 'Roof',
    objectIds: [ISS],
    spanDays: 3,
    minScore: 40,
    visibleOnly: false,
    status: 'draft',
    // The site's own minimum elevation, and the platform's other thresholds.
    thresholds: {
      minElevationDeg: 15,
      twilightThresholdDeg: -12,
      propagationHorizonDays: 10,
      minScore: 40,
      visibleOnly: false,
    },
  });
  expect(Date.parse(plan.endsAt) - Date.parse(plan.startsAt)).toBe(3 * 86_400_000);

  await as('omar-farouk').patch('/api/admin/settings', { twilightThresholdDeg: -18 }).expect(200);
  expect((await chen.get(`/api/plans/${plan.id}`).expect(200)).body.data).toEqual(plan);
});

test('a plan needs a name, one of your own sites and objects from the catalogue', async () => {
  const { body } = await chen
    .post('/api/plans', { name: 'X', locationId: 'cairo-rooftop', objectIds: [ISS] })
    .expect(422);
  expect(body.error.fields).toEqual({ name: 'Give the plan a name.' });

  const { body: empty } = await chen
    .post('/api/plans', { name: 'Empty', locationId: 'cairo-rooftop', objectIds: [] })
    .expect(422);
  expect(empty.error.fields).toEqual({ objectIds: 'Choose at least one object to watch.' });

  const { body: rules } = await chen
    .post('/api/plans', {
      name: 'Not mine',
      locationId: 'cairo-rooftop',
      objectIds: [ISS, 'no-such-object'],
      spanDays: 11,
    })
    .expect(422);
  expect(rules.error.fields).toEqual({
    locationId: 'Choose an observer location.',
    objectIds: 'Choose objects from the catalogue.',
    spanDays: 'A plan covers at most 10 days, as far as orbits are propagated.',
  });
});

test('only its owner renames or deletes a plan, and what it watches stays', async () => {
  const { body } = await layla
    .patch('/api/plans/fayoum-weekend', { name: 'Fayoum, long weekend' })
    .expect(200);
  expect(body.data).toMatchObject({
    name: 'Fayoum, long weekend',
    locationName: 'Fayoum desert site',
  });
  await layla.patch('/api/plans/fayoum-weekend', { objectIds: [ISS] }).expect(400);

  await chen.get('/api/plans/fayoum-weekend').expect(404);
  await chen.patch('/api/plans/fayoum-weekend', { name: 'Mine now' }).expect(404);
  await chen.delete('/api/plans/fayoum-weekend').expect(404);

  await layla.delete('/api/plans/amateur-radio-session').expect(200);
  await layla.get('/api/plans/amateur-radio-session').expect(404);
});

test('a site that saved plans use cannot be deleted', async () => {
  const { body } = await layla.delete('/api/locations/fayoum-desert-site').expect(409);
  expect(body.error).toMatchObject({
    code: 'in_use',
    message: '2 saved plans use this location. Delete them first.',
  });
  // The rooftop kept one plan once the radio session was deleted.
  const { body: one } = await layla.delete('/api/locations/cairo-rooftop').expect(409);
  expect(one.error.message).toBe('A saved plan uses this location. Delete the plan first.');
});
