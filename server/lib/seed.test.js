import mongoose from 'mongoose';
import { expect, test } from 'vitest';
import { db } from '../../src/mock/db.js';
import { SOURCES } from '../modules/ingest/sources.js';
import { seedDatabase } from './seed.js';

const all = (name) => mongoose.connection.collection(name).find().toArray();

test('fills every collection of SRS C.3, and gives the same result when it runs again', async () => {
  const fixtures = db();
  const projects = fixtures.workspaces.flatMap((workspace) => workspace.projects);
  const total = (rows, list) => rows.reduce((sum, row) => sum + row[list].length, 0);

  const expected = {
    users: fixtures.users.length,
    auditlog: fixtures.auditLog.length,
    spaceobjects: fixtures.objects.length,
    elementsets: total(fixtures.objects, 'elementSetHistory'),
    launches: fixtures.launches.length,
    spaceweathersamples: fixtures.spaceWeather.kpSeries.filter((sample) => !sample.forecast).length,
    cloudforecasts: fixtures.cloudForecasts.size,
    // The real providers rather than the fixture rows.
    datasources: SOURCES.length,
    locations: fixtures.locations.length,
    plans: fixtures.plans.length,
    observations: fixtures.observations.length,
    workspaces: fixtures.workspaces.length,
    projects: projects.length,
    datasets: total(projects, 'datasets'),
    savedqueries: total(projects, 'savedQueries'),
    notes: total(projects, 'notes'),
    collaborators: total(fixtures.workspaces, 'collaborators'),
    groundstations: fixtures.stations.length,
    bookings: fixtures.bookings.length,
    vehicledesigns: fixtures.vehicleDesigns.length,
    sessions: 0,
    emailtokens: 0,
    settings: 0,
    provenancerecords: 0,
    cacheentries: 0,
    invitations: 0,
    assistantconversations: 0,
    assistantusage: 0,
  };
  expect(await seedDatabase()).toEqual(expected);
  expect(await seedDatabase()).toEqual(expected);
  for (const [name, count] of Object.entries(expected)) expect(await all(name)).toHaveLength(count);
});

test('keeps the fixture ids, so a seeded record opens under the same address', async () => {
  const [object] = await mongoose.connection.collection('spaceobjects').find().limit(1).toArray();
  expect(db().objects.map(({ id }) => id)).toContain(object._id);
  expect(object).not.toHaveProperty('id');
});

test('stores real dates and GeoJSON points', async () => {
  const [launch] = await all('launches');
  expect(launch.windowStart).toBeInstanceOf(Date);
  const [location] = await all('locations');
  const fixture = db().locations.find(({ id }) => id === location._id);
  expect(location.location).toEqual({
    type: 'Point',
    coordinates: [fixture.longitude, fixture.latitude],
  });
});

test('links every record to its owner or parent', async () => {
  const ids = Object.fromEntries(
    await Promise.all(
      [
        'users',
        'workspaces',
        'projects',
        'datasets',
        'spaceobjects',
        'locations',
        'groundstations',
      ].map(async (name) => [name, new Set((await all(name)).map(({ _id }) => _id))]),
    ),
  );
  for (const [name, field, parents] of [
    ['elementsets', 'objectId', 'spaceobjects'],
    ['cloudforecasts', 'locationId', 'locations'],
    ['locations', 'userId', 'users'],
    ['plans', 'userId', 'users'],
    ['plans', 'locationId', 'locations'],
    ['observations', 'userId', 'users'],
    ['workspaces', 'ownerId', 'users'],
    ['projects', 'workspaceId', 'workspaces'],
    ['datasets', 'projectId', 'projects'],
    ['savedqueries', 'projectId', 'projects'],
    ['notes', 'projectId', 'projects'],
    ['notes', 'authorId', 'users'],
    ['collaborators', 'workspaceId', 'workspaces'],
    ['collaborators', 'userId', 'users'],
    ['groundstations', 'ownerId', 'users'],
    ['bookings', 'stationId', 'groundstations'],
    ['vehicledesigns', 'ownerId', 'users'],
  ]) {
    const orphans = (await all(name)).filter((row) => !ids[parents].has(row[field]));
    expect(orphans, `${name}.${field}`).toEqual([]);
  }
});
