import { DEGRADED_MODE_RULES, SOURCE_HEALTH } from '../../../src/mock/ops.js';
import { writeAudit } from '../../lib/audit.js';
import { ApiError } from '../../lib/errors.js';
import { findPage } from '../../lib/query.js';
import { getSettings } from '../../lib/settings.js';
import { SpaceObject } from '../catalog/schema.js';
import { elementsDelivered, search } from '../catalog/service.js';
import { RateLimited } from '../ingest/http.js';
import { CacheEntry, DataSource } from '../ingest/schema.js';
import { runSource } from '../ingest/service.js';
import { intervalMinutes, SOURCES } from '../ingest/sources.js';

/** The states a source can be in. A new one is shown as pending until its first run ends. */
export const HEALTH = {
  pending: {
    label: 'Not run yet',
    tone: 'default',
    description: 'No run has ended yet, so the screens show the fixtures.',
  },
  ...SOURCE_HEALTH,
};

const HOUR = 3_600_000;
const ORDER = SOURCES.map((source) => source._id);

/** A source as the Data sources screen reads it. */
export function toRow(source, settings, now = new Date()) {
  const health = source.health ?? {};
  const status = HEALTH[health.status] ? health.status : 'pending';
  const interval = intervalMinutes(source, settings);
  const age = health.lastSuccessAt ? Math.round((now - health.lastSuccessAt) / 60_000) : null;
  const within = (moments = [], hours) => moments.filter((at) => now - at < hours * HOUR).length;
  const latencies = health.latenciesMs ?? [];

  return {
    id: source._id,
    name: source.name,
    kind: source.kind,
    endpoint: source.endpoint,
    licence: source.licence,
    ttlMinutes: interval,
    rateLimitPerHour: source.rateLimitPerHour,
    enabled: source.enabled,
    health: status,
    healthLabel: HEALTH[status].label,
    healthTone: HEALTH[status].tone,
    lastSuccessAt: health.lastSuccessAt ?? null,
    lastAttemptAt: health.lastAttemptAt ?? null,
    nextRefreshAt: source.onDemand ? null : (health.nextRunAt ?? null),
    cacheAgeMinutes: age,
    servingFromCache: age !== null && age > interval,
    recordsStored: health.recordsStored ?? 0,
    requestsLastHour: within(health.requests, 1),
    failuresLastDay: within(health.failures, 24),
    validationFailuresLastDay: within(health.validationFailures, 24),
    meanLatencyMs: latencies.length
      ? Math.round(latencies.reduce((sum, ms) => sum + ms, 0) / latencies.length)
      : null,
    notes:
      status !== 'nominal' && health.lastError
        ? health.lastError
        : source.onDemand
          ? `Asked when a screen needs a place, then kept for ${interval} minutes.`
          : null,
  };
}

const META = { source: 'datasources', sourceLabel: 'Ingestion health' };

/** Every source with its health, in the shape of admin.dataSources() in src/api/admin.js. */
export async function dataSources(now = new Date()) {
  const settings = await getSettings();
  const sources = (await DataSource.find().lean())
    .sort((a, b) => ORDER.indexOf(a._id) - ORDER.indexOf(b._id))
    .map((source) => toRow(source, settings, now));
  const count = (test) => sources.filter(test).length;
  const data = {
    sources,
    health: HEALTH,
    degradedModeRules: DEGRADED_MODE_RULES,
    degradedModeLimitHours: settings.degradedModeLimitHours,
    summary: {
      nominal: count((source) => source.health === 'nominal'),
      degraded: count((source) => ['degraded', 'rate-limited'].includes(source.health)),
      offline: count((source) => source.health === 'offline'),
      servingFromCache: count((source) => source.servingFromCache),
    },
  };
  return { data, meta: META };
}

/* ------------------------------------------------- actions on a source --- */

async function findSource(id) {
  const source = await DataSource.findById(id).lean();
  if (!source) throw new ApiError('Data source not found.', { status: 404, code: 'not_found' });
  return source;
}

async function sourceRow(id) {
  const [settings, source] = await Promise.all([getSettings(), findSource(id)]);
  return { data: toRow(source, settings), meta: META };
}

