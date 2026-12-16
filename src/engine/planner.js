/**
 * Pass prediction for a set of objects over one observer location, shared by the fixture
 * module (src/api/passes.js) and the server (server/modules/passes), so both give the same
 * answers. Pure: the caller supplies the objects, the location, the settings and the cloud
 * forecast.
 */

import { DEFAULTS } from './defaults.js';
import { freshnessOf } from './freshness.js';
import { findPasses, passTrack } from './passes.js';
import { elevationAt, lookAngles, observerGd, satrecFor } from './propagate.js';
import { resolveConflicts } from './score.js';

/** The observer record the engine reads, from a saved location. */
export function observerOf(location) {
  return {
    latitude: location.latitude,
    longitude: location.longitude,
    altitudeM: location.altitudeM ?? 0,
    horizonMask: location.horizonMask,
  };
}

/** The settings in force for one location, with the planner's own overrides on top. */
export function configFor(location, settings = DEFAULTS, overrides = {}) {
  return {
    ...settings,
    minElevationDeg:
      overrides.minElevationDeg ?? location.minElevationDeg ?? settings.minElevationDeg,
    twilightThresholdDeg: overrides.twilightThresholdDeg ?? settings.twilightThresholdDeg,
    requireIllumination: overrides.requireIllumination ?? settings.requireIllumination,
  };
}

/** The thresholds a response carries, because a window means nothing without them. */
export const thresholdsOf = (config) => ({
  minElevationDeg: config.minElevationDeg,
  twilightThresholdDeg: config.twilightThresholdDeg,
  requireIllumination: config.requireIllumination,
  propagationHorizonDays: config.propagationHorizonDays,
  coarseStepSeconds: config.coarseStepSeconds,
  refineToleranceSeconds: config.refineToleranceSeconds,
  cloudCoverThreshold: config.cloudCoverThreshold,
});

/**
 * Whether an object stays above the minimum elevation for the whole window, as a
 * geostationary satellite does. findPasses lists no pass for it because it never sets.
 */
function staysUp(satrec, observer, start, hours, config) {
  const gd = observerGd(observer);
  for (let h = 0; h <= hours; h += 1) {
    const elevation = elevationAt(satrec, new Date(start.getTime() + h * 3600000), gd);
    if (elevation === null || elevation < config.minElevationDeg) return false;
  }
  return true;
}

/**
 * Predict the passes of these objects over one location.
 *
 * @param {object} args
 * @param {object[]} args.objects Catalog records with elementSet { epoch, line1, line2 }.
 * @param {object} args.location A saved location (latitude, longitude, altitudeM, horizonMask, ...).
 * @param {object} [args.settings] The thresholds in force.
 * @param {(date: Date) => number|null} [args.cloudCoverAt]
 * @returns {{ passes, refused, alwaysUp, counts, config, degraded }}
 */
export function predictPasses({
  objects,
  location,
  settings = DEFAULTS,
  hours = 72,
  visibleOnly = false,
  minScore = 0,
  thresholds = {},
  cloudCoverAt,
  now = new Date(),
}) {
  const observer = observerOf(location);
  const config = configFor(location, settings, thresholds);
  const refused = [];
  const alwaysUp = [];
  const all = [];

  for (const object of objects) {
    const freshness = freshnessOf(object.elementSet.epoch, now, config);
    if (!freshness.usable) {
      // A.7: an expired element set is refused, and the refusal is reported, not dropped.
      refused.push({
        objectId: object.id,
        objectName: object.name,
        reason: 'Element set is beyond the propagation horizon.',
        freshness,
      });
      continue;
    }
    const satrec = satrecFor(object.elementSet.line1, object.elementSet.line2);
    if (!satrec) {
      refused.push({
        objectId: object.id,
        objectName: object.name,
        reason: 'Element set could not be parsed.',
        freshness,
      });
      continue;
    }

    const found = findPasses({ satrec, object, observer, start: now, hours, cloudCoverAt, config });
    if (!found.length && staysUp(satrec, observer, now, hours, config)) {
      const look = lookAngles(satrec, now, observer);
      alwaysUp.push({
        objectId: object.id,
        objectName: object.name,
        elevation: look.elevation,
        azimuth: look.azimuth,
        note: 'Above the minimum elevation for the whole window, so it has no pass to list.',
      });
    }
    all.push(
      ...found.map((p) => ({
        ...p,
        objectCategory: object.category,
        objectCategoryLabel: object.categoryLabel,
        locationId: location.id,
        locationName: location.name,
      })),
    );
  }

  const passes = all
    .filter((p) => (visibleOnly ? p.visibility.visible : true))
    .filter((p) => p.score >= minScore)
    .sort((a, b) => new Date(a.aos) - new Date(b.aos));
  const visible = all.filter((p) => p.visibility.visible).length;

  return {
    passes,
    refused,
    alwaysUp,
    counts: {
      total: all.length,
      visible,
      aboveHorizonOnly: all.length - visible,
      shown: passes.length,
    },
    config,
    degraded: all.some((p) => p.scoreDegraded),
  };
}

/**
 * One pass with its polar track. The pass nearest the asked acquisition time is taken, so a
 * link stays valid as the clock moves on. Returns null when it is no longer predicted.
 */
/** How far from the asked rise time a pass may be and still be the one asked for. */
const NEAR_MS = 3 * 3600000;

export function passDetail({ object, location, settings = DEFAULTS, aos, cloudCoverAt, now = new Date() }) {
  const observer = observerOf(location);
  const config = configFor(location, settings);
  const satrec = satrecFor(object.elementSet.line1, object.elementSet.line2);
  if (!satrec) return { error: 'bad_elements' };

  const target = new Date(aos);
  const start = new Date(target.getTime() - 3 * 3600000);
  const found = findPasses({
    satrec,
    object,
    observer,
    start: start > now ? start : now,
    hours: 12,
    cloudCoverAt,
    config,
  });
  // Only a pass near the asked time is that pass; one that is long gone is not replaced by the next.
  const offset = (p) => Math.abs(new Date(p.aos) - target);
  const pass = found.filter((p) => offset(p) <= NEAR_MS).sort((a, b) => offset(a) - offset(b))[0] ?? null;
  if (!pass) return { pass: null, config };
  return {
    pass: { ...pass, locationId: location.id, locationName: location.name },
    track: passTrack(satrec, observer, pass.aos, pass.los, 72),
    config,
  };
}

/** The windows of a plan: its predicted passes with the conflicts of A.9 resolved. */
export function planWindows(predicted, settings = DEFAULTS) {
  return resolveConflicts(predicted.passes, settings);
}

/** Hours between a plan's start and end, at least one. */
export const planHours = (plan) =>
  Math.max(1, Math.round((new Date(plan.endsAt) - new Date(plan.startsAt)) / 3600000));

/** A cloud-cover lookup from hourly { t, cover, available } points: the nearest point within 2 hours. */
export function cloudLookup(points = []) {
  const usable = points.filter((p) => p.available !== false && p.cover !== null && p.cover !== undefined);
  return (date) => {
    let best = null;
    for (const point of usable) {
      const distance = Math.abs(new Date(point.t) - date);
      if (distance <= 2 * 3600000 && (!best || distance < best.distance)) best = { distance, point };
    }
    return best ? best.point.cover : null;
  };
}
