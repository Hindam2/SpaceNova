import { freshnessOf } from '../../../src/engine/freshness.js';
import { ApiError } from '../../lib/errors.js';
import { findPage, textFilter } from '../../lib/query.js';
import { getSettings } from '../../lib/settings.js';
import { sourceMeta } from '../ingest/degraded.js';
import { DataSource } from '../ingest/schema.js';
import { FIXTURE_CATALOG } from '../ingest/store.js';
import { ElementSet, SpaceObject } from './schema.js';

/** The sources of element sets. */
const SOURCES = ['celestrak-gp', 'space-track'];
const FACETS = ['category', 'orbitClass', 'country', 'type', 'status'];
const DELTA = [
  'meanMotion',
  'inclination',
  'raan',
  'eccentricity',
  'bstar',
  'perigeeKm',
  'apogeeKm',
];

/** The meta of an object no provider has delivered, once others have been. */
const GENERATED = {
  source: FIXTURE_CATALOG,
  sourceLabel: 'Bundled fixture catalogue',
  kind: 'fixture',
  fixtureNotice:
    'No provider has delivered this object, so its orbital elements are generated, not observed.',
};

const notFound = () =>
  new ApiError('Object not found in the catalogue.', { status: 404, code: 'not_found' });

/**
 * What every catalog read goes by. Once a provider has delivered element sets, the objects that
 * none delivered are left out of lists, but they can still be opened, because plans and
 * observations refer to them.
 */
async function state(now) {
  const [settings, sources] = await Promise.all([
    getSettings(),
    DataSource.find({ _id: { $in: SOURCES } }).lean(),
  ]);
  const live = delivered(sources);
  return {
    settings,
    live,
    listed: live ? { dataSource: { $ne: FIXTURE_CATALOG } } : {},
    /** The meta of these objects, by the rules of degraded mode (G.2). */
    metaOf: (objects) =>
      live && objects.length && objects.every((object) => object.dataSource === FIXTURE_CATALOG)
        ? GENERATED
        : sourceMeta(sources, settings, now),
  };
}

const delivered = (sources) => sources.some((source) => source.health?.lastSuccessAt);

/** Whether a provider has delivered element sets yet, so the catalog is no longer the fixture. */
export const elementsDelivered = async () =>
  delivered(await DataSource.find({ _id: { $in: SOURCES } }, 'health.lastSuccessAt').lean());

const toObject = ({ _id, ...object }, settings, now) => ({
  id: _id,
  ...object,
  freshness: object.elementSet ? freshnessOf(object.elementSet.epoch, now, settings) : null,
});

/**
 * Objects with the text in one of these fields, or whose catalog number starts with it. The
 * numbers that start with "2554" are 2554, 25540 to 25549 and so on, which the index finds.
 */
export function search(q, fields = ['name', 'intlDes', 'operator', 'country', 'categoryLabel']) {
  const filter = textFilter(q, fields);
  // A number with a leading zero is a designator's ("067"), which the text fields find.
  if (/^[1-9]\d{0,8}$/.test(q ?? '')) {
    for (let scale = 1; Number(q) * scale < 1e9; scale *= 10) {
      filter.$or.push({ noradId: { $gte: Number(q) * scale, $lt: (Number(q) + 1) * scale } });
    }
  }
  return filter;
}

/** Counts change only when a provider delivers, so they are kept for a minute rather than made per page. */
const counted = new Map();

/** How many objects there are of each category, orbit class, country, type and status. */
async function facetCounts(filter) {
  const key = JSON.stringify(filter);
  if (!(counted.get(key)?.until > Date.now())) {
    counted.set(key, { until: Date.now() + 60_000, counts: await countFacets(filter) });
  }
  return counted.get(key).counts;
}

async function countFacets(filter) {
  const [counts] = await SpaceObject.aggregate([
    { $match: filter },
    { $facet: Object.fromEntries(FACETS.map((key) => [key, [{ $sortByCount: `$${key}` }]])) },
  ]);
  return Object.fromEntries(
    FACETS.map((key) => [
      key,
      Object.fromEntries(
        counts[key].filter(({ _id }) => _id !== null).map(({ _id, count }) => [_id, count]),
      ),
    ]),
  );
}

