import { randomUUID } from 'node:crypto';
import { slug } from '../../../src/lib/random.js';
import { ApiError } from '../../lib/errors.js';
import { onUserDeleted } from '../../lib/events.js';
import { getSettings } from '../../lib/settings.js';
import { SpaceObject } from '../catalog/schema.js';
import { Location } from '../locations/schema.js';
import { Plan } from './schema.js';

const DAY = 86_400_000;

const notFound = () => new ApiError('Plan not found.', { status: 404, code: 'not_found' });

/** A stored plan in the shape of src/api/user-data.js, with the name its location has now. */
function toPlan({ _id, userId, thresholds, ...plan }, names) {
  return {
    id: _id,
    ...plan,
    locationName: names.get(plan.locationId) ?? null,
    minScore: thresholds.minScore,
    visibleOnly: thresholds.visibleOnly,
    thresholds,
  };
}

async function locationNames(userId) {
  const sites = await Location.find({ userId }, { name: 1 }).lean();
  return new Map(sites.map(({ _id, name }) => [_id, name]));
}

export async function listPlans(userId) {
  const [plans, names] = await Promise.all([
    Plan.find({ userId }).sort({ createdAt: -1 }).lean(),
    locationNames(userId),
  ]);
  return plans.map((plan) => toPlan(plan, names));
}

export async function getPlan(userId, id) {
  const plan = await Plan.findOne({ _id: id, userId }).lean();
  if (!plan) throw notFound();
  return toPlan(plan, await locationNames(userId));
}

export async function createPlan(userId, input) {
  const settings = await getSettings();
  const location = await Location.findOne({ _id: input.locationId, userId }).lean();
  const known = await SpaceObject.countDocuments({ _id: { $in: input.objectIds } });

  const fields = {};
  if (!location) fields.locationId = 'Choose an observer location.';
  if (known < input.objectIds.length) fields.objectIds = 'Choose objects from the catalogue.';
  if (input.spanDays > settings.propagationHorizonDays) {
    fields.spanDays = `A plan covers at most ${settings.propagationHorizonDays} days, as far as orbits are propagated.`;
  }
  if (Object.keys(fields).length) {
    throw new ApiError('Check the details below.', { status: 422, code: 'validation', fields });
  }

  const startsAt = input.startsAt ?? new Date();
  const plan = {
    _id: `${slug(input.name) || 'plan'}-${randomUUID().slice(0, 8)}`,
    userId,
    name: input.name,
    locationId: location._id,
    objectIds: input.objectIds,
    startsAt,
    endsAt: new Date(startsAt.getTime() + input.spanDays * DAY),
    spanDays: input.spanDays,
    thresholds: {
      // The site's own minimum elevation wins over the platform's, as it does for passes.
      minElevationDeg: location.minElevationDeg ?? settings.minElevationDeg,
      twilightThresholdDeg: settings.twilightThresholdDeg,
      propagationHorizonDays: settings.propagationHorizonDays,
      minScore: input.minScore,
      visibleOnly: input.visibleOnly,
    },
    status: 'draft',
    notes: input.notes,
    createdAt: new Date(),
  };
  await Plan.create(plan);
  return toPlan(plan, new Map([[location._id, location.name]]));
}

export async function updatePlan(userId, id, patch) {
  const plan = await Plan.findOneAndUpdate(
    { _id: id, userId },
    { $set: patch },
    { returnDocument: 'after' },
  ).lean();
  if (!plan) throw notFound();
  return toPlan(plan, await locationNames(userId));
}

export async function removePlan(userId, id) {
  const { deletedCount } = await Plan.deleteOne({ _id: id, userId });
  if (!deletedCount) throw notFound();
  return { removed: true };
}

onUserDeleted(async (userId) => {
  await Plan.deleteMany({ userId });
});
