import { expect, test } from 'vitest';
import { as } from '../../test/helpers.js';
import { Location } from './schema.js';

/* Observer locations (SRS 5.5): each person's own sites, one of them the default. */

const layla = as('layla-haddad');
const chen = as('chen-wei');

test('each person sees only their own locations, the default first', async () => {
  const { body } = await layla.get('/api/locations').expect(200);
  const [first, ...rest] = body.data;
  expect(first).toMatchObject({
    id: 'cairo-rooftop',
    isDefault: true,
    latitude: 30.0444,
    longitude: 31.2357,
    altitudeM: 23,
    timezone: 'Africa/Cairo',
  });
  expect(first.horizonMask).toHaveLength(36);
  expect(first).not.toHaveProperty('userId');
  expect(rest.map(({ name }) => name)).toEqual(
    rest.map(({ name }) => name).toSorted((a, b) => a.localeCompare(b)),
  );
  expect(body.meta).toMatchObject({ kind: 'user', sourceLabel: 'Saved observer locations' });

  expect((await chen.get('/api/locations').expect(200)).body.data).toEqual([]);
  await as(null).get('/api/locations').expect(401);
});

test("the first location is the default, and the form's text is read as numbers", async () => {
  const { body } = await chen
    .post('/api/locations', {
      name: 'Balcony',
      place: '',
      latitude: '30.1',
      longitude: '31.3',
      altitudeM: '12',
      bortleClass: '6.5',
      minElevationDeg: '',
      notes: '',
    })
    .expect(201);
  expect(body.data).toMatchObject({
    name: 'Balcony',
    latitude: 30.1,
    longitude: 31.3,
    altitudeM: 12,
    bortleClass: 6.5,
    minElevationDeg: 10,
    isDefault: true,
    timezone: 'UTC',
  });
  expect(body.data.id).toMatch(/^balcony-/);
  expect(body.data.horizonMask).toEqual(new Array(36).fill(0));

  const { body: second } = await chen
    .post('/api/locations', { name: 'Park', latitude: 30, longitude: 31 })
    .expect(201);
  expect(second.data.isDefault).toBe(false);
});

test('a wrong value gets its message under the field', async () => {
  const { body } = await chen
    .post('/api/locations', {
      name: 'R',
      latitude: '',
      longitude: '200',
      bortleClass: '12',
      timezone: 'Mars/Olympus',
    })
    .expect(422);
  expect(body.error.fields).toEqual({
    name: 'Give the location a name.',
    latitude: 'Latitude is between -90 and 90.',
    longitude: 'Longitude is between -180 and 180.',
    bortleClass: 'The Bortle class is between 1 and 9.',
    timezone: 'Choose a time zone such as Africa/Cairo.',
  });

  // The edit form sends Number(''), which is null by the time it is JSON.
  const { body: edit } = await layla
    .patch('/api/locations/cairo-rooftop', { latitude: null })
    .expect(422);
  expect(edit.error.fields).toEqual({ latitude: 'Latitude is between -90 and 90.' });
  await layla.patch('/api/locations/cairo-rooftop', { horizonMask: [1, 2] }).expect(422);
});

test('a new default takes over, and a moved site keeps what was not changed', async () => {
  await layla.patch('/api/locations/saint-catherine-highland', { isDefault: true }).expect(200);
  const { body } = await layla.get('/api/locations');
  expect(body.data.filter((site) => site.isDefault).map(({ id }) => id)).toEqual([
    'saint-catherine-highland',
  ]);
  expect(body.data[0].id).toBe('saint-catherine-highland');

  const { body: moved } = await layla
    .patch('/api/locations/cairo-rooftop', { latitude: 30.05, horizonMask: new Array(36).fill(3) })
    .expect(200);
  expect(moved.data).toMatchObject({ latitude: 30.05, longitude: 31.2357, isDefault: false });
  expect(moved.data.horizonMask).toEqual(new Array(36).fill(3));
});

test("someone else's location is not found, the last one stays, and the default passes on", async () => {
  await chen.patch('/api/locations/cairo-rooftop', { name: 'Mine now' }).expect(404);
  await chen.delete('/api/locations/cairo-rooftop').expect(404);

  await layla.delete('/api/locations/saint-catherine-highland').expect(200);
  const { body } = await layla.get('/api/locations');
  expect(body.data[0]).toMatchObject({ id: 'alexandria-seafront', isDefault: true });

  const daniel = as('daniel-okafor');
  const { body: home } = await daniel
    .post('/api/locations', { name: 'Home', latitude: 1, longitude: 1 })
    .expect(201);
  const { body: kept } = await daniel.delete(`/api/locations/${home.data.id}`).expect(409);
  expect(kept.error.message).toBe('Keep at least one observer location.');
});

test('a site is a GeoJSON point that a 2dsphere query finds', async () => {
  await Location.init();
  const near = await Location.find({
    location: {
      $near: {
        $geometry: { type: 'Point', coordinates: [31.24, 30.04] },
        $maxDistance: 20_000,
      },
    },
  }).lean();
  // Nearest first.
  expect(near[0]._id).toBe('cairo-rooftop');
});
