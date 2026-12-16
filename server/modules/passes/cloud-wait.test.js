import { afterEach, expect, test, vi } from 'vitest';

vi.mock('../sky/service.js', () => ({ cloudForecast: vi.fn() }));

const { cloudForecast } = await import('../sky/service.js');
const { cloudPoints } = await import('./data.js');

/* A prediction never waits long for the cloud forecast (P2 retries Open-Meteo for seconds). */

const CAIRO = { latitude: 30.04, longitude: 31.24 };
const forecast = {
  data: { points: [{ time: '2026-12-16T20:00:00Z', cloudCover: 0.2 }] },
  meta: { source: 'open-meteo' },
};

afterEach(() => vi.clearAllMocks());

test('uses the forecast when it comes in time', async () => {
  cloudForecast.mockResolvedValue(forecast);
  expect(await cloudPoints(CAIRO, 200)).toEqual({
    points: forecast.data.points,
    meta: forecast.meta,
  });
});

test('scores without it when it is slow, instead of holding the prediction', async () => {
  cloudForecast.mockReturnValue(
    new Promise((resolve) => setTimeout(() => resolve(forecast), 5000)),
  );
  const started = Date.now();
  expect(await cloudPoints(CAIRO, 50)).toBeNull();
  expect(Date.now() - started).toBeLessThan(1000);
});

test('scores without it when it cannot be had', async () => {
  cloudForecast.mockRejectedValue(new Error('Open-Meteo has no forecast for this place'));
  expect(await cloudPoints(CAIRO, 200)).toBeNull();
});
