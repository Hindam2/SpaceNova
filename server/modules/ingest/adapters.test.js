import { describe, expect, test, vi } from 'vitest';
import { tleChecksum } from '../../../src/engine/tle.js';
import { ADAPTERS } from './adapters/index.js';
import { httpGet } from './http.js';
import { sampleGet } from './samples/index.js';
import { SOURCES } from './sources.js';
import { InvalidResponse } from './validation.js';

/* Each adapter turns its recorded sample into records in the shapes of SRS C.3. */

const RECORDED = new Date('2026-12-15T16:40:00Z');

/** Fetch, validate and normalise one source the way an ingestion run does. */
async function run(sourceId, extra = {}, get = sampleGet()) {
  const adapter = ADAPTERS[sourceId];
  const context = {
    source: SOURCES.find((source) => source._id === sourceId),
    retrievedAt: RECORDED,
    ...extra,
  };
  return adapter.normalise(adapter.validate(await adapter.fetch(get, context)), context);
}

test('every source has an adapter with the same three steps', () => {
  for (const source of SOURCES) {
    expect(Object.keys(ADAPTERS[source._id]).sort()).toEqual(['fetch', 'normalise', 'validate']);
  }
});

describe('Celestrak', () => {
  test('gives objects and their element sets', async () => {
    const { objects, elementSets } = await run('celestrak-gp');
    const iss = objects.find((object) => object.noradId === 25544);
    expect(iss).toEqual({
      noradId: 25544,
      name: 'ISS (ZARYA)',
      intlDes: '1998-067A',
      category: 'station',
      categoryLabel: 'Space station',
      type: 'station',
      status: 'active',
    });

    const set = elementSets.find((one) => one.noradId === 25544);
    expect(set).toMatchObject({
      line1: '1 25544U 98067A   26349.38640789  .00005131  00000+0  98215-4 0  9997',
      line2: '2 25544  51.6314 123.2927 0007080 131.1337 229.0264 15.49881569599848',
      source: 'celestrak-gp',
      sourceLabel: 'Celestrak GP',
      retrievedAt: RECORDED,
      inclination: 51.6314,
      raan: 123.2927,
      eccentricity: 0.000708,
      argPerigee: 131.1337,
      meanAnomaly: 229.0264,
      meanMotion: 15.49881569,
      revNumber: 59984,
      elsetNumber: 999,
      bstar: 0.98215e-4,
    });
    expect(set.epoch.toISOString()).toMatch(/^2026-12-15T09:16:25\./);
    expect(set.perigeeKm).toBeGreaterThan(400);
    expect(set.apogeeKm).toBeLessThan(430);
    expect(new Set(elementSets.map((one) => one.noradId)).size).toBe(objects.length);
  });

  test('takes the category from the first group that lists an object', async () => {
    const { objects } = await run('celestrak-gp');
    const byName = (name) => objects.find((object) => object.name === name);
    // The ISS is in "amateur" too, Meteosat-11 in "geo".
    expect(byName('ISS (ZARYA)').category).toBe('station');
    expect(byName('METEOSAT-11 (MSG-4)').category).toBe('weather');
    expect(byName('PROGRESS-MS 34')).toMatchObject({ category: 'crew', type: 'payload' });
    expect(byName('COSMOS 2251 DEB')).toMatchObject({
      category: 'debris',
      type: 'debris',
      status: 'inactive',
    });
    expect(byName('SL-3 R/B')).toMatchObject({ category: 'rocket-body', type: 'rocket-body' });
    // Of the bright objects only the rocket bodies are taken.
    expect(byName('OAO 2')).toBeUndefined();
  });
});

