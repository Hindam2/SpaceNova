/**
 * Writing what a run produced (SRS 5.10.5 to 5.10.14). Nothing here decides whether the data is
 * good: only a response that passed validation gets this far.
 */

import { randomUUID } from 'node:crypto';
import { orbitClass } from '../../../src/mock/objects.js';
import { slug } from '../../../src/lib/random.js';
import { ElementSet, SpaceObject } from '../catalog/schema.js';
import { Launch } from '../launches/schema.js';
import { SpaceWeatherSample } from '../space-weather/schema.js';
import { CacheEntry, ProvenanceRecord } from './schema.js';
import { intervalMinutes } from './sources.js';

/** The seeded records: generated element sets and objects, and the fixture launches and samples. */
export const FIXTURE = 'fixture';
export const FIXTURE_CATALOG = 'fixture-catalogue';

const DAY = 86_400_000;

/**
 * Add the objects a provider lists for the first time. An object that exists takes the provider's
 * designator, and its name unless an Admin corrected it; every other field stays as people set it.
 */
async function addObjects(objects) {
  if (!objects.length) return [];
  const result = await SpaceObject.bulkWrite(
    objects.map(({ name, intlDes, ...object }) => ({
      updateOne: {
        filter: { noradId: object.noradId },
        update: {
          $set: { intlDes },
          $setOnInsert: {
            _id: slug(`${object.noradId}-${name}`),
            name,
            ...object,
            operator: null,
            country: null,
            launchDate: null,
            standardMagnitude: null,
            bands: [],
            downlinkHz: null,
            trackable: true,
          },
        },
        upsert: true,
      },
    })),
  );
  await SpaceObject.bulkWrite(
    objects.map(({ noradId, name }) => ({
      updateOne: {
        filter: { noradId, correctedFields: { $ne: 'name' } },
        update: { $set: { name } },
      },
    })),
  );
  return Object.values(result.upsertedIds).map((id) => `spaceobjects/${id}`);
}

/** Keep every element set, once per object and epoch, and make the newest the object's current one. */
async function addElementSets(sets, { source, settings }) {
  if (!sets.length) return [];
  const objects = await SpaceObject.find(
    { noradId: { $in: sets.map((set) => set.noradId) } },
    '_id noradId',
  ).lean();
  const idOf = new Map(objects.map((object) => [object.noradId, object._id]));
  // An object the catalog does not have is not added by an element set alone.
  const known = sets
    .filter((set) => idOf.has(set.noradId))
    .map((set) => ({
      _id: `es-${set.noradId}-${set.epoch.getTime()}`,
      objectId: idOf.get(set.noradId),
      ...set,
    }));
  if (!known.length) return [];

  const keepDays = settings.propagationHorizonDays + 30;
  const result = await ElementSet.bulkWrite(
    known.map((set) => ({
      updateOne: {
        filter: { _id: set._id },
        update: {
          $setOnInsert: { ...set, deleteAt: new Date(set.epoch.getTime() + keepDays * DAY) },
        },
        upsert: true,
      },
    })),
  );

  await SpaceObject.bulkWrite(
    known.map(({ _id, objectId, ...set }) => ({
      updateOne: {
        // A provider that is behind another never replaces a newer set.
        filter: {
          _id: objectId,
          $or: [
            { elementSet: null },
            { dataSource: FIXTURE_CATALOG },
            { 'elementSet.epoch': { $lt: set.epoch } },
          ],
        },
        update: {
          $set: {
            elementSet: { id: _id, ...set },
            dataSource: source._id,
            apogeeKm: set.apogeeKm,
            perigeeKm: set.perigeeKm,
            periodMinutes: set.periodMinutes,
            inclination: set.inclination,
            eccentricity: set.eccentricity,
            orbitClass: orbitClass(set.apogeeKm, set.perigeeKm, set.inclination),
          },
        },
      },
    })),
  );
  // Real data replaces generated data: the generated history of these objects goes.
  await ElementSet.deleteMany({
    objectId: { $in: [...new Set(known.map((set) => set.objectId))] },
    source: FIXTURE,
  });

  return Object.values(result.upsertedIds).map((id) => `elementsets/${id}`);
}

/** Add new launches and replace those the provider has changed since. The fixture schedule goes. */
async function addLaunches(launches) {
  if (!launches.length) return [];
  const stored = await Launch.find(
    { _id: { $in: launches.map((launch) => launch._id) } },
    'updatedAt',
  ).lean();
  const updated = new Map(stored.map((launch) => [launch._id, launch.updatedAt?.getTime()]));
  const changed = launches.filter(
    (launch) => updated.get(launch._id) !== launch.updatedAt?.getTime(),
  );
  if (changed.length) {
    await Launch.bulkWrite(
      changed.map((launch) => ({
        replaceOne: { filter: { _id: launch._id }, replacement: launch, upsert: true },
      })),
    );
  }
  await Launch.deleteMany({ sourceId: FIXTURE });
  return changed.map((launch) => `launches/${launch._id}`);
}

/** Append samples, once per source and time. The fixture series goes. */
async function addSamples(samples) {
  if (!samples.length) return [];
  const result = await SpaceWeatherSample.bulkWrite(
    samples.map((sample) => ({
      updateOne: {
        filter: { sourceId: sample.sourceId, timestamp: sample.timestamp },
        update: { $setOnInsert: { _id: randomUUID(), ...sample } },
        upsert: true,
      },
    })),
  );
  await SpaceWeatherSample.deleteMany({ sourceId: FIXTURE });
  return Object.values(result.upsertedIds).map((id) => `spaceweathersamples/${id}`);
}

/** Replace the source's cache entries of these keys. */
async function addCache(entries, { source, settings, retrievedAt }) {
  const ttl = intervalMinutes(source, settings) * 60_000;
  for (const { key, payload } of entries) {
    await CacheEntry.replaceOne(
      { _id: `${source._id}:${key}` },
      {
        sourceId: source._id,
        payload,
        retrievedAt,
        expiresAt: new Date(retrievedAt.getTime() + ttl),
        deleteAt: new Date(retrievedAt.getTime() + 7 * DAY),
      },
      { upsert: true },
    );
  }
}

/**
 * Fill an object's country and launch date from a provider, only where the field is still empty
 * and no Admin has corrected it, so a correction always wins.
 */
async function addObjectDetails(details) {
  const ops = details.flatMap(({ noradId, country, launchDate }) =>
    [
      ['country', country],
      ['launchDate', launchDate],
    ]
      .filter(([, value]) => value)
      .map(([field, value]) => ({
        updateOne: {
          filter: { noradId, [field]: null, correctedFields: { $ne: field } },
          update: { $set: { [field]: value } },
        },
      })),
  );
  if (ops.length) await SpaceObject.bulkWrite(ops);
}

/** Store the records of one run, each new or changed one with its provenance. Returns how many there were. */
export async function store(
  { objects = [], objectDetails = [], elementSets = [], launches = [], samples = [], cache = [] },
  run,
) {
  await addObjectDetails(objectDetails);
  const refs = [
    ...(await addObjects(objects)),
    ...(await addElementSets(elementSets, run)),
    ...(await addLaunches(launches)),
    ...(await addSamples(samples)),
  ];
  await addCache(cache, run);

  const { source, retrievedAt } = run;
  await ProvenanceRecord.insertMany(
    refs.map((recordRef) => ({
      recordRef,
      sourceId: source._id,
      endpoint: source.endpoint,
      retrievedAt,
      licence: source.licence,
    })),
  );
  return refs.length;
}
