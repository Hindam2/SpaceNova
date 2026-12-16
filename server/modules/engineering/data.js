import { ElementSet, SpaceObject } from '../catalog/schema.js';
import { summary } from '../space-weather/service.js';

/*
 * What the engineering routes read from P2: the catalog, the element-set history and the space
 * weather. Nothing here writes to them (plan section 03, rule 5).
 */

/** One object with every stored element set, newest first. */
export async function objectWithHistory(objectId) {
  const object = await SpaceObject.findById(objectId).lean();
  if (!object) return null;
  const sets = await ElementSet.find({ objectId }, { objectId: 0, deleteAt: 0 })
    .sort({ epoch: -1 })
    .lean();
  const { _id, ...rest } = object;
  return {
    object: { id: _id, ...rest },
    sets: sets.map(({ _id: id, ...set }) => ({ id, ...set })),
  };
}

const DECAY_FIELDS = 'name noradId orbitClass categoryLabel type eccentricity elementSet';

/** Every low-orbit object with its current element set. */
export async function lowOrbitObjects() {
  const rows = await SpaceObject.find({ orbitClass: 'LEO' }, DECAY_FIELDS).lean();
  return rows.map(({ _id, ...object }) => ({ id: _id, ...object }));
}

/** The day's F10.7 and Kp, or null when no space weather has arrived yet. */
export async function activityNow() {
  try {
    const { data, meta } = await summary();
    return { f107: data.f107, kp: data.kp, updatedAt: data.updatedAt, meta };
  } catch {
    return null;
  }
}
