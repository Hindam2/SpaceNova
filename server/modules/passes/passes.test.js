import { afterEach, describe, expect, test, vi } from 'vitest';
import { api } from '../../test/helpers.js';

/* Pass prediction on the server (P4), against the seeded catalog, locations and plans. */

const OBSERVER = 'layla-haddad';
const ISS = '25544-iss-zarya';
const GOES = '51850-goes-18';
const as = (request, user = OBSERVER) => request.set('X-Dev-User', user);
const predict = (body, user) => as(api.post('/api/passes/predict').send(body), user);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('POST /api/passes/predict', () => {
  test('predicts the passes over the default location, with the thresholds used', async () => {
    const { body } = await predict({ objectIds: [ISS, '48274-css-tianhe'], hours: 48 }).expect(200);
    expect(body.meta).toMatchObject({ source: 'engine', kind: 'computed' });
    expect(body.meta.thresholds).toMatchObject({
      minElevationDeg: expect.any(Number),
      twilightThresholdDeg: -12,
    });
    expect(body.data.location.id).toBe('cairo-rooftop');
    expect(body.data.passes.length).toBeGreaterThan(0);
    const [pass] = body.data.passes;
    expect(pass).toMatchObject({
      objectId: expect.any(String),
      locationId: 'cairo-rooftop',
      visibility: expect.any(Object),
    });
    expect(body.data.counts.shown).toBe(body.data.passes.length);
    // Every test is offline, so the cloud forecast cannot be had and the score says so.
    expect(body.meta.degraded).toBe(true);
  });

  test('lists a geostationary satellite as always up instead of leaving it out', async () => {
    const { body } = await predict({ objectIds: [GOES], hours: 24 }).expect(200);
    expect(body.data.passes).toEqual([]);
    expect(body.data.alwaysUp).toEqual([expect.objectContaining({ objectId: GOES })]);
  });

  test('uses another of the person’s locations, and refuses someone else’s', async () => {
    const { body } = await predict({
      objectIds: [ISS],
      locationId: 'fayoum-desert-site',
      hours: 24,
    }).expect(200);
    expect(body.data.location.id).toBe('fayoum-desert-site');
    await predict({ objectIds: [ISS], locationId: 'fayoum-desert-site' }, 'nadia-petrova').expect(
      404,
    );
  });

  test('says when the person has no location yet', async () => {
    const { body } = await predict({ objectIds: [ISS] }, 'nadia-petrova').expect(422);
    expect(body.error.code).toBe('no_location');
  });

  test('needs a signed-in person and a valid request', async () => {
    await api
      .post('/api/passes/predict')
      .send({ objectIds: [ISS] })
      .expect(401);
    await predict({ objectIds: [] }).expect(422);
    await predict({ objectIds: [ISS], hours: 0 }).expect(422);
  });
});

describe('GET /api/passes/:objectId', () => {
  test('gives the pass nearest the asked time, with its track', async () => {
    const { body } = await predict({ objectIds: [ISS], hours: 48 }).expect(200);
    const pass = body.data.passes.at(-1);
    const { body: detail } = await as(
      api.get(`/api/passes/${ISS}`).query({ aos: pass.aos }),
    ).expect(200);
    // Searched again from a different start, the edges can land a second apart (within the A.4 tolerance).
    expect(Math.abs(Date.parse(detail.data.pass.aos) - Date.parse(pass.aos))).toBeLessThanOrEqual(
      2000,
    );
    expect(detail.data.pass.objectId).toBe(ISS);
    expect(detail.data.track).toHaveLength(73);
    expect(detail.data.object.id).toBe(ISS);
  });

  test('404 for an unknown object, a pass that is gone, and 400 without a time', async () => {
    await as(api.get('/api/passes/no-such-object').query({ aos: new Date().toISOString() })).expect(
      404,
    );
    const gone = new Date(Date.now() - 30 * 86400000).toISOString();
    const { body } = await as(api.get(`/api/passes/${ISS}`).query({ aos: gone })).expect(404);
    expect(body.error.code).toBe('expired');
    await as(api.get(`/api/passes/${ISS}`)).expect(400);
  });
});

describe('GET /api/plans/:id/windows', () => {
  test('computes the windows of a saved plan with its conflicts', async () => {
    const { body } = await as(api.get('/api/plans/tonight-from-the-rooftop/windows')).expect(200);
    expect(body.data.plan.id).toBe('tonight-from-the-rooftop');
    expect(body.data.counts.kept).toBe(body.data.windows.length);
    expect(body.data.counts.dropped).toBe(body.data.conflicts.length);
    expect(body.meta.turnaroundMinutes).toBe(2);
  });

  test('a plan is private to its owner', async () => {
    await as(api.get('/api/plans/tonight-from-the-rooftop/windows'), 'mohammed-essam').expect(404);
    await as(api.get('/api/plans/no-such-plan/windows')).expect(404);
  });
});

describe('POST /api/ai/pass-success', () => {
  const pass = {
    id: 'p1',
    tca: '2026-12-20T17:40:00Z',
    maxElevation: 55,
    azimuthTca: 190,
    durationSeconds: 400,
    magnitude: -2.5,
    sunElevation: -15,
    cloudCover: 0.2,
    freshness: { ageHours: 20 },
  };
  const ask = (body) => as(api.post('/api/ai/pass-success').send(body));

  test('passes the features to the model service and labels its answer as an estimate', async () => {
    vi.stubEnv('ML_URL', 'http://ml.test');
    const fetch = vi.fn(async () =>
      Response.json({
        modelVersion: 'pass-success-test',
        probabilities: [0.72],
        experimental: true,
        realLogCount: 26,
      }),
    );
    vi.stubGlobal('fetch', fetch);

    const { body } = await ask({ passes: [pass] }).expect(200);
    expect(body.meta).toMatchObject({ kind: 'estimated', modelVersion: 'pass-success-test' });
    expect(body.data).toMatchObject({
      available: true,
      label: 'AI estimate',
      experimental: true,
      estimates: [{ passId: 'p1', probability: 0.72 }],
    });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('http://ml.test/v1/pass-success');
    const sent = JSON.parse(init.body);
    expect(sent.features).toContain('moonSeparation');
    // Bortle class 7.2 comes from the stored Cairo rooftop location.
    expect(sent.rows[0][sent.features.indexOf('bortleClass')]).toBe(7.2);
  });

  test('hides the figure when the service is down, instead of failing the screen', async () => {
    vi.stubEnv('ML_URL', 'http://ml.test');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('down');
      }),
    );
    const { body } = await ask({ passes: [pass] }).expect(200);
    expect(body.data).toMatchObject({ available: false, estimates: [] });
    expect(body.meta.degraded).toBe(true);
  });

  test('refuses a pass without its features', async () => {
    await ask({ passes: [{ id: 'p1' }] }).expect(400);
  });
});
