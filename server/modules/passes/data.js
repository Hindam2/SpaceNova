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

/** How long a prediction waits for the cloud forecast before scoring without it. */
export const CLOUD_WAIT_MS = 1000;

/**
 * The cloud forecast at a location, or null when it cannot be had in time; the pass scores say so.
 * When no fresh forecast is cached, P2's cloudForecast asks Open-Meteo and retries a failure after
 * 2 and 10 seconds. A prediction does not wait for that: it uses the forecast if it comes within
 * CLOUD_WAIT_MS, and otherwise scores without the cloud term while the fetch finishes in the
 * background and fills the cache for the next request.
 */
export async function cloudPoints(location, waitMs = CLOUD_WAIT_MS) {
  const lookup = cloudForecast({ lat: location.latitude, lon: location.longitude }).then(
    ({ data, meta }) => ({ points: data.points, meta }),
    () => null,
  );
  let timer;
  const tooSlow = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), waitMs);
  });
  try {
    return await Promise.race([lookup, tooSlow]);
  } finally {
    clearTimeout(timer);
  }
}
