import { describe, expect, test } from 'vitest';
import { tleChecksum } from '../../../src/engine/tle.js';
import { ElementSet, SpaceObject } from '../catalog/schema.js';
import { Launch } from '../launches/schema.js';
import { SpaceWeatherSample } from '../space-weather/schema.js';
import { sampleGet } from './samples/index.js';
import { CacheEntry, ProvenanceRecord } from './schema.js';
import { runSource } from './service.js';
import { InvalidResponse } from './validation.js';

/* Storage (SRS 5.10.5 to 5.10.14). The tests in this file build on each other's runs. */

const RECORDED = new Date('2026-12-15T16:40:00Z');
const ISS = '25544-iss-zarya';
const LINE1 = '1 25544U 98067A   26349.38640789  .00005131  00000+0  98215-4 0  9997';

/** The stations sample with the ISS epoch some hours on, as a later run brings it. */
function issLater(hours) {
  const day = (Number(LINE1.slice(20, 32)) + hours / 24).toFixed(8).padStart(12, '0');
  const line = `${LINE1.slice(0, 20)}${day}${LINE1.slice(32, 68)}`;
  return sampleGet({
    'celestrak/stations.tle': (text) => text.replace(LINE1, line + tleChecksum(line)),
  });
}

const issSets = () => ElementSet.find({ objectId: ISS }).sort({ epoch: -1 }).lean();

describe('element sets', () => {
  test('a run adds new objects and replaces the generated sets of those it delivers', async () => {
    expect((await issSets()).map((set) => set.source)).toEqual(Array(8).fill('fixture'));
    await runSource('celestrak-gp', { get: sampleGet(), now: RECORDED });

    const [set, ...older] = await issSets();
    expect(older).toEqual([]);
    expect(set).toMatchObject({
      source: 'celestrak-gp',
      retrievedAt: RECORDED,
      inclination: 51.6314,
    });
    const iss = await SpaceObject.findById(ISS).lean();
    expect(iss).toMatchObject({
      name: 'ISS (ZARYA)',
      operator: 'NASA / Roscosmos / ESA / JAXA / CSA',
      dataSource: 'celestrak-gp',
      orbitClass: 'LEO',
      inclination: 51.6314,
      elementSet: { id: set._id, line1: LINE1, source: 'celestrak-gp' },
    });

    expect(await SpaceObject.findOne({ name: 'CSS (WENTIAN)' }).lean()).toMatchObject({
      category: 'station',
      operator: null,
      dataSource: 'celestrak-gp',
      elementSet: { source: 'celestrak-gp' },
    });
    // The seed had this object's name and designator wrong, and nobody had corrected them.
    expect(await SpaceObject.findOne({ noradId: 43249 }).lean()).toMatchObject({
      _id: '43249-iridium-133',
      name: 'IRIDIUM 144',
      intlDes: '2018-030A',
    });
    // An object of the fixtures that no provider delivered keeps its generated history.
    expect(
      await ElementSet.countDocuments({ objectId: '53012-starlink-4217', source: 'fixture' }),
    ).toBe(8);

    expect(
      await ProvenanceRecord.findOne({ recordRef: `elementsets/${set._id}` }).lean(),
    ).toMatchObject({
      sourceId: 'celestrak-gp',
      endpoint: 'https://celestrak.org/NORAD/elements/gp.php',
      licence: expect.stringContaining('CelesTrak'),
      retrievedAt: RECORDED,
    });
  });

  test('the history of the ISS grows run by run, once per epoch', async () => {
    await runSource('celestrak-gp', { get: issLater(6), now: RECORDED });
    const [newest, first] = await issSets();
    expect(newest.epoch.getTime() - first.epoch.getTime()).toBeCloseTo(6 * 3_600_000, -2);
    expect((await SpaceObject.findById(ISS).lean()).elementSet.id).toBe(newest._id);

    const provenance = await ProvenanceRecord.countDocuments();
    await runSource('celestrak-gp', { get: issLater(6), now: RECORDED });
    // A provider that is behind does not take the current set back either.
    await runSource('celestrak-gp', { get: sampleGet(), now: RECORDED });
    expect(await issSets()).toHaveLength(2);
    expect(await ProvenanceRecord.countDocuments()).toBe(provenance);
    expect((await SpaceObject.findById(ISS).lean()).elementSet.id).toBe(newest._id);
  });

  test('a run keeps what an Admin corrected', async () => {
    const corrected = {
      name: 'International Space Station',
      operator: 'CSA',
      country: 'Canada',
      status: 'inactive',
    };
    await SpaceObject.updateOne(
      { _id: ISS },
      { ...corrected, correctedFields: ['name', 'operator', 'country', 'status'] },
    );
    await runSource('celestrak-gp', { get: issLater(12), now: RECORDED });

    const iss = await SpaceObject.findById(ISS).lean();
    expect(iss).toMatchObject(corrected);
    expect(iss.elementSet.epoch.toISOString()).toMatch(/^2026-12-15T21:16/);
  });

  test('a response that fails validation is rejected and the stored data stays', async () => {
    const before = {
      objects: await SpaceObject.countDocuments(),
      sets: await ElementSet.countDocuments(),
      provenance: await ProvenanceRecord.countDocuments(),
      iss: await SpaceObject.findById(ISS).lean(),
    };
    const corrupt = sampleGet({
      'celestrak/stations.tle': (text) => text.replace(LINE1, `${LINE1.slice(0, 68)}0`),
    });

    await expect(runSource('celestrak-gp', { get: corrupt, now: new Date() })).rejects.toThrow(
      InvalidResponse,
    );
    expect({
      objects: await SpaceObject.countDocuments(),
      sets: await ElementSet.countDocuments(),
      provenance: await ProvenanceRecord.countDocuments(),
      iss: await SpaceObject.findById(ISS).lean(),
    }).toEqual(before);
  });
});

