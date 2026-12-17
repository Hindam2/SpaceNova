import { randomUUID } from 'node:crypto';
import { csvText } from '../../../src/lib/download.js';
import { writeAudit } from '../../lib/audit.js';
import { ApiError } from '../../lib/errors.js';
import { findPage, textFilter } from '../../lib/query.js';
import { ElementSet, SpaceObject } from '../catalog/schema.js';
import { Location } from '../locations/schema.js';
import { defaultLocation } from '../locations/service.js';
import { OUTCOMES, Observation, SORTS } from './schema.js';

const HOUR = 3_600_000;
// A phone's clock may run a little ahead of the server's.
const CLOCK_SLACK = 5 * 60_000;

const META = { sourceLabel: 'Observation log' };

const notFound = () => new ApiError('Entry not found.', { status: 404, code: 'not_found' });

/** A stored entry in the shape of src/api/user-data.js. */
export function toEntry({ _id, userId, site, magnitude, ...entry }) {
  const { label, tone } = OUTCOMES[entry.outcome];
  return {
    id: _id,
    ...entry,
    locationName: site?.name ?? null,
    outcomeLabel: label,
    outcomeTone: tone,
    reportedMagnitude: magnitude ?? null,
  };
}

/** The figures over the whole log, whatever the filters: entries, successes, mean timing error. */
async function logStats(userId) {
  const [stats] = await Observation.aggregate([
    { $match: { userId } },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        observed: { $sum: { $cond: [{ $eq: ['$outcome', 'observed'] }, 1, 0] } },
        // $avg skips the nulls: entries without a timing, and outcomes other than observed.
        meanError: {
          $avg: {
            $cond: [{ $eq: ['$outcome', 'observed'] }, { $abs: '$acquisitionErrorSeconds' }, null],
          },
        },
      },
    },
  ]);
  const { total = 0, observed = 0, meanError = null } = stats ?? {};
  return {
    total,
    observed,
    successRate: total ? observed / total : 0,
    meanAbsoluteAcquisitionErrorSeconds: meanError,
  };
}

export async function listLog(userId, query) {
  const { q, outcome, objectId, locationId, sort, direction, page, pageSize } = query;
  const filter = {
    userId,
    ...textFilter(q, ['objectName', 'site.name', 'notes', 'equipment']),
    ...(outcome.length > 0 && { outcome: { $in: outcome } }),
    ...(objectId && { objectId }),
    ...(locationId && { locationId }),
  };
  const order = direction === 'asc' ? 1 : -1;
  const found = await findPage(
    Observation.find(filter).sort({ [SORTS[sort]]: order, _id: order }),
    { page, pageSize },
  );
  return {
    data: { ...found, rows: found.rows.map(toEntry), stats: await logStats(userId) },
    meta: META,
  };
}

export async function createEntry(userId, input) {
  const { objectId, locationId, reportedMagnitude, ...entry } = input;
  const observedAt = input.observedAt ?? new Date();
  const [object, location] = await Promise.all([
    SpaceObject.findById(objectId, { name: 1, noradId: 1 }).lean(),
    locationId ? Location.findOne({ _id: locationId, userId }).lean() : defaultLocation(userId),
  ]);

  const fields = {};
  if (!object) fields.objectId = 'Choose an object from the catalogue.';
  if (!location) {
    fields.locationId = locationId
      ? 'Choose an observer location.'
      : 'Save an observer location first.';
  }
  if (observedAt.getTime() > Date.now() + CLOCK_SLACK) {
    fields.observedAt = 'An observation cannot be in the future.';
  }
  if (Object.keys(fields).length) {
    throw new ApiError('Check the details below.', { status: 422, code: 'validation', fields });
  }

  const newest = await ElementSet.findOne({ objectId, epoch: { $lte: observedAt } }, { epoch: 1 })
    .sort({ epoch: -1 })
    .lean();
  const [longitude, latitude] = location.location.coordinates;
  const stored = {
    _id: `obs-${randomUUID().slice(0, 8)}`,
    userId,
    ...entry,
    objectId,
    objectName: object.name,
    noradId: object.noradId,
    locationId: location._id,
    site: { name: location.name, latitude, longitude, altitude: location.altitude },
    observedAt,
    magnitude: reportedMagnitude,
    elementSetAgeHours: newest ? (observedAt - newest.epoch) / HOUR : null,
    hasImage: false,
  };
  await Observation.create(stored);
  return { data: toEntry(stored), meta: META };
}

export async function removeEntry(userId, id) {
  const { deletedCount } = await Observation.deleteOne({ _id: id, userId });
  if (!deletedCount) throw notFound();
  return { data: { removed: true }, meta: META };
}

/** Delete this person's records in this module. Account deletion calls it (profile/service.js). */
export async function deleteUserData(userId) {
  await Observation.deleteMany({ userId });
}

/** The columns of the anonymised log. Ids, the site's name and height, and free text stay out. */
const ANONYMOUS = [
  'observedAt',
  'objectId',
  'objectName',
  'noradId',
  'outcome',
  'predictedMaxElevation',
  'observedMaxElevation',
  'acquisitionErrorSeconds',
  'estimatedMagnitude',
  'magnitude',
  'cloudCover',
  'seeing',
  'elementSetAgeHours',
  'latitude',
  'longitude',
].map((key) => ({ header: key, key }));

/**
 * Every observer's log as CSV, for the success model, with each site to whole degrees. An
 * administrative action, so it is in the audit log (SRS 4.12.5).
 */
export async function anonymisedLog(actorId) {
  const entries = await Observation.find().sort({ observedAt: 1, _id: 1 }).lean();
  const rows = entries.map(({ observedAt, site, ...entry }) => ({
    ...entry,
    observedAt: observedAt.toISOString(),
    latitude: Math.round(site.latitude),
    longitude: Math.round(site.longitude),
  }));
  await writeAudit({
    actorId,
    action: 'observations.export',
    targetRef: 'observations',
    detail: `Exported ${rows.length} log entries for the success model, without ids or names, sites to whole degrees.`,
  });
  return { filename: 'observations-anonymised.csv', text: csvText(rows, ANONYMOUS) };
}