/** One page of the catalog, as catalog.list() in src/api/catalog.js. */
export async function listObjects(query, now = new Date()) {
  const { q, objectIds, perigeeMaxKm, inclinationMin, sort, direction, page, pageSize } = query;
  const { settings, listed, metaOf } = await state(now);
  const meta = metaOf([]);

  // Asked for by id, as a selection is, an object is found even when lists leave it out.
  const filter = { ...search(q), ...(objectIds ? { _id: { $in: objectIds } } : listed) };
  for (const key of FACETS) if (query[key].length) filter[key] = { $in: query[key] };
  if (perigeeMaxKm !== undefined) filter.perigeeKm = { $lte: perigeeMaxKm };
  if (inclinationMin !== undefined) filter.inclination = { $gte: inclinationMin };

  const found = await findPage(
    SpaceObject.find(filter)
      .sort({ [sort]: direction, _id: 1 })
      .collation({ locale: 'en' }),
    { page, pageSize },
  );
  return {
    data: { ...found, rows: found.rows.map((object) => toObject(object, settings, now)) },
    meta: { ...meta, facets: await facetCounts(listed) },
  };
}

/**
 * One object. The person's own plans and observations of it come from their routes, so a public
 * page never shows anybody else's.
 */
export async function getObject(id, now = new Date()) {
  const object = await SpaceObject.findById(id).lean();
  if (!object) throw notFound();
  const { settings, metaOf } = await state(now);
  return { data: toObject(object, settings, now), meta: metaOf([object]) };
}

/** Every stored element set of an object, newest first, with the change from the one before. */
export async function elementSetHistory(id, now = new Date()) {
  const object = await SpaceObject.findById(id, 'name noradId dataSource').lean();
  if (!object) throw notFound();
  const { settings, metaOf } = await state(now);
  const sets = await ElementSet.find({ objectId: id }, { objectId: 0, deleteAt: 0 })
    .sort({ epoch: -1 })
    .lean();

  const rows = sets.map(({ _id, ...set }, i) => {
    const previous = sets[i + 1];
    return {
      id: _id,
      ...set,
      freshness: freshnessOf(set.epoch, now, settings),
      delta: previous
        ? Object.fromEntries(DELTA.map((key) => [key, set[key] - previous[key]]))
        : null,
    };
  });
  return {
    data: { object: { id, name: object.name, noradId: object.noradId }, sets: rows },
    meta: metaOf([object]),
  };
}

/** The short records of a picker, for the objects whose name or number has the text in it. */
export async function suggest({ q, limit }) {
  const { live, listed } = await state(new Date());
  const rows = await SpaceObject.find(
    { ...search(q), ...listed },
    'name noradId categoryLabel orbitClass',
  )
    .sort({ name: 1 })
    .collation({ locale: 'en' })
    .limit(limit)
    .lean();
  return {
    data: rows.map(({ _id, ...row }) => ({ id: _id, ...row })),
    meta: catalogMeta(live),
  };
}

export async function facets() {
  const { live, listed } = await state(new Date());
  return { data: await facetCounts(listed), meta: catalogMeta(live) };
}

const catalogMeta = (live) => ({
  source: 'spaceobjects',
  sourceLabel: 'Space object catalog',
  kind: live ? 'provider' : 'fixture',
});

/** What the tracker propagates in the browser, for these objects in this order. */
export async function trackingElementSets(objectIds, now = new Date()) {
  const { settings, metaOf } = await state(now);
  const found = new Map(
    (await SpaceObject.find({ _id: { $in: objectIds } }).lean()).map((object) => [
      object._id,
      object,
    ]),
  );
  const objects = objectIds.map((id) => found.get(id)).filter(Boolean);
  return {
    data: objects.map((object) => ({
      objectId: object._id,
      name: object.name,
      noradId: object.noradId,
      category: object.category,
      categoryLabel: object.categoryLabel,
      orbitClass: object.orbitClass,
      standardMagnitude: object.standardMagnitude,
      downlinkHz: object.downlinkHz,
      periodMinutes: object.periodMinutes,
      inclination: object.inclination,
      apogeeKm: object.apogeeKm,
      perigeeKm: object.perigeeKm,
      elementSet: object.elementSet,
      freshness: freshnessOf(object.elementSet.epoch, now, settings),
    })),
    meta: {
      ...metaOf(objects),
      note: 'Positions are computed in the browser from these element sets.',
    },
  };
}