describe('launches', () => {
  test('the first run replaces the fixture schedule', async () => {
    expect(await Launch.countDocuments({ sourceId: 'fixture' })).toBe(32);
    await runSource('launch-library', { get: sampleGet(), now: RECORDED });

    expect(await Launch.distinct('sourceId')).toEqual(['launch-library']);
    expect(await Launch.countDocuments()).toBe(3);
    expect(await ProvenanceRecord.countDocuments({ recordRef: /^launches\// })).toBe(3);
  });

  test('a launch is stored again only when the provider has changed it', async () => {
    await runSource('launch-library', { get: sampleGet(), now: RECORDED });
    expect(await ProvenanceRecord.countDocuments({ recordRef: /^launches\// })).toBe(3);

    const delayed = sampleGet({
      'launch-library/upcoming.json': (text) => {
        const page = JSON.parse(text);
        Object.assign(page.results[1], {
          net: '2026-12-16T17:30:00Z',
          last_updated: '2026-12-15T16:00:00Z',
        });
        return JSON.stringify(page);
      },
    });
    await runSource('launch-library', { get: delayed, now: RECORDED });
    expect(await ProvenanceRecord.countDocuments({ recordRef: /^launches\// })).toBe(4);
    expect((await Launch.findOne({ name: 'HASTE | Blizzard' }).lean()).net).toEqual(
      new Date('2026-12-16T17:30:00Z'),
    );
  });
});

describe('space weather and cache entries', () => {
  test('NOAA appends a sample, replaces the fixture series and keeps flares and outlook', async () => {
    expect(await SpaceWeatherSample.countDocuments({ sourceId: 'fixture' })).toBeGreaterThan(20);
    await runSource('noaa-swpc', { get: sampleGet(), now: RECORDED });
    await runSource('noaa-swpc', { get: sampleGet(), now: RECORDED });

    expect(await SpaceWeatherSample.find().lean()).toEqual([
      expect.objectContaining({ sourceId: 'noaa-swpc', kp: 2.33, solarWindSpeed: 422 }),
    ]);
    expect(await CacheEntry.findById('noaa-swpc:flares').lean()).toMatchObject({
      sourceId: 'noaa-swpc',
      retrievedAt: RECORDED,
      // The time to live of space weather, then at most seven days in all.
      expiresAt: new Date('2026-12-15T16:55:00Z'),
      deleteAt: new Date('2026-12-22T16:40:00Z'),
      payload: [expect.objectContaining({ class: 'B5.5' }), expect.anything(), expect.anything()],
    });
    expect(await CacheEntry.findById('noaa-swpc:outlook').lean()).toBeTruthy();
  });

  test('DONKI keeps its ejections for its own, longer time to live', async () => {
    await runSource('nasa-donki', { get: sampleGet(), now: RECORDED });
    expect(await CacheEntry.findById('nasa-donki:cmes').lean()).toMatchObject({
      expiresAt: new Date('2026-12-15T18:40:00Z'),
      payload: [
        expect.objectContaining({ speedKms: 547 }),
        expect.objectContaining({ speedKms: 619 }),
      ],
    });
  });

  test('Open-Meteo keeps a forecast for each place it is asked about', async () => {
    const context = { latitude: 30.0444, longitude: 31.2357 };
    await runSource('open-meteo', { get: sampleGet(), context, now: RECORDED });
    const { payload } = await CacheEntry.findById('open-meteo:30.0,31.2').lean();
    expect(payload).toMatchObject(context);
    expect(payload.points).toHaveLength(168);
  });
});