/** Switch a source on or off. One that is off is never asked, and what it stored grows older. */
export async function setEnabled(actorId, id, { enabled }) {
  const before = await findSource(id);
  if (before.enabled !== enabled) {
    await DataSource.updateOne({ _id: id }, { enabled });
    await writeAudit({
      actorId,
      action: enabled ? 'source.enable' : 'source.disable',
      targetRef: id,
      detail: `${before.name} switched ${enabled ? 'on' : 'off'}.`,
    });
  }
  return sourceRow(id);
}

/** Run a source now instead of at its time. A failed run is in the audit log as well as its health. */
export async function runNow(actorId, id) {
  const source = await findSource(id);
  if (!source.enabled) {
    throw new ApiError('Switch the source on before running it.', {
      status: 409,
      code: 'disabled',
    });
  }
  if (source.onDemand) {
    throw new ApiError(`${source.name} is asked about a place when a screen needs one.`, {
      status: 409,
      code: 'on_demand',
    });
  }

  let stored;
  try {
    stored = await runSource(id);
  } catch (error) {
    // Refused before it started: not found, rate limited or running already.
    if (error instanceof ApiError) throw error;
    const detail = `Fetching from ${source.name} failed (${error.message}).`;
    await writeAudit({ actorId, action: 'ingest.run', targetRef: id, detail });
    const limited = error instanceof RateLimited;
    throw new ApiError(`${detail} What it stored before is still served.`, {
      status: limited ? 429 : 503,
      code: limited ? 'rate_limited' : 'upstream_unavailable',
    });
  }
  await writeAudit({
    actorId,
    action: 'ingest.run',
    targetRef: id,
    detail: `Fetched from ${source.name}: ${stored} records new or changed.`,
  });
  return sourceRow(id);
}

/** Remove a source's cache entries and make its next run due. The records it stored stay. */
export async function purgeCache(actorId, id) {
  const source = await findSource(id);
  const { deletedCount } = await CacheEntry.deleteMany({ sourceId: id });
  await DataSource.updateOne({ _id: id }, { 'health.nextRunAt': new Date() });
  await writeAudit({
    actorId,
    action: 'cache.purge',
    targetRef: id,
    detail: `Removed ${deletedCount} cache entries of ${source.name}. The next run fetches them again.`,
  });
  return sourceRow(id);
}

/* ------------------------------------------------- catalogue records --- */

const FIELD_NAMES = {
  name: 'Name',
  operator: 'Operator',
  country: 'Registry',
  status: 'State',
  standardMagnitude: 'Standard magnitude',
};
const shown = (value) => (value === null || value === undefined ? 'nothing' : `"${value}"`);

/** One page of every record, the ones no provider delivered included, as admin.catalogue(). */
export async function catalogue({ q, sort, direction, ...page }) {
  const found = await findPage(
    SpaceObject.find(search(q, ['name', 'intlDes', 'operator']))
      .sort({ [sort]: direction, _id: 1 })
      .collation({ locale: 'en' }),
    page,
  );
  return {
    data: { ...found, rows: found.rows.map(({ _id, ...object }) => ({ id: _id, ...object })) },
    meta: {
      source: 'spaceobjects',
      sourceLabel: 'Catalogue administration',
      kind: (await elementsDelivered()) ? 'provider' : 'fixture',
    },
  };
}

/**
 * Correct a record's metadata, with an audit entry for each field changed. A corrected field is
 * not changed by a provider afterwards.
 */
export async function updateObject(actorId, id, patch) {
  const object = await SpaceObject.findById(id);
  if (!object) throw new ApiError('Object not found.', { status: 404, code: 'not_found' });

  const entries = [];
  for (const [field, value] of Object.entries(patch)) {
    const next = value === '' ? null : value;
    if ((object[field] ?? null) === next) continue;
    entries.push(`${FIELD_NAMES[field]} changed from ${shown(object[field])} to ${shown(next)}.`);
    object[field] = next;
    object.correctedFields.addToSet(field);
  }
  await object.save();
  for (const detail of entries) {
    await writeAudit({ actorId, action: 'catalog.edit', targetRef: id, detail });
  }
  const { _id, ...record } = object.toObject();
  return {
    data: { id: _id, ...record },
    meta: { source: 'spaceobjects', sourceLabel: 'Catalogue administration' },
  };
}
