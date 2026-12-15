import { expect, test } from 'vitest';
import { db } from '../../../src/mock/db.js';
import { as } from '../../test/helpers.js';
import { AuditEntry } from '../../lib/audit.js';
import { Observation } from './schema.js';

/* The observation log (SRS 5.5): each person's own entries, filtered and summed up. */

const layla = as('layla-haddad');
const chen = as('chen-wei');
const ISS = '25544-iss-zarya';
const log = (query = '') => layla.get(`/api/observations${query}`).expect(200);

test("the log holds the person's own entries, newest first, with figures for all of it", async () => {
  const seeded = db().observations;
  const { body } = await log('?pageSize=5');
  expect(body.data).toMatchObject({ page: 1, pageSize: 5, total: seeded.length });
  const times = body.data.rows.map(({ observedAt }) => observedAt);
  expect(times).toEqual(times.toSorted().reverse());

  const [entry] = body.data.rows;
  const fixture = seeded.find(({ id }) => id === entry.id);
  expect(entry).toEqual(fixture);

  const observed = seeded.filter(({ outcome }) => outcome === 'observed');
  const errors = observed
    .map(({ acquisitionErrorSeconds }) => acquisitionErrorSeconds)
    .filter((error) => error !== null);
  expect(body.data.stats).toMatchObject({
    total: seeded.length,
    observed: observed.length,
    successRate: observed.length / seeded.length,
  });
  expect(body.data.stats.meanAbsoluteAcquisitionErrorSeconds).toBeCloseTo(
    errors.reduce((sum, error) => sum + Math.abs(error), 0) / errors.length,
    9,
  );
  expect(body.meta).toMatchObject({ kind: 'user', sourceLabel: 'Observation log' });

  const { body: empty } = await chen.get('/api/observations').expect(200);
  expect(empty.data).toMatchObject({ total: 0, rows: [] });
  expect(empty.data.stats).toEqual({
    total: 0,
    observed: 0,
    successRate: 0,
    meanAbsoluteAcquisitionErrorSeconds: null,
  });
  await as(null).get('/api/observations').expect(401);
});

test('it filters, searches and sorts as the fixture module does', async () => {
  const seeded = db().observations;
  const bad = await log('?outcome=missed&outcome=clouded-out&pageSize=100');
  expect(bad.body.data.total).toBe(
    seeded.filter(({ outcome }) => ['missed', 'clouded-out'].includes(outcome)).length,
  );
  expect(bad.body.data.rows.every(({ outcome }) => outcome !== 'observed')).toBe(true);

  const found = await log('?q=binoculars&pageSize=100');
  expect(found.body.data.rows.map(({ id }) => id).sort()).toEqual(
    seeded
      .filter((entry) =>
        ['objectName', 'locationName', 'notes', 'equipment'].some((key) =>
          entry[key]?.toLowerCase().includes('binoculars'),
        ),
      )
      .map(({ id }) => id)
      .sort(),
  );

  const byName = await log('?sort=objectName&direction=asc&pageSize=100');
  const names = byName.body.data.rows.map(({ objectName }) => objectName);
  expect(names).toEqual(names.toSorted());

  const here = await log('?locationId=fayoum-desert-site&pageSize=100');
  expect(
    here.body.data.rows.every(({ locationName }) => locationName === 'Fayoum desert site'),
  ).toBe(true);
  await layla.get('/api/observations?sort=userId').expect(422);
});

