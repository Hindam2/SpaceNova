/**
 * The features of the "Will I see it?" model (AI 1), computed the same way for training
 * (ai/ml/generate-data.mjs) and for serving (server/modules/passes), so the model never sees
 * a feature computed two different ways.
 */

import { gmstFor } from './propagate.js';
import { DEG, RAD, moonLookAngles, moonPhase } from './sun.js';

/** The feature columns, in the order the model service expects them. */
export const FEATURES = [
  'maxElevation',
  'durationMinutes',
  'magnitude',
  'sunElevation',
  'moonIllumination',
  'moonSeparation',
  'cloudCover',
  'bortleClass',
  'elementSetAgeHours',
];

/** Angle between two directions on the sky, each given as azimuth and elevation in degrees. */
export function angularSeparation(az1, el1, az2, el2) {
  const cos =
    Math.sin(el1 * DEG) * Math.sin(el2 * DEG) +
    Math.cos(el1 * DEG) * Math.cos(el2 * DEG) * Math.cos((az1 - az2) * DEG);
  return Math.acos(Math.min(1, Math.max(-1, cos))) * RAD;
}

/**
 * One feature row for a predicted pass.
 *
 * @param {object} pass A pass record from findPasses (or the same fields sent by a screen).
 * @param {{ latitude: number, longitude: number, bortleClass?: number }} location
 * @returns {Record<string, number|null>} null marks a value the model has to do without.
 */
export function passFeatures(pass, location) {
  const tca = new Date(pass.tca);
  const observer = { latitude: location.latitude, longitude: location.longitude };
  const moon = moonLookAngles(tca, observer, gmstFor(tca));
  const phase = moonPhase(tca);
  const number = (value) => (value === null || value === undefined || Number.isNaN(value) ? null : Number(value));

  return {
    maxElevation: number(pass.maxElevation),
    durationMinutes: number(pass.durationSeconds / 60),
    magnitude: number(pass.magnitude),
    sunElevation: number(pass.sunElevation),
    // A Moon below the horizon brightens nothing, whatever its phase.
    moonIllumination: moon.elevation > 0 ? phase.illumination : 0,
    moonSeparation: angularSeparation(pass.azimuthTca, pass.maxElevation, moon.azimuth, moon.elevation),
    cloudCover: number(pass.cloudCover),
    bortleClass: number(location.bortleClass),
    elementSetAgeHours: number(pass.freshness?.ageHours),
  };
}
