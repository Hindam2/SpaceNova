import { writeAudit } from '../../lib/audit.js';
import { getSettings, Setting } from '../../lib/settings.js';
import { check } from '../../lib/validate.js';
import { settingsSchema } from './schema.js';

const META = { source: 'settings', sourceLabel: 'Global thresholds' };

/** The thresholds in force. */
export async function readSettings() {
  return { data: await getSettings(), meta: META };
}

const isGroup = (value) => typeof value === 'object' && value !== null;

/** { turnaroundMinutes: 2, freshness: { freshHours: 24 } } as [['turnaroundMinutes', 2], ['freshness.freshHours', 24]]. */
function flatten(settings) {
  return Object.entries(settings).flatMap(([key, value]) =>
    isGroup(value)
      ? Object.entries(value).map(([name, inner]) => [`${key}.${name}`, inner])
      : [[key, value]],
  );
}

/** Lay the patch over the current settings, check the result as a whole, and store what changed. */
export async function updateSettings(actorId, patch) {
  const current = await getSettings();
  const merged = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    merged[key] = isGroup(value) ? { ...current[key], ...value } : value;
  }
  const next = check(settingsSchema, merged);

  const before = new Map(flatten(current));
  const changes = flatten(next).filter(([key, value]) => before.get(key) !== value);
  if (!changes.length) return { data: next, meta: META };

  const updatedAt = new Date();
  const changedKeys = new Set(changes.map(([key]) => key.split('.')[0]));
  await Setting.bulkWrite(
    [...changedKeys].map((key) => ({
      updateOne: {
        filter: { key },
        update: { $set: { value: next[key], updatedBy: actorId, updatedAt } },
        upsert: true,
      },
    })),
  );
  await writeAudit({
    actorId,
    action: 'threshold.update',
    targetRef: changes[0][0],
    detail: `Changed ${changes.map(([key, value]) => `${key}: ${before.get(key)} to ${value}`).join('; ')}.`,
  });
  return { data: next, meta: META };
}
