import { expect, test } from 'vitest';
import { db } from '../../../src/mock/db.js';
import { as } from '../../test/helpers.js';
import { Booking } from './schema.js';

/* Ground stations and bookings (SRS 5.8), with the conflict rule of A.9. */

const nadia = as('nadia-petrova'); // owns Alexandria Coastal S-band
const pavel = as('pavel-novak'); // an Engineer who owns no station yet
const CAIRO = '/api/stations/cairo-rooftop-uhf'; // the seeded conflict
const ALEXANDRIA = '/api/stations/alexandria-coastal-s-band';
const MINUTE = 60_000;

const byId = (rows) => rows.toSorted((a, b) => a.id.localeCompare(b.id));
const statuses = async (path) =>
  Object.fromEntries(
    (await nadia.get(path).expect(200)).body.data.bookings.map(({ id, status }) => [id, status]),
  );

test('every Engineer sees the station register as the fixture lists it', async () => {
  const { stations, bookings } = db();
  const { body } = await nadia.get('/api/stations').expect(200);
  expect(byId(body.data)).toEqual(
    byId(stations).map((station) => {
      const here = bookings.filter(({ stationId }) => stationId === station.id);
      return {
        ...station,
        bookingCount: here.length,
        conflictCount: here.filter(({ status }) => status === 'conflict').length,
      };
    }),
  );
  expect(body.meta).toMatchObject({ sourceLabel: 'Ground station register' });

  await as('layla-haddad').get('/api/stations').expect(403);
  await as('omar-farouk').get('/api/stations').expect(403);
  await as(null).get('/api/stations').expect(401);
});

test('the seeded conflict shows on both bookings, and cancelling one clears it', async () => {
  const { stations, bookings } = db();
  const { body } = await nadia.get(CAIRO).expect(200);
  expect(body.data).toEqual({
    station: stations.find(({ id }) => id === 'cairo-rooftop-uhf'),
    bookings: bookings.filter(({ stationId }) => stationId === 'cairo-rooftop-uhf'),
  });
  expect(Object.values(await statuses(CAIRO)).filter((status) => status === 'conflict')).toEqual([
    'conflict',
    'conflict',
  ]);

  await pavel.delete('/api/bookings/bk-cairo-rooftop-uhf-overlap').expect(200);
  await pavel.delete('/api/bookings/bk-cairo-rooftop-uhf-overlap').expect(404);
  expect(await statuses(CAIRO)).toMatchObject({ 'bk-cairo-rooftop-uhf-0': 'booked' });
  const { body: list } = await nadia.get('/api/stations').expect(200);
  expect(list.data.find(({ id }) => id === 'cairo-rooftop-uhf').conflictCount).toBe(0);
});

test("the station's turnaround gap and minimum elevation decide what conflicts", async () => {
  const { body } = await nadia.get(ALEXANDRIA).expect(200);
  const [first] = body.data.bookings;
  expect(body.data.station).toMatchObject({ turnaroundMinutes: 2, minElevationDeg: 5 });

  // Five minutes after the first pass ends: clear of a 2 minute gap.
  const { body: booked } = await pavel
    .post(`${ALEXANDRIA}/bookings`, {
      objectId: '25544-iss-zarya',
      startsAt: new Date(Date.parse(first.endsAt) + 5 * MINUTE).toISOString(),
      durationMinutes: '8',
      maxElevationDeg: '6',
    })
    .expect(201);
  expect(booked.data).toMatchObject({
    stationName: 'Alexandria Coastal S-band',
    objectName: 'ISS (ZARYA)',
    noradId: 25544,
    durationMinutes: 8,
    maxElevationDeg: 6,
    band: 'S',
    purpose: 'Telemetry downlink',
    status: 'tentative',
    requestedBy: 'Pavel Novak',
  });
  expect(Date.parse(booked.data.endsAt) - Date.parse(booked.data.startsAt)).toBe(8 * MINUTE);

  // A 10 minute gap takes both passes in.
  await nadia.patch(ALEXANDRIA, { turnaroundMinutes: 10 }).expect(200);
  expect(await statuses(ALEXANDRIA)).toMatchObject({
    [first.id]: 'conflict',
    [booked.data.id]: 'conflict',
  });

  // Above 6 degrees the new pass is not tasked, so the first is clear again.
  const { body: raised } = await nadia.patch(ALEXANDRIA, { minElevationDeg: '7' }).expect(200);
  expect(raised.data).toMatchObject({ minElevationDeg: 7, turnaroundMinutes: 10 });
  expect(await statuses(ALEXANDRIA)).toMatchObject({
    [first.id]: first.status,
    [booked.data.id]: 'below-minimum',
  });
});

