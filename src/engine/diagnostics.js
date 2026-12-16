/**
 * Element-set diagnostics and decay estimates for a set of objects (P5), shared by the fixture
 * module (src/api/engineering.js) and the server (server/modules/engineering), so both give the
 * same answers. Pure: the caller supplies the objects, the history and the space weather.
 */

import { DEFAULTS } from './defaults.js';
import { estimateDecay } from './decay.js';
import { freshnessOf } from './freshness.js';
import { satrecFor, stateAt } from './propagate.js';

/** Great-circle distance between two geodetic points, in km. */
export function haversine(lat1, lon1, lat2, lon2) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

export const RESIDUAL_NOTE =
  'Residuals compare each older element set against the newest one propagated to the same instant. ' +
  'They are an internal consistency measure, not a comparison against an independent ephemeris.';

/**
 * How far each older element set puts the object from where the newest one puts it, now.
 * The difference grows with epoch age; it is what the freshness penalty of A.7 is about.
 *
 * @param {Array<{id: string, epoch: Date|string, line1: string, line2: string}>} history Newest first.
 */
export function elementSetResiduals(history, now = new Date(), config = DEFAULTS) {
  const [reference, ...older] = history;
  const referenceState = reference ? stateAt(satrecFor(reference.line1, reference.line2), now) : null;

  return older.map((set) => {
    const state = stateAt(satrecFor(set.line1, set.line2), now);
    const freshness = freshnessOf(set.epoch, now, config);
    if (!state || !referenceState) {
      return { elementSetId: set.id, epoch: set.epoch, freshness, positionErrorKm: null };
    }
    const dx = state.eci.x - referenceState.eci.x;
    const dy = state.eci.y - referenceState.eci.y;
    const dz = state.eci.z - referenceState.eci.z;
    return {
      elementSetId: set.id,
      epoch: set.epoch,
      epochAgeHours: freshness.ageHours,
      freshness,
      positionErrorKm: Math.sqrt(dx * dx + dy * dy + dz * dz),
      groundErrorKm: haversine(state.latitude, state.longitude, referenceState.latitude, referenceState.longitude),
      altitudeErrorKm: state.altitudeKm - referenceState.altitudeKm,
      predictedBandKm: freshness.estimatedErrorKm,
    };
  });
}

/**
 * The decay estimate of A.10 for every low-orbit object, with the activity it used.
 *
 * @param {object[]} objects Catalog records with orbitClass and elementSet { meanMotion, eccentricity, bstar, epoch }.
 * @param {{ f107: number|null, kp: number|null }} activity The space weather of the day.
 */
export function decayEstimates(objects, activity, now = new Date(), config = DEFAULTS) {
  const f107 = activity?.f107 ?? undefined;
  const kp = activity?.kp ?? undefined;
  return objects
    .filter((object) => object.orbitClass === 'LEO' && object.elementSet)
    .map((object) => ({
      objectId: object.id,
      name: object.name,
      noradId: object.noradId,
      orbitClass: object.orbitClass,
      categoryLabel: object.categoryLabel,
      type: object.type,
      bstar: object.elementSet.bstar,
      freshness: freshnessOf(object.elementSet.epoch, now, config),
      ...estimateDecay({
        meanMotion: object.elementSet.meanMotion,
        eccentricity: object.elementSet.eccentricity ?? object.eccentricity,
        bstar: object.elementSet.bstar,
        f107,
        kp,
        now,
      }),
    }));
}
