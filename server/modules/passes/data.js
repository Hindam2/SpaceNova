import { trackingElementSets } from '../catalog/service.js';
import { defaultLocation, ownLocation, toLocation } from '../locations/service.js';
import { getPlan } from '../plans/service.js';
import { cloudForecast } from '../sky/service.js';

/*
 * What the pass routes read from other tracks. Nothing here writes: locations and plans belong
 * to P3, the catalog and the cloud forecast to P2 (plan section 03, rule 5). Their own read
 * functions are used, so a stored location or plan means the same thing everywhere.
 */

/** One of the person's locations: the one asked for, else their default, else their first. */
export async function findLocation(userId, locationId) {
  if (!locationId) {
    const doc = await defaultLocation(userId);
    return doc && withAltitude(toLocation(doc));
  }
  try {
    return withAltitude(toLocation(await ownLocation(userId, locationId)));
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

/** The engine needs an altitude; an older record may not have one. */
const withAltitude = (location) => ({ ...location, altitudeM: location.altitudeM ?? 0 });

/** One of the person's plans, with the thresholds stored when it was saved; null if not theirs. */
export async function findPlan(userId, planId) {
  try {
    return await getPlan(userId, planId);
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

/** The objects with their current element sets, in the order asked, and where they came from. */
export async function loadObjects(objectIds) {
  if (!objectIds.length) return { objects: [], meta: null };
  const { data, meta } = await trackingElementSets(objectIds);
  return {
    objects: data.map(({ objectId, ...object }) => ({ id: objectId, ...object })),
    meta,
  };
}

/** The cloud forecast at a location, or null when it cannot be had; the pass scores say so. */
export async function cloudPoints(location) {
  try {
    const { data, meta } = await cloudForecast({ lat: location.latitude, lon: location.longitude });
    return { points: data.points, meta };
  } catch {
    return null;
  }
}