describe('Space-Track', () => {
  test('logs in, asks for the catalog objects with the session cookie, and logs out', async () => {
    vi.stubEnv('SPACETRACK_USER', 'user@example.org');
    vi.stubEnv('SPACETRACK_PASSWORD', 'not-a-real-password');
    const get = vi.fn(sampleGet());
    const { elementSets } = await run('space-track', { noradIds: [25544, 20580] }, get);
    vi.unstubAllEnvs();

    const [[loginUrl, login], [queryUrl, query], [logoutUrl, logout]] = get.mock.calls;
    expect([loginUrl, login.method, login.as]).toEqual([
      'https://www.space-track.org/ajaxauth/login',
      'POST',
      'session',
    ]);
    expect(login.body.get('identity')).toBe('user@example.org');
    // The query no longer rides in the login form, which Space-Track refuses now.
    expect(login.body.has('query')).toBe(false);
    expect(queryUrl).toContain('/class/gp/NORAD_CAT_ID/25544,20580/format/json');
    expect(query.headers).toEqual({ Cookie: 'chocolatechip=sample' });
    expect([logoutUrl, logout.headers]).toEqual([
      'https://www.space-track.org/ajaxauth/logout',
      { Cookie: 'chocolatechip=sample' },
    ]);
    expect(elementSets.map((set) => [set.noradId, set.source])).toEqual([
      [25544, 'space-track'],
      [20580, 'space-track'],
    ]);
  });

  test('asks for a large catalog in batches short enough for the address', async () => {
    vi.stubEnv('SPACETRACK_USER', 'user@example.org');
    vi.stubEnv('SPACETRACK_PASSWORD', 'not-a-real-password');
    const get = vi.fn(sampleGet());
    const noradIds = Array.from({ length: 1500 }, (_, i) => 10000 + i);
    const { elementSets } = await run('space-track', { noradIds }, get);
    vi.unstubAllEnvs();

    const queries = get.mock.calls.map(([url]) => url).filter((url) => url.includes('/class/gp/'));
    expect(queries).toHaveLength(8);
    expect(Math.max(...queries.map((url) => url.length))).toBeLessThan(2000);
    // Every number is asked for exactly once.
    const asked = queries.flatMap((url) => url.split('/NORAD_CAT_ID/')[1].split('/')[0].split(','));
    expect(new Set(asked).size).toBe(1500);
    // The recorded answer is the same for each batch; each object is kept once.
    expect(elementSets.map((set) => set.noradId)).toEqual([25544, 20580]);
  });

  test('says plainly when the login is refused, and asks nothing more', async () => {
    vi.stubEnv('SPACETRACK_USER', 'user@example.org');
    vi.stubEnv('SPACETRACK_PASSWORD', 'wrong');
    const get = vi.fn(async () => ({ text: '{"Login":"Failed"}', cookie: '' }));
    await expect(run('space-track', { noradIds: [25544] }, get)).rejects.toThrow(
      /refused the login/,
    );
    expect(get).toHaveBeenCalledOnce();
    vi.unstubAllEnvs();
  });

  test('makes no request without an account', async () => {
    vi.stubEnv('SPACETRACK_USER', '');
    const get = vi.fn();
    await expect(run('space-track', { noradIds: [25544] }, get)).rejects.toThrow(/SPACETRACK_USER/);
    expect(get).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});

test('Launch Library gives each launch once', async () => {
  const { launches } = await run('launch-library');
  // Kinetica 1 had just flown, so it was in both lists.
  expect(launches).toHaveLength(3);
  expect(launches.find((launch) => launch.name === 'HASTE | Blizzard')).toEqual({
    _id: expect.stringMatching(/^04522dea-/),
    name: 'HASTE | Blizzard',
    payloadName: 'Blizzard',
    payloadKind: 'government-top-secret',
    description: expect.stringContaining('Hypersonic Accelerator Suborbital Test Electron'),
    provider: 'Rocket Lab',
    providerCountry: null,
    vehicle: 'Electron',
    padName: 'Rocket Lab Launch Complex 2 (Launch Area 0 C)',
    padLocation: 'Wallops Flight Facility, Virginia, USA',
    padLatitude: 37.833262,
    padLongitude: -75.488235,
    net: new Date('2026-12-15T17:30:00Z'),
    windowStart: new Date('2026-12-15T17:30:00Z'),
    windowClose: new Date('2026-12-15T23:15:00Z'),
    windowMinutes: 345,
    destination: 'Sub',
    status: 'go',
    statusLabel: 'Go for Launch',
    statusTone: 'good',
    probability: null,
    webcast: false,
    payloadMassKg: null,
    orbitTargetKm: null,
    reused: null,
    updatedAt: new Date('2026-12-13T19:21:41Z'),
    sourceId: 'launch-library',
  });
});

test('NOAA gives one sample, the flares and the Kp outlook', async () => {
  const { samples, cache } = await run('noaa-swpc');
  expect(samples).toEqual([
    {
      timestamp: new Date('2026-12-15T16:39:00Z'),
      // 15:00 is the three-hour interval the recording falls in.
      kp: 2.33,
      kpAt: new Date('2026-12-15T15:00:00Z'),
      solarWindSpeed: 422,
      bz: 5,
      bt: 7,
      xrayFlux: 4.4993541337134957e-7,
      f107: 98,
      sourceId: 'noaa-swpc',
    },
  ]);

  const { flares, outlook } = Object.fromEntries(cache.map(({ key, payload }) => [key, payload]));
  expect(flares.map((flare) => [flare.class, flare.beganAt])).toEqual([
    ['B5.5', '2026-12-15T04:56:00.000Z'],
    ['B8.5', '2026-12-14T17:36:00.000Z'],
    ['B6.6', '2026-12-14T15:39:00.000Z'],
  ]);
  expect(flares[0]).toMatchObject({ tone: 'good', radioBlackout: null });
  expect(outlook.map((day) => [day.date.slice(0, 10), day.maxKp])).toEqual([
    ['2026-12-16', 2.67],
    ['2026-12-17', 4],
    ['2026-12-18', 2.67],
  ]);
});

test('DONKI gives the ejections, newest first', async () => {
  const { cache } = await run('nasa-donki');
  expect(cache).toEqual([
    {
      key: 'cmes',
      payload: [
        expect.objectContaining({
          id: '2026-12-14T20:12:00-CME-001',
          launchedAt: '2026-12-14T20:12:00.000Z',
          speedKms: 547,
          halfAngleDeg: 25,
          type: 'C',
          earthDirected: false,
          estimatedArrival: null,
        }),
        expect.objectContaining({ id: '2026-12-14T09:12:00-CME-001', speedKms: 619 }),
      ],
    },
  ]);
});

test('Open-Meteo gives a week of hourly cloud cover for the place asked about', async () => {
  const get = vi.fn(sampleGet());
  const { cache } = await run('open-meteo', { latitude: 30.0444, longitude: 31.2357 }, get);
  expect(get.mock.calls[0][0]).toContain('latitude=30.0&longitude=31.2&hourly=cloud_cover');

  const [{ key, payload }] = cache;
  expect(key).toBe('30.0,31.2');
  expect(payload.points).toHaveLength(168);
  expect(payload.points[0]).toEqual({ t: Date.UTC(2026, 11, 15, 0), cover: 1, available: true });
});

describe('a corrupted response is rejected before anything is made of it', () => {
  const LINE1 = '1 25544U 98067A   26349.38640789  .00005131  00000+0  98215-4 0  9997';
  const LINE2 = '2 25544  51.6314 123.2927 0007080 131.1337 229.0264 15.49881569599848';
  /** The line with its checksum made right again, so that only the change itself is wrong. */
  const signed = (line) => line.slice(0, 68) + tleChecksum(line);
  /** Change a JSON sample through its parsed value. */
  const json = (change) => (text) => {
    const value = JSON.parse(text);
    change(value);
    return JSON.stringify(value);
  };

  async function rejects(sourceId, file, edit, problem, extra = {}) {
    const normalise = vi.spyOn(ADAPTERS[sourceId], 'normalise');
    const error = await run(sourceId, extra, sampleGet({ [file]: edit })).catch((thrown) => thrown);
    expect(error).toBeInstanceOf(InvalidResponse);
    expect(error.problems.join('\n')).toMatch(problem);
    expect(normalise).not.toHaveBeenCalled();
    normalise.mockRestore();
  }

  test.each([
    [
      'a wrong checksum',
      (text) => text.replace(LINE1, `${LINE1.slice(0, 68)}0`),
      /ISS \(ZARYA\): line 1 fails its checksum/,
    ],
    [
      'an element out of range',
      (text) => text.replace(LINE2, signed(LINE2.replace(' 51.6314', '191.6314'))),
      /inclination is out of range/,
    ],
    [
      'a line cut off',
      (text) => text.slice(0, text.indexOf(LINE2) + 40),
      /line 2 is not 69 characters/,
    ],
    [
      'an error page',
      () => '<html><body>Service unavailable</body></html>',
      /stations: not three lines per object/,
    ],
  ])('Celestrak, %s', (_, edit, problem) =>
    rejects('celestrak-gp', 'celestrak/stations.tle', edit, problem),
  );

  test('Space-Track, a wrong checksum', async () => {
    vi.stubEnv('SPACETRACK_USER', 'user@example.org');
    vi.stubEnv('SPACETRACK_PASSWORD', 'not-a-real-password');
    await rejects(
      'space-track',
      'space-track/gp.json',
      (text) => text.replace(LINE1, `${LINE1.slice(0, 68)}0`),
      /25544: line 1 fails its checksum/,
      { noradIds: [25544, 20580] },
    );
    vi.unstubAllEnvs();
  });

  test('Launch Library, a launch time that is not a time', () =>
    rejects(
      'launch-library',
      'launch-library/upcoming.json',
      json((page) => {
        page.results[1].net = 'soon';
      }),
      /"upcoming.results\[1\].net" must be in ISO 8601 date format/,
    ));

  test('Launch Library, a body that is not JSON', () =>
    rejects(
      'launch-library',
      'launch-library/previous.json',
      () => 'Rate limit exceeded',
      /not JSON/,
    ));

  test('NOAA, a K index above 9', () =>
    rejects(
      'noaa-swpc',
      'noaa-swpc/noaa-planetary-k-index-forecast.json',
      json((rows) => {
        rows[0].kp = 12;
      }),
      /"kp\[0\].kp" must be less than or equal to 9/,
    ));

  test('DONKI, a negative speed', () =>
    rejects(
      'nasa-donki',
      'nasa-donki/cme.json',
      json((rows) => {
        rows[0].cmeAnalyses[0].speed = -5;
      }),
      /speed" must be greater than or equal to 0/,
    ));

  test('Open-Meteo, an hour without its cloud cover', () =>
    rejects(
      'open-meteo',
      'open-meteo/forecast.json',
      json((forecast) => forecast.hourly.cloud_cover.pop()),
      /differ in length/,
      { latitude: 30, longitude: 31.2 },
    ));
});

test('no test can reach a provider, so CI never calls one', async () => {
  const everyEndpoint = SOURCES.map((source) => httpGet(source.endpoint));
  for (const call of everyEndpoint) {
    await expect(call).rejects.toThrow(/^A test asked the network for https:\/\//);
  }
});

test('a login answer gives back its cookies ready for the next request', async () => {
  const headers = new Headers();
  headers.append('Set-Cookie', 'chocolatechip=abc123; path=/; secure; HttpOnly');
  headers.append('Set-Cookie', 'spacetrack_csrf_cookie=xyz; path=/');
  vi.stubGlobal('fetch', async () => new Response('', { status: 200, headers }));
  const session = await httpGet('https://www.space-track.org/ajaxauth/login', {
    method: 'POST',
    as: 'session',
  });
  vi.unstubAllGlobals();
  expect(session).toEqual({ text: '', cookie: 'chocolatechip=abc123; spacetrack_csrf_cookie=xyz' });
});
