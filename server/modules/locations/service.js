import { randomUUID } from 'node:crypto';
import { slug } from '../../../src/lib/random.js';
import { ApiError } from '../../lib/errors.js';
import { onUserDeleted } from '../../lib/events.js';
import { getSettings } from '../../lib/settings.js';
import { Plan } from '../plans/schema.js';
import { Location } from './schema.js';

// The default site first, as the screens and the site switcher expect.
const ORDER = { isDefault: -1, name: 1 };

const notFound = () => new ApiError('Location not found.', { status: 404, code: 'not_found' });

/** A stored location in the shape of src/api/user-data.js. */
export function toLocation({ _id, userId, location, altitude, ...site }) {
  const [longitude, latitude] = location.coordinates;
  return { id: _id, ...site, latitude, longitude, altitudeM: altitude };
}

const point = (longitude, latitude) => ({ type: 'Point', coordinates: [longitude, latitude] });

/** One of the person's own locations. Someone else's is not found, as one that does not exist. */
export async function ownLocation(userId, id) {
  const location = await Location.findOne({ _id: id, userId }).lean();
  if (!location) throw notFound();
  return location;
}

/** The person's default site, or null when they have none. */
export const defaultLocation = (userId) => Location.findOne({ userId }).sort(ORDER).lean();

export async function listLocations(userId) {
  return (await Location.find({ userId }).sort(ORDER).lean()).map(toLocation);
}

export async function createLocation(userId, input) {
  const { latitude, longitude, altitudeM, ...site } = input;
  const now = new Date();
  const location = {
    _id: `${slug(site.name) || 'site'}-${randomUUID().slice(0, 8)}`,
    userId,
    ...site,
    minElevationDeg: site.minElevationDeg ?? (await getSettings()).minElevationDeg,
    horizonMask: site.horizonMask ?? new Array(36).fill(0),
    // The first location a person saves is their default.
    isDefault: !(await Location.exists({ userId })),
    altitude: altitudeM,
    location: point(longitude, latitude),
    createdAt: now,
    lastUsedAt: now,
  };
  await Location.create(location);
  return toLocation(location);
}

export async function updateLocation(userId, id, patch) {
  const current = await ownLocation(userId, id);
  const { latitude, longitude, altitudeM, ...changes } = patch;
  if (altitudeM !== undefined) changes.altitude = altitudeM;
  if (latitude !== undefined || longitude !== undefined) {
    const [lon, lat] = current.location.coordinates;
    changes.location = point(longitude ?? lon, latitude ?? lat);
  }
  if (patch.isDefault)
    await Location.updateMany({ userId, _id: { $ne: id } }, { isDefault: false });

  await Location.updateOne({ _id: id, userId }, { $set: changes });
  return toLocation(await ownLocation(userId, id));
}

export async function removeLocation(userId, id) {
  const location = await ownLocation(userId, id);
  if ((await Location.countDocuments({ userId })) === 1) {
    throw new ApiError('Keep at least one observer location.', { status: 409, code: 'conflict' });
  }
  // A plan without its site could not be opened again.
  const planned = await Plan.countDocuments({ userId, locationId: id });
  if (planned) {
    throw new ApiError(
      planned === 1
        ? 'A saved plan uses this location. Delete the plan first.'
        : `${planned} saved plans use this location. Delete them first.`,
      { status: 409, code: 'in_use' },
    );
  }
  await Location.deleteOne({ _id: id, userId });
  if (location.isDefault) {
    const next = await defaultLocation(userId);
    await Location.updateOne({ _id: next._id }, { isDefault: true });
  }
  return { removed: true };
}

onUserDeleted(async (userId) => {
  await Location.deleteMany({ userId });
});
