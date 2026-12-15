import mongoose from 'mongoose';
import { expect, test, vi } from 'vitest';
import { as } from './helpers.js';

/* Deleting an account removes the person's records in every P3 module (task 11). */

const count = (collection, filter) =>
  mongoose.connection.collection(collection).countDocuments(filter);

/** Delete the account, and check no collection still holds the person's records. */
async function deleteAccount(id) {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await as(id).delete('/api/me').expect(200);
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
}

test("an observer's locations, plans and log go", async () => {
  const userId = 'layla-haddad';
  const collections = ['locations', 'plans', 'observations'];
  for (const name of collections) expect(await count(name, { userId })).toBeGreaterThan(0);
  await deleteAccount(userId);
  for (const name of collections) expect(await count(name, { userId })).toBe(0);
});

test("a researcher's workspaces, memberships, notes and invitations go, not others' datasets", async () => {
  const hana = as('hana-suzuki');
  const project =
    '/api/workspaces/pass-prediction-accuracy/projects/pass-prediction-accuracy-baseline-comparison';
  await hana
    .post(`${project}/notes`, { title: 'Residual check', body: 'The residuals stay small.' })
    .expect(201);
  await hana
    .post(`${project}/datasets`, { queryLabel: 'LEO payloads', queryJson: '{"orbitClass":"LEO"}' })
    .expect(201);
  await as('tomas-lindqvist')
    .post('/api/workspaces/low-perigee-decay-survey/collaborators', {
      email: 'hana.suzuki@example.org',
    })
    .expect(201);
  const study = { projectId: /^amateur-band-doppler-study/ };
  expect(await count('datasets', study)).toBeGreaterThan(0);

  await deleteAccount('hana-suzuki');
  expect(await count('workspaces', { _id: 'amateur-band-doppler-study' })).toBe(0);
  for (const name of ['projects', 'datasets', 'notes']) expect(await count(name, study)).toBe(0);
  expect(await count('collaborators', { workspaceId: 'amateur-band-doppler-study' })).toBe(0);
  expect(await count('collaborators', { userId: 'hana-suzuki' })).toBe(0);
  expect(await count('notes', { authorId: 'hana-suzuki' })).toBe(0);
  expect(await count('invitations', { email: 'hana.suzuki@example.org' })).toBe(0);

  // What she froze in Mohammed's workspace is his sealed record.
  expect(await count('datasets', { frozenBy: 'Hana Suzuki' })).toBe(1);
  const { body } = await as('mohammed-essam').get('/api/workspaces/pass-prediction-accuracy');
  expect(body.data.collaborators.map(({ userId }) => userId)).toEqual(['amara-nwosu']);
});

test("an engineer's stations, bookings and designs go, and nobody else's", async () => {
  await as('nadia-petrova')
    .post('/api/stations/cairo-rooftop-uhf/bookings', {
      objectId: '25544-iss-zarya',
      startsAt: '2026-12-20T18:00:00Z',
    })
    .expect(201);
  const cairo = await count('bookings', { stationId: 'cairo-rooftop-uhf' });

  await deleteAccount('nadia-petrova');
  expect(await count('groundstations', { ownerId: 'nadia-petrova' })).toBe(0);
  expect(await count('bookings', { stationId: 'alexandria-coastal-s-band' })).toBe(0);
  expect(await count('bookings', { requestedById: 'nadia-petrova' })).toBe(0);
  expect(await count('bookings', { stationId: 'cairo-rooftop-uhf' })).toBe(cairo - 1);
  expect(await count('vehicledesigns', { ownerId: 'nadia-petrova' })).toBe(0);
  expect(await count('groundstations', {})).toBe(5);
});
