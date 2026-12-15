import { afterEach, expect, test, vi } from 'vitest';
import { kpBand, xrayClass } from '../../../src/mock/weather.js';
import { api } from '../../test/helpers.js';
import { sampleGet } from '../ingest/samples/index.js';
import { DataSource } from '../ingest/schema.js';
import { runSource } from '../ingest/service.js';

/* The space weather summary, first on the seed, then after a recorded NOAA run. */

const RECORDED = new Date('2026-12-15T16:40:00Z');
afterEach(() => vi.useRealTimers());

test('before NOAA has delivered, the summary is the newest fixture sample', async () => {
  const { body } = await api.get('/api/space-weather').expect(200);
  expect(body.meta).toMatchObject({ kind: 'fixture', fixtureNotice: expect.any(String) });
  expect(body.data).toMatchObject({
    kp: expect.any(Number),
    kpBand: { key: expect.any(String) },
    xrayClass: { letter: expect.any(String) },
    auroraProbability: null,
    latestFlare: null,
    nextOutlook: null,
  });
});

test('after a recorded run it gives the newest observed values', async () => {
  // Which Kp rows are already past depends on the time, so the recording is read as of its own.
  vi.useFakeTimers({ toFake: ['Date'], now: RECORDED });
  await runSource('noaa-swpc', { get: sampleGet() });
  const { body } = await api.get('/api/space-weather').expect(200);

  expect(body.meta).toMatchObject({ source: 'noaa-swpc', kind: 'provider', cached: false });
  expect(body.data).toEqual({
    updatedAt: '2026-12-15T16:39:00.000Z',
    kp: 2.33,
    kpBand: kpBand(2.33),
    solarWindSpeedKms: 422,
    bzNt: 5,
    xrayClass: xrayClass(4.4993541337134957e-7),
    f107: 98,
    auroraProbability: null,
    latestFlare: expect.objectContaining({ class: 'B5.5', beganAt: '2026-12-15T04:56:00.000Z' }),
    nextOutlook: expect.objectContaining({ maxKp: 2.67 }),
  });
});

test('past the degraded-mode limit it is not served', async () => {
  await DataSource.updateOne(
    { _id: 'noaa-swpc' },
    { 'health.lastSuccessAt': new Date(Date.now() - 49 * 3_600_000) },
  );
  const { body } = await api.get('/api/space-weather').expect(503);
  expect(body.error.message).toBe(
    'NOAA SWPC has sent nothing for more than 48 hours, so its old data is no longer shown.',
  );
});
