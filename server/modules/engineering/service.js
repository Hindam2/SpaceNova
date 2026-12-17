import { comparator, matchesQuery, paginate } from '../../../src/api/client.js';
import { DECAY_DISCLAIMER } from '../../../src/engine/decay.js';
import {
  decayEstimates,
  elementSetResiduals,
  RESIDUAL_NOTE,
} from '../../../src/engine/diagnostics.js';
import { freshnessOf } from '../../../src/engine/freshness.js';
import { ApiError } from '../../lib/errors.js';
import { getSettings } from '../../lib/settings.js';
import { activityNow, lowOrbitObjects, objectWithHistory } from './data.js';

/*
 * The engineering routes run src/engine/diagnostics.js unchanged, the same code as the fixture
 * module, so the Element sets and Decay watch screens give the same answers in either mode.
 */

/** Element-set history of one object with the residuals of each older set. */
export async function diagnostics(objectId, now = new Date()) {
  const [found, settings] = await Promise.all([objectWithHistory(objectId), getSettings()]);
  if (!found) throw new ApiError('Object not found.', { status: 404, code: 'not_found' });
  const { object, sets } = found;
  if (!sets.length) {
    throw new ApiError('No element set is stored for this object.', {
      status: 404,
      code: 'no_elements',
    });
  }

  return {
    data: {
      object: {
        id: object.id,
        name: object.name,
        noradId: object.noradId,
        intlDes: object.intlDes,
        orbitClass: object.orbitClass,
      },
      sets: sets.map((set) => ({ ...set, freshness: freshnessOf(set.epoch, now, settings) })),
      residuals: elementSetResiduals(sets, now, settings),
      referenceSetId: sets[0].id,
      note: RESIDUAL_NOTE,
    },
    meta: {
      source: 'engine',
      sourceLabel: 'Computed by the propagation engine',
      kind: 'computed',
      retrievedAt: now.toISOString(),
    },
  };
}

/** The decay estimate of every low-orbit object, filtered, sorted and paged as the screen asks. */
export async function decay({ q, status, sort, direction, page, pageSize }, now = new Date()) {
  const [objects, activity, settings] = await Promise.all([
    lowOrbitObjects(),
    activityNow(),
    getSettings(),
  ]);
  const rows = decayEstimates(objects, activity, now, settings)
    .filter((row) => matchesQuery(row, q, ['name', 'categoryLabel']))
    .filter((row) => !status.length || status.includes(row.status))
    .sort(comparator(sort, direction));

  return {
    data: {
      ...paginate(rows, { page, pageSize }),
      activity: activity
        ? { f107: activity.f107, kp: activity.kp, updatedAt: activity.updatedAt }
        : null,
      disclaimer: DECAY_DISCLAIMER,
    },
    meta: {
      source: 'engine',
      sourceLabel: 'Computed by the decay model',
      kind: 'computed',
      retrievedAt: now.toISOString(),
      degraded: !activity,
      degradedReason: activity
        ? null
        : 'No space weather has arrived yet, so average activity (F10.7 110, Kp 2) was assumed.',
      inputs: { spaceWeather: activity?.meta ?? null },
    },
  };
}
