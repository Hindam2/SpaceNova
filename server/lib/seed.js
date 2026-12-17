import { existsSync, readdirSync } from 'node:fs';
import mongoose from 'mongoose';
import { db } from '../../src/mock/db.js';

const MODULES = new URL('../modules/', import.meta.url);

/** In the fixtures these records belong to nobody. Here they go to the demo account of the role that uses them. */
const OBSERVER = 'layla-haddad';
const ENGINEER = 'nadia-petrova';

const point = ({ longitude, latitude }) => ({ type: 'Point', coordinates: [longitude, latitude] });
const projectsOf = ({ workspaces }) => workspaces.flatMap((workspace) => workspace.projects);
/** Every item of one list of each project, with the project's id: perProject(fixtures, 'notes', build). */
const perProject = (fixtures, list, build) =>
  projectsOf(fixtures).flatMap((project) => project[list].map((item) => build(item, project.id)));

/** The sample of a time series closest to a moment. */
function nearest(series, at) {
  const distance = (sample) => Math.abs(Date.parse(sample.t) - Date.parse(at));
  return series.reduce((best, sample) => (distance(sample) < distance(best) ? sample : best));
}

/** Collections the fixtures have nothing for. Seeding still empties them. */
const EMPTY = [
  'sessions',
  'emailtokens',
  'settings',
  'provenancerecords',
  'cacheentries',
  'invitations',
  'assistantconversations',
  'assistantusage',
];

/**
 * The starter seed: for each collection, a function from the fixtures of src/mock to documents
 * in the shapes of SRS Appendix C.3. A module takes a collection over by exporting the same
 * kind of object from its own seed.js.
 */
const STARTER = {
  ...Object.fromEntries(EMPTY.map((name) => [name, () => []])),

  spaceobjects: ({ objects }) =>
    objects.map(({ id, elementSetHistory, ...object }) => ({ _id: id, ...object })),

  elementsets: ({ objects, builtAt }) =>
    objects.flatMap((object) =>
      object.elementSetHistory.map(({ id, ...set }) => ({
        _id: id,
        objectId: object.id,
        retrievedAt: builtAt,
        ...set,
      })),
    ),

  launches: ({ launches }) =>
    launches.map(({ id, windowOpen, statusKey, ...launch }) => ({
      _id: id,
      ...launch,
      windowStart: windowOpen,
      status: statusKey,
      sourceId: 'launch-library',
    })),

  spaceweathersamples: ({ spaceWeather: { kpSeries, solarWind, xray, radio } }) =>
    kpSeries
      .filter((sample) => !sample.forecast)
      .map(({ t, kp }) => ({
        timestamp: t,
        kp,
        solarWindSpeed: nearest(solarWind, t).speedKms,
        xrayFlux: nearest(xray, t).longFlux,
        f107: nearest(radio, t).f107,
        sourceId: 'noaa-swpc',
      })),

  cloudforecasts: ({ cloudForecasts }) =>
    [...cloudForecasts].map(([locationId, { points }]) => ({
      _id: locationId,
      locationId,
      points,
    })),

  datasources: ({ dataSources }) =>
    dataSources.map((source) => {
      const {
        id,
        name,
        kind,
        endpoint,
        licence,
        ttlMinutes,
        rateLimitPerHour,
        enabled,
        health,
        healthLabel,
        healthTone,
        ...state
      } = source;
      return {
        _id: id,
        name,
        kind,
        endpoint,
        licence,
        ttlMinutes,
        rateLimitPerHour,
        enabled,
        health: { status: health, ...state },
      };
    }),

  locations: ({ locations }) =>
    locations.map(({ id, latitude, longitude, altitudeM, ...site }) => ({
      _id: id,
      userId: OBSERVER,
      ...site,
      altitude: altitudeM,
      location: point({ longitude, latitude }),
    })),

  observations: ({ observations }) =>
    observations.map(
      ({
        id,
        objectName,
        locationName,
        outcomeLabel,
        outcomeTone,
        reportedMagnitude,
        ...entry
      }) => ({
        _id: id,
        userId: OBSERVER,
        ...entry,
        magnitude: reportedMagnitude,
      }),
    ),

  workspaces: ({ workspaces }) =>
    workspaces.map(
      ({ id, projects, collaborators, ownerName, datasetCount, noteCount, ...workspace }) => ({
        _id: id,
        ...workspace,
      }),
    ),

  projects: (fixtures) =>
    projectsOf(fixtures).map(({ id, datasets, notes, savedQueries, ...project }) => ({
      _id: id,
      ...project,
    })),

  datasets: (fixtures) =>
    perProject(fixtures, 'datasets', ({ id, frozenAt, ...dataset }, projectId) => ({
      _id: id,
      projectId,
      origin: 'query',
      ...dataset,
      createdAt: frozenAt,
    })),

  savedqueries: (fixtures) =>
    perProject(fixtures, 'savedQueries', ({ id, label, kind, json, ...query }, projectId) => ({
      _id: id,
      projectId,
      name: label,
      definition: { kind, json },
      ...query,
    })),

  notes: (fixtures) =>
    perProject(fixtures, 'notes', ({ id, authorName, datasetId, ...note }, projectId) => ({
      _id: id,
      projectId,
      authorId: fixtures.users.find((user) => user.name === authorName).id,
      datasetRef: datasetId,
      ...note,
    })),

  collaborators: ({ workspaces }) =>
    workspaces.flatMap((workspace) =>
      workspace.collaborators.map(({ name, email, ...collaborator }) => ({
        _id: `${workspace.id}:${collaborator.userId}`,
        workspaceId: workspace.id,
        ...collaborator,
      })),
    ),

  groundstations: ({ stations }) =>
    stations.map(({ id, location, latitude, longitude, altitudeM, ownerName, ...station }) => ({
      _id: id,
      ...station,
      place: location,
      altitude: altitudeM,
      location: point({ longitude, latitude }),
    })),

  bookings: ({ bookings }) =>
    bookings.map(({ id, stationName, objectName, startsAt, endsAt, ...booking }) => ({
      _id: id,
      ...booking,
      aos: startsAt,
      los: endsAt,
    })),

  vehicledesigns: ({ vehicleDesigns }) =>
    vehicleDesigns.map(({ id, stack, ...design }) => ({
      _id: id,
      ownerId: ENGINEER,
      ...design,
      stack: stack.map(({ componentId, count }) => ({ componentId, count })),
    })),
};

const TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

/** The fixtures keep times as text. MongoDB needs real dates for its TTL indexes and range queries. */
function withDates(value) {
  if (typeof value === 'string') return TIMESTAMP.test(value) ? new Date(value) : value;
  if (Array.isArray(value)) return value.map(withDates);
  if (value?.constructor !== Object) return value;
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, withDates(inner)]));
}

/** Replace the contents of every collection with the fixtures. Returns the number of documents per collection. */
export async function seedDatabase() {
  const seeds = { ...STARTER };
  for (const name of readdirSync(MODULES)) {
    if (existsSync(new URL(`${name}/seed.js`, MODULES))) {
      Object.assign(seeds, (await import(`../modules/${name}/seed.js`)).default);
    }
  }

  const counts = {};
  for (const [name, build] of Object.entries(seeds)) {
    const documents = withDates(await build(db()));
    const collection = mongoose.connection.collection(name);
    await collection.deleteMany({});
    if (documents.length) await collection.insertMany(documents);
    counts[name] = documents.length;
  }
  return counts;
}
