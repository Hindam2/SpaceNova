import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { api } from '../../test/helpers.js';
import { CacheEntry, DataSource } from '../ingest/schema.js';

/* The sky at a place, and its cloud forecast fetched when asked for. */

const FORECAST = readFileSync(
  new URL('../ingest/samples/open-meteo/forecast.json', import.meta.url),
  'utf8',
);
const hoursAgo = (hours) => new Date(Date.now() - hours * 3_600_000);
const forecast = (place) =>
  api.get(`/api/cloud-forecast?${place}`).set('X-Dev-User', 'layla-haddad');

afterEach(() => {
  vi.unstubAllGlobals();
});

test('the sky at a place is computed for anybody', async () => {
  const { body } = await api.get('/api/sky?lat=30.04&lon=31.24&alt=23').expect(200);
  expect(body.meta).toMatchObject({ source: 'engine', kind: 'computed' });
  const sky = body.data;
  expect(sky).toMatchObject({
    location: { latitude: 30.04, longitude: 31.24, altitudeM: 23 },
    threshold: -12,
    condition: expect.any(Object),
    moon: expect.any(Object),
  });
  expect(sky.dark).toBe(sky.sunElevation <= sky.threshold);
  expect(sky.nextChangeAt > new Date().toISOString()).toBe(true);

  await api.get('/api/sky?lat=91&lon=0').expect(422);
  await api.get('/api/sky?lon=0').expect(400);
});

test('the cloud forecast of a place is fetched once, then kept', async () => {
  const fetch = vi.fn(async () => new Response(FORECAST));
  vi.stubGlobal('fetch', fetch);
  await api.get('/api/cloud-forecast?lat=30&lon=31.2').expect(401);

  const { body } = await forecast('lat=30.04&lon=31.24').expect(200);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][0]).toContain('latitude=30.0&longitude=31.2&hourly=cloud_cover');
  expect(body.meta).toMatchObject({ source: 'open-meteo', kind: 'provider', cached: false });
  // 168 hours, every third of them.
  expect(body.data.points).toHaveLength(56);
  expect(body.data.points[0]).toEqual({
    t: expect.stringMatching(/T00:00:00.000Z$/),
    cover: expect.any(Number),
    available: true,
  });
  expect(body.data.horizonAt).toMatch(/T23:00:00.000Z$/);

  // Within a tenth of a degree it is the same place, and the forecast is still fresh.
  await forecast('lat=30.01&lon=31.19').expect(200);
  expect(fetch).toHaveBeenCalledOnce();
});

test('when the provider may not be asked, a stored forecast comes with a banner', async () => {
  await DataSource.updateOne({ _id: 'open-meteo' }, { enabled: false });
  await CacheEntry.updateOne(
    { _id: 'open-meteo:30.0,31.2' },
    { retrievedAt: hoursAgo(3), expiresAt: hoursAgo(2) },
  );

  const { body } = await forecast('lat=30.04&lon=31.24').expect(200);
  expect(body.meta).toMatchObject({
    degraded: true,
    cached: true,
    degradedReason: expect.stringContaining('Open-Meteo has sent nothing new for 3 hours'),
  });
  const { body: none } = await forecast('lat=51.5&lon=-0.1').expect(503);
  expect(none.error.code).toBe('data_unavailable');
});
