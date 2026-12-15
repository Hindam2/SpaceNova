import { expect, test } from 'vitest';
import { as } from './helpers.js';

/* Rule A.9 at a ground station, at its edges (task 13). Each test books on stations of its own. */

const pavel = as('pavel-novak');
const START = Date.parse('2027-01-10T20:00:00Z');
const at = (minutes) => new Date(START + minutes * 60_000).toISOString();

async function station(turnaroundMinutes) {
  const { body } = await pavel
    .post('/api/stations', {
      name: `Gap of ${turnaroundMinutes} minutes`,
      latitude: 50,
      longitude: 14,
      bands: ['UHF'],
      antenna: 'Crossed Yagi pair',
      turnaroundMinutes,
    })
    .expect(201);
  return body.data.id;
}

/** A ten-minute pass, starting this many minutes after START. */
async function book(stationId, minutes) {
  const { body } = await pavel
    .post(`/api/stations/${stationId}/bookings`, {
      objectId: '25544-iss-zarya',
      startsAt: at(minutes),
      durationMinutes: 10,
    })
    .expect(201);
  return body.data.id;
}

async function statuses(stationId) {
  const { body } = await pavel.get(`/api/stations/${stationId}`).expect(200);
  return Object.fromEntries(body.data.bookings.map(({ id, status }) => [id, status]));
}

test('a pass one whole gap after the last is clear, and one a minute sooner is not', async () => {
  const id = await station(5);
  const first = await book(id, 0);
  const second = await book(id, 15);
  expect(await statuses(id)).toEqual({ [first]: 'tentative', [second]: 'tentative' });

  const third = await book(id, 29);
  expect(await statuses(id)).toEqual({
    [first]: 'tentative',
    [second]: 'conflict',
    [third]: 'conflict',
  });
});

test('with no gap, passes back to back are clear', async () => {
  const id = await station(0);
  const first = await book(id, 0);
  const second = await book(id, 10);
  expect(await statuses(id)).toEqual({ [first]: 'tentative', [second]: 'tentative' });
});

test('a chain marks every link, and cancelling the middle one clears both ends', async () => {
  const id = await station(2);
  const first = await book(id, 0);
  const middle = await book(id, 8);
  const last = await book(id, 16);
  expect(await statuses(id)).toEqual({
    [first]: 'conflict',
    [middle]: 'conflict',
    [last]: 'conflict',
  });

  await pavel.delete(`/api/bookings/${middle}`).expect(200);
  expect(await statuses(id)).toEqual({ [first]: 'tentative', [last]: 'tentative' });
  const { body } = await pavel.get('/api/stations').expect(200);
  expect(body.data.find((s) => s.id === id)).toMatchObject({ bookingCount: 2, conflictCount: 0 });
});

test('passes at the same time at two stations do not conflict', async () => {
  const one = await station(3);
  const two = await station(3);
  const here = await book(one, 0);
  const there = await book(two, 0);
  expect(await statuses(one)).toEqual({ [here]: 'tentative' });
  expect(await statuses(two)).toEqual({ [there]: 'tentative' });
});
