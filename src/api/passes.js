/**
 * Pass prediction and observation planning (SRS module 5).
 *
 * Prediction runs through the engine in src/engine, so the numbers on screen
 * are genuinely computed rather than stored. The response carries the
 * thresholds that were applied, because a window is only meaningful alongside
 * the minimum elevation and twilight threshold used to find it. The server's
 * pass routes run the same planner (src/engine/planner.js), so both give the
 * same answers.
 */

import { db, cloudForecastFor } from '../mock/db.js';
import { passDetail, planHours, planWindows, predictPasses, thresholdsOf } from '../engine/planner.js';
import { call, envelope, ApiError } from './client.js';
// Saved locations and plans may be kept on the server (P3), so they are read through the modules
// the screens use. index.js imports this file; its exports are only read once a function runs.
import { live, locations as locationsApi, plans as plansApi } from './index.js';

async function locationFor(locationId) {
  const saved = live.locations ? (await locationsApi.list()).data : db().locations;
  const location =
    saved.find((l) => l.id === locationId) ?? saved.find((l) => l.isDefault) ?? saved[0];
  if (!location) {
    throw new ApiError('Save an observer location first.', { status: 409, code: 'no_location' });
  }
  return location;
}

const ENGINE = { source: 'engine', sourceLabel: 'Computed by the propagation engine', kind: 'computed' };

async function predict(query) {
  const { objectIds = [], locationId, hours = 72, visibleOnly = false, minScore = 0, thresholds } = query;
  const store = db();
  const location = await locationFor(locationId);
  const forecast = cloudForecastFor(location.id);
  const now = new Date();
  const result = predictPasses({
    objects: objectIds.map((id) => store.objectsById.get(id)).filter(Boolean),
    location,
    settings: store.settings,
    hours,
    visibleOnly,
    minScore,
    thresholds: thresholds ?? {},
    cloudCoverAt: (date) => forecast.at(date),
    now,
  });

  return envelope(
    {
      passes: result.passes,
      refused: result.refused,
      alwaysUp: result.alwaysUp,
      counts: result.counts,
      location,
    },
    {
      ...ENGINE,
      retrievedAt: now.toISOString(),
      degraded: result.degraded,
      degradedReason: result.degraded
        ? 'No cloud forecast beyond the provider horizon. The cloud term was dropped and the score renormalised.'
        : null,
      thresholds: thresholdsOf(result.config),
    },
  );
}

export const passes = {
  /**
   * Predict passes for a set of objects over one observer location.
   *
   * @param {object} query
   * @param {string[]} query.objectIds
   * @param {string} [query.locationId]
   * @param {number} [query.hours]
   * @param {boolean} [query.visibleOnly]
   * @param {number} [query.minScore]
   * @param {object} [query.thresholds]
   */
  predict(query) {
    return call(() => predict(query), { scale: 1.4 });
  },

  /** One pass, with the polar track for the drawing. */
  detail({ objectId, aos, locationId }) {
    return call(async () => {
      const store = db();
      const object = store.objectsById.get(objectId);
      if (!object) throw new ApiError('Object not found.', { status: 404, code: 'not_found' });

      const location = await locationFor(locationId);
      const forecast = cloudForecastFor(location.id);
      const found = passDetail({
        object,
        location,
        settings: store.settings,
        aos,
        cloudCoverAt: (date) => forecast.at(date),
      });
      if (found.error)
        throw new ApiError('Element set could not be parsed.', { status: 422, code: 'bad_elements' });
      if (!found.pass)
        throw new ApiError('That pass is no longer in the prediction window.', {
          status: 404,
          code: 'expired',
        });

      return envelope(
        { pass: found.pass, track: found.track, object, location },
        {
          ...ENGINE,
          thresholds: {
            minElevationDeg: found.config.minElevationDeg,
            twilightThresholdDeg: found.config.twilightThresholdDeg,
          },
        },
      );
    }, { scale: 1.2 });
  },

  /**
   * Build the ranked windows of a saved plan, with the conflict resolution of
   * SRS A.9 applied so overlapping windows are reported rather than hidden.
   */
  plan(planId) {
    return call(async () => {
      const store = db();
      const plan = live.plans
        ? (await plansApi.get(planId)).data
        : store.plans.find((p) => p.id === planId);
      if (!plan) throw new ApiError('Plan not found.', { status: 404, code: 'not_found' });

      const objectIds = [...new Set(plan.objectIds)];
      const { data, meta } = await predict({
        objectIds,
        locationId: plan.locationId,
        hours: planHours(plan),
        visibleOnly: plan.visibleOnly,
        minScore: plan.minScore,
      });
      const { kept, dropped } = planWindows(data, store.settings);

      return envelope(
        {
          plan,
          windows: kept,
          conflicts: dropped,
          refused: data.refused,
          alwaysUp: data.alwaysUp,
          counts: { ...data.counts, kept: kept.length, dropped: dropped.length },
          objectIds,
        },
        { ...meta, turnaroundMinutes: store.settings.turnaroundMinutes },
      );
    }, { scale: 0.2 });
  },

  /** Cloud-cover forecast points for a location, for the planner chart. */
  cloudForecast(locationId) {
    return call(() => {
      const forecast = cloudForecastFor(locationId);
      const points = forecast.points
        .filter((_, i) => i % 3 === 0)
        .map((p) => ({ t: new Date(p.t).toISOString(), cover: p.available ? p.cover : null, available: p.available }));
      const horizon = forecast.points.findLast((p) => p.available);
      return envelope(
        { points, horizonAt: horizon ? new Date(horizon.t).toISOString() : null },
        {
          source: 'fixture-weather',
          sourceLabel: 'Cloud forecast provider (fixture)',
          degraded: true,
          degradedReason: 'The provider returns no forecast beyond seven days.',
        },
      );
    }, { scale: 0.5 });
  },

  /**
   * The "Will I see it?" estimate (AI 1). It needs the model service behind the server, so
   * with the fixtures it is hidden: the screens show nothing rather than an invented figure.
   */
  successChance() {
    return call(() =>
      envelope(
        { available: false, reason: 'The success estimate needs the server and its model service.', estimates: [] },
        { source: 'pass-success-model', sourceLabel: 'Pass-success model', kind: 'estimated' },
      ),
    );
  },
};