test('a booking or a configuration that breaks a rule says which', async () => {
  const { body } = await pavel
    .post(`${ALEXANDRIA}/bookings`, {
      objectId: 'no-such-object',
      startsAt: '2026-12-20T18:00:00Z',
      band: 'UHF',
    })
    .expect(422);
  expect(body.error.fields).toEqual({
    objectId: 'Choose an object from the catalogue.',
    band: 'This station receives S.',
  });
  const { body: long } = await pavel
    .post(`${ALEXANDRIA}/bookings`, {
      objectId: '25544-iss-zarya',
      startsAt: '2026-12-20T18:00:00Z',
      durationMinutes: 500,
    })
    .expect(422);
  expect(long.error.fields).toEqual({ durationMinutes: 'A booking lasts 1 to 120 minutes.' });
  await pavel
    .post('/api/stations/nowhere/bookings', {
      objectId: '25544-iss-zarya',
      startsAt: '2026-12-20T18:00:00Z',
    })
    .expect(404);

  const { body: config } = await nadia
    .patch(ALEXANDRIA, { turnaroundMinutes: 16, minElevationDeg: 50, horizonMask: [1, 2] })
    .expect(422);
  expect(config.error.fields).toEqual({
    turnaroundMinutes: 'The turnaround gap is between 0 and 15 minutes.',
    minElevationDeg: 'The minimum elevation is between 0 and 45 degrees.',
    horizonMask: 'The horizon mask has 36 values, one for every 10 degrees.',
  });
  await nadia.patch(ALEXANDRIA, { name: 'Renamed' }).expect(400);
  await nadia.patch('/api/stations/nowhere', { turnaroundMinutes: 3 }).expect(404);
});

test('an Engineer adds a station, and only its owner deletes it with its bookings', async () => {
  const { body } = await pavel
    .post('/api/stations', {
      name: 'Brno Rooftop',
      place: 'Brno, Czechia',
      latitude: '49.19',
      longitude: '16.61',
      bands: ['UHF', 'VHF'],
      antenna: 'Turnstile with a low-noise amplifier',
    })
    .expect(201);
  const station = body.data;
  expect(station).toMatchObject({
    name: 'Brno Rooftop',
    location: 'Brno, Czechia',
    latitude: 49.19,
    longitude: 16.61,
    altitudeM: 0,
    bands: ['UHF', 'VHF'],
    ownerId: 'pavel-novak',
    ownerName: 'Pavel Novak',
    minElevationDeg: 10,
    turnaroundMinutes: 2,
    horizonMask: Array(36).fill(0),
    health: 'unknown',
  });

  const { body: bad } = await pavel
    .post('/api/stations', { name: 'X', latitude: 95, longitude: 0, bands: [], antenna: 'Dish' })
    .expect(422);
  expect(bad.error.fields).toEqual({
    name: 'Give the station a name.',
    latitude: 'Latitude is between -90 and 90.',
    bands: 'Choose at least one band.',
  });

  const path = `/api/stations/${station.id}`;
  await pavel
    .post(`${path}/bookings`, { objectId: '25544-iss-zarya', startsAt: '2026-12-20T18:00:00Z' })
    .expect(201);
  const { body: forbidden } = await nadia.delete(path).expect(403);
  expect(forbidden.error.message).toBe('Only the owner of a station can delete it.');
  await pavel.delete(path).expect(200);
  await pavel.get(path).expect(404);
  expect(await Booking.countDocuments({ stationId: station.id })).toBe(0);
});