test('an entry keeps the object, the site and the element-set age of the moment it was logged', async () => {
  const { body: roof } = await chen
    .post('/api/locations', { name: 'Roof', latitude: 30, longitude: 31 })
    .expect(201);
  const observedAt = new Date(Date.now() - 3_600_000).toISOString();
  const { body } = await chen
    .post('/api/observations', {
      objectId: ISS,
      locationId: roof.data.id,
      observedAt,
      outcome: 'observed',
      predictedMaxElevation: '45',
      observedMaxElevation: '',
      acquisitionErrorSeconds: '-2.5',
      reportedMagnitude: '',
      cloudCover: '0.2',
      seeing: 'good',
      equipment: 'Naked eye',
      notes: 'Bright and steady.',
    })
    .expect(201);
  expect(body.data).toMatchObject({
    objectId: ISS,
    objectName: 'ISS (ZARYA)',
    noradId: 25544,
    locationName: 'Roof',
    observedAt,
    outcomeLabel: 'Observed',
    outcomeTone: 'good',
    predictedMaxElevation: 45,
    observedMaxElevation: null,
    acquisitionErrorSeconds: -2.5,
    reportedMagnitude: null,
    cloudCover: 0.2,
    hasImage: false,
  });
  expect(body.data.elementSetAgeHours).toBeGreaterThanOrEqual(0);

  // The site is renamed, then deleted, and the entry still says where it was made.
  await chen.patch(`/api/locations/${roof.data.id}`, { name: 'Old roof' }).expect(200);
  await chen.post('/api/locations', { name: 'New roof', latitude: 30, longitude: 31 }).expect(201);
  await chen.delete(`/api/locations/${roof.data.id}`).expect(200);
  const { body: after } = await chen.get('/api/observations').expect(200);
  expect(after.data.rows[0]).toMatchObject({ id: body.data.id, locationName: 'Roof' });
  expect(after.data.stats).toMatchObject({ total: 1, observed: 1 });
  expect(after.data.stats.meanAbsoluteAcquisitionErrorSeconds).toBe(2.5);
});

test('a wrong entry says which field is wrong', async () => {
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
  const { body } = await chen
    .post('/api/observations', {
      objectId: 'no-such-object',
      locationId: 'cairo-rooftop',
      observedAt: tomorrow,
    })
    .expect(422);
  expect(body.error.fields).toEqual({
    objectId: 'Choose an object from the catalogue.',
    locationId: 'Choose an observer location.',
    observedAt: 'An observation cannot be in the future.',
  });

  const { body: typed } = await chen
    .post('/api/observations', { objectId: ISS, cloudCover: '2', observedMaxElevation: '95' })
    .expect(422);
  expect(typed.error.fields).toEqual({
    cloudCover: 'Cloud cover is a fraction between 0 and 1.',
    observedMaxElevation: 'An elevation is between 0 and 90 degrees.',
  });

  const { body: nowhere } = await as('daniel-okafor')
    .post('/api/observations', { objectId: ISS })
    .expect(422);
  expect(nowhere.error.fields).toEqual({ locationId: 'Save an observer location first.' });
});

test('only its owner deletes an entry', async () => {
  await chen.delete('/api/observations/obs-8').expect(404);
  await layla.delete('/api/observations/obs-8').expect(200);
  await layla.delete('/api/observations/obs-8').expect(404);
});

test('an administrator exports every log entry with nothing that names a person', async () => {
  const { headers, text } = await as('omar-farouk')
    .get('/api/admin/observations/export')
    .expect(200);
  expect(headers['content-type']).toBe('text/csv; charset=utf-8');
  expect(headers['content-disposition']).toBe('attachment; filename=observations-anonymised.csv');

  const [header, ...lines] = text.split('\r\n');
  expect(header).toBe(
    'observedAt,objectId,objectName,noradId,outcome,predictedMaxElevation,observedMaxElevation,' +
      'acquisitionErrorSeconds,estimatedMagnitude,magnitude,cloudCover,seeing,elementSetAgeHours,' +
      'latitude,longitude',
  );
  const entries = await Observation.find().lean();
  expect(lines).toHaveLength(entries.length);
  for (const line of lines) expect(line).toMatch(/,-?\d+,-?\d+$/);
  for (const { _id, userId, locationId, site, equipment, notes } of entries) {
    for (const personal of [_id, userId, locationId, site.name, equipment, notes].filter(Boolean))
      expect(text).not.toContain(personal);
  }

  const entry = await AuditEntry.findOne({ action: 'observations.export' }).lean();
  expect(entry).toMatchObject({ actorId: 'omar-farouk', targetRef: 'observations' });
  await as('layla-haddad').get('/api/admin/observations/export').expect(403);
  await as(null).get('/api/admin/observations/export').expect(401);
});

test('a time without a zone is UTC, as the form says', async () => {
  const { body } = await layla
    .post('/api/observations', { objectId: ISS, observedAt: '2026-12-01T10:30' })
    .expect(201);
  expect(body.data.observedAt).toBe('2026-12-01T10:30:00.000Z');
  const { body: wrong } = await layla
    .post('/api/observations', { objectId: ISS, observedAt: 'yesterday' })
    .expect(422);
  expect(wrong.error.fields).toEqual({ observedAt: 'Enter when it was, as a date and a time.' });
});
