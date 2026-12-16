import { FEATURES, passFeatures } from '../../../src/engine/pass-features.js';
import {
  cloudLookup,
  passDetail,
  planHours,
  planWindows,
  predictPasses,
  thresholdsOf,
} from '../../../src/engine/planner.js';
import { ApiError } from '../../lib/errors.js';
import { getSettings } from '../../lib/settings.js';
import { cloudPoints, findLocation, findPlan, loadObjects } from './data.js';

/*
 * The pass routes run the planner of src/engine unchanged, the same one the fixture module runs,
 * so a screen gives the same answer in either mode.
 */

const ENGINE = {
  source: 'engine',
  sourceLabel: 'Computed by the propagation engine',
  kind: 'computed',
};

async function locationOrFail(userId, locationId) {
  const location = await findLocation(userId, locationId);
  if (location) return location;
  throw locationId
    ? new ApiError('Location not found.', { status: 404, code: 'not_found' })
    : new ApiError('Add an observer location first.', { status: 422, code: 'no_location' });
}

/** The inputs every prediction needs, read in parallel. */
async function inputs(userId, objectIds, locationId) {
  const location = await locationOrFail(userId, locationId);
  const [settings, loaded] = await Promise.all([getSettings(), loadObjects(objectIds)]);
  // No forecast is needed when none of the objects can be predicted.
  const cloud = loaded.objects.length ? await cloudPoints(location) : null;
  return { location, settings, ...loaded, cloud };
}

function predictionMeta(result, objectsMeta, cloud, now) {
  const reasons = [];
  if (result.degraded) {
    reasons.push(
      cloud
        ? 'No cloud forecast beyond the provider horizon. The cloud term was dropped and the score renormalised.'
        : 'The cloud forecast cannot be had now. The cloud term was dropped and the score renormalised.',
    );
  }
  if (objectsMeta?.degraded) reasons.push(objectsMeta.degradedReason);
  return {
    ...ENGINE,
    retrievedAt: now.toISOString(),
    degraded: reasons.length > 0,
    degradedReason: reasons.join(' ') || null,
    thresholds: thresholdsOf(result.config),
    // Where the element sets came from, so the screen can show their age (G.2).
    inputs: { elementSets: objectsMeta, cloudForecast: cloud?.meta ?? null },
  };
}

export async function predict(user, query, now = new Date()) {
  const { location, settings, objects, meta, cloud } = await inputs(
    user.id,
    query.objectIds,
    query.locationId,
  );
  const result = predictPasses({
    objects,
    location,
    settings,
    hours: query.hours,
    visibleOnly: query.visibleOnly,
    minScore: query.minScore,
    thresholds: query.thresholds,
    cloudCoverAt: cloudLookup(cloud?.points),
    now,
  });
  return {
    data: {
      passes: result.passes,
      refused: result.refused,
      alwaysUp: result.alwaysUp,
      counts: result.counts,
      location,
    },
    meta: predictionMeta(result, meta, cloud, now),
  };
}

export async function detail(user, objectId, { aos, locationId }, now = new Date()) {
  const { location, settings, objects, meta, cloud } = await inputs(
    user.id,
    [objectId],
    locationId,
  );
  const [object] = objects;
  if (!object) throw new ApiError('Object not found.', { status: 404, code: 'not_found' });

  const found = passDetail({
    object,
    location,
    settings,
    aos,
    cloudCoverAt: cloudLookup(cloud?.points),
    now,
  });
  if (found.error) {
    throw new ApiError('Element set could not be parsed.', { status: 422, code: 'bad_elements' });
  }
  if (!found.pass) {
    throw new ApiError('That pass is no longer in the prediction window.', {
      status: 404,
      code: 'expired',
    });
  }
  return {
    data: { pass: found.pass, track: found.track, object, location },
    meta: {
      ...ENGINE,
      retrievedAt: now.toISOString(),
      thresholds: {
        minElevationDeg: found.config.minElevationDeg,
        twilightThresholdDeg: found.config.twilightThresholdDeg,
      },
      inputs: { elementSets: meta, cloudForecast: cloud?.meta ?? null },
    },
  };
}

/** The windows of a saved plan, computed now with the thresholds stored in the plan. */
export async function windows(user, planId, now = new Date()) {
  const plan = await findPlan(user.id, planId);
  if (!plan) throw new ApiError('Plan not found.', { status: 404, code: 'not_found' });

  const objectIds = [...new Set(plan.objectIds ?? [])];
  const { location, settings, objects, meta, cloud } = await inputs(
    user.id,
    objectIds,
    plan.locationId,
  );
  const stored = plan.thresholds ?? {};
  const result = predictPasses({
    objects,
    location,
    settings,
    hours: planHours(plan),
    visibleOnly: stored.visibleOnly ?? false,
    minScore: stored.minScore ?? 0,
    thresholds: {
      minElevationDeg: stored.minElevationDeg,
      twilightThresholdDeg: stored.twilightThresholdDeg,
    },
    cloudCoverAt: cloudLookup(cloud?.points),
    now,
  });
  const { kept, dropped } = planWindows(result, settings);

  return {
    data: {
      plan,
      windows: kept,
      conflicts: dropped,
      refused: result.refused,
      alwaysUp: result.alwaysUp,
      counts: { ...result.counts, kept: kept.length, dropped: dropped.length },
      objectIds,
    },
    meta: {
      ...predictionMeta(result, meta, cloud, now),
      turnaroundMinutes: settings.turnaroundMinutes,
    },
  };
}

/* ------------------------------------------------------------ AI 1 --- */

const MODEL = {
  source: 'pass-success-model',
  sourceLabel: 'Pass-success model',
  kind: 'estimated',
};
/** The success estimate is a nice-to-have: past this, the screen shows the pass without it. */
const ML_TIMEOUT_MS = 2000;

/**
 * "Will I see it?": the model's chance that the observer really sees each pass. The figure is
 * hidden, not guessed, whenever the model service cannot answer.
 */
export async function successChance(user, { locationId, passes }) {
  const location = await locationOrFail(user.id, locationId);
  const rows = passes.map((pass) => passFeatures(pass, location));
  const mlUrl = process.env.ML_URL;
  const hidden = (reason) => ({
    data: { available: false, reason, estimates: [] },
    meta: { ...MODEL, degraded: true, degradedReason: reason },
  });
  if (!mlUrl) return hidden('The model service is not configured (ML_URL).');

  let answer;
  try {
    const response = await fetch(`${mlUrl}/v1/pass-success`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        features: FEATURES,
        rows: rows.map((row) => FEATURES.map((name) => row[name])),
      }),
      signal: AbortSignal.timeout(ML_TIMEOUT_MS),
    });
    if (!response.ok) return hidden('The model service did not answer.');
    answer = await response.json();
  } catch {
    return hidden('The model service cannot be reached.');
  }

  return {
    data: {
      available: true,
      modelVersion: answer.modelVersion,
      // Until the model has learned from enough real logs it is marked experimental (plan task 11).
      experimental: answer.experimental,
      realLogCount: answer.realLogCount,
      label: 'AI estimate',
      estimates: passes.map((pass, i) => ({
        passId: pass.id,
        probability: answer.probabilities[i],
      })),
    },
    meta: { ...MODEL, modelVersion: answer.modelVersion },
  };
}
