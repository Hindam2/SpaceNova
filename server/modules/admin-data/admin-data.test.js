import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AuditEntry } from '../../lib/audit.js';
import { api } from '../../test/helpers.js';
import { SpaceObject } from '../catalog/schema.js';
import { sampleFetch, sampleGet } from '../ingest/samples/index.js';
import { CacheEntry, DataSource } from '../ingest/schema.js';
import { runSource } from '../ingest/service.js';

/* Data sources and catalogue records, run by an Admin (SRS 5.11). Each action is audited. */

const admin = (method, path) => api[method](path).set('X-Dev-User', 'omar-farouk');
const ISS = '25544-iss-zarya';
const audited = (targetRef) => AuditEntry.find({ targetRef }).sort({ at: 1 }).lean();

beforeEach(() => {
  vi.stubGlobal('fetch', sampleFetch());
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('data sources', () => {
  test('are for an Admin only', async () => {
    const observer = (method, path) => api[method](path).set('X-Dev-User', 'layla-haddad');
    await observer('patch', '/api/admin/sources/noaa-swpc').send({ enabled: false }).expect(403);
    await observer('post', '/api/admin/sources/noaa-swpc/run').expect(403);
    await api.post('/api/admin/sources/noaa-swpc/purge').expect(401);
  });

  test('a source switched off is not run, and switching is audited once', async () => {
    const off = () => admin('patch', '/api/admin/sources/noaa-swpc').send({ enabled: false });
    expect((await off().expect(200)).body.data).toMatchObject({ id: 'noaa-swpc', enabled: false });
    await off().expect(200);
    const { body } = await admin('post', '/api/admin/sources/noaa-swpc/run').expect(409);
    expect(body.error.code).toBe('disabled');

    await admin('patch', '/api/admin/sources/noaa-swpc').send({ enabled: true }).expect(200);
    expect((await audited('noaa-swpc')).map(({ action, detail }) => [action, detail])).toEqual([
      ['source.disable', 'NOAA SWPC switched off.'],
      ['source.enable', 'NOAA SWPC switched on.'],
    ]);
    await admin('patch', '/api/admin/sources/noaa-swpc').send({ enabled: 'yes' }).expect(400);
    await admin('patch', '/api/admin/sources/gone').send({ enabled: true }).expect(404);
  });

  test('run now fetches, stores and records it', async () => {
    const { body } = await admin('post', '/api/admin/sources/noaa-swpc/run').expect(200);
    expect(body.data).toMatchObject({ health: 'nominal', cacheAgeMinutes: 0 });
    expect((await audited('noaa-swpc')).at(-1)).toMatchObject({
      action: 'ingest.run',
      actorId: 'omar-farouk',
      detail: expect.stringMatching(/^Fetched from NOAA SWPC: \d+ records new or changed\.$/),
    });
  });

  test('a run that fails says why, and is audited too', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 400 }));
    const { body } = await admin('post', '/api/admin/sources/nasa-donki/run').expect(503);
    expect(body.error).toMatchObject({
      code: 'upstream_unavailable',
      message:
        'Fetching from NASA DONKI failed (https://api.nasa.gov/DONKI/CME answered 400.). What it stored before is still served.',
    });
    expect((await audited('nasa-donki')).at(-1).action).toBe('ingest.run');
    expect((await DataSource.findById('nasa-donki').lean()).health.status).toBe('offline');

    const onDemand = await admin('post', '/api/admin/sources/open-meteo/run').expect(409);
    expect(onDemand.body.error.code).toBe('on_demand');
  });

  test('purging removes the cache entries and makes the next run due', async () => {
    expect(await CacheEntry.countDocuments({ sourceId: 'noaa-swpc' })).toBe(2);
    await admin('post', '/api/admin/sources/noaa-swpc/purge').expect(200);

    expect(await CacheEntry.countDocuments({ sourceId: 'noaa-swpc' })).toBe(0);
    const { health } = await DataSource.findById('noaa-swpc').lean();
    expect(Date.now() - health.nextRunAt).toBeLessThan(5_000);
    expect((await audited('noaa-swpc')).at(-1).detail).toBe(
      'Removed 2 cache entries of NOAA SWPC. The next run fetches them again.',
    );
  });
});

describe('catalogue records', () => {
  const correct = (patch) => admin('patch', `/api/admin/catalogue/${ISS}`).send(patch);

  test('lists every record by name, designator, operator or number', async () => {
    const { body } = await admin('get', '/api/admin/catalogue?q=25544').expect(200);
    expect(body.data).toMatchObject({ total: 1, pageSize: 15, rows: [{ id: ISS }] });
    expect(body.meta).toMatchObject({ sourceLabel: 'Catalogue administration', kind: 'fixture' });
    const operators = await admin('get', '/api/admin/catalogue?q=roscosmos').expect(200);
    expect(operators.body.data.rows.map((row) => row.id)).toContain(ISS);
    await api.get('/api/admin/catalogue').set('X-Dev-User', 'layla-haddad').expect(403);
  });

  test('a correction is audited field by field, and a provider keeps to it', async () => {
    const { body } = await correct({
      name: 'International Space Station',
      operator: 'ISS partners',
      country: '',
      status: 'active',
      standardMagnitude: -2,
    }).expect(200);
    expect(body.data).toMatchObject({
      id: ISS,
      name: 'International Space Station',
      country: null,
      correctedFields: expect.arrayContaining(['name', 'operator', 'country']),
    });
    // Written in the same millisecond, so in no particular order.
    const details = (await audited(ISS)).map((entry) => entry.detail).sort();
    expect(details).toEqual([
      'Name changed from "ISS (ZARYA)" to "International Space Station".',
      'Operator changed from "NASA / Roscosmos / ESA / JAXA / CSA" to "ISS partners".',
      'Registry changed from "International" to nothing.',
      'Standard magnitude changed from "-1.8" to "-2".',
    ]);

    await runSource('celestrak-gp', { get: sampleGet() });
    expect(await SpaceObject.findById(ISS).lean()).toMatchObject({
      name: 'International Space Station',
      operator: 'ISS partners',
      dataSource: 'celestrak-gp',
    });
  });

  test('nothing changed is nothing audited, and a bad value is refused', async () => {
    await correct({ name: 'International Space Station' }).expect(200);
    expect(await AuditEntry.countDocuments({ targetRef: ISS })).toBe(4);
    await correct({ status: 'lost' }).expect(422);
    await correct({ name: '' }).expect(422);
    await correct({}).expect(422);
    await admin('patch', '/api/admin/catalogue/gone').send({ name: 'X' }).expect(404);
  });
});
