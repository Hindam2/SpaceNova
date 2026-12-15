import { DEGRADED_MODE_RULES, SOURCE_HEALTH } from '../../../src/mock/ops.js';
import { getSettings } from '../../lib/settings.js';
import { DataSource } from '../ingest/schema.js';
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

/** Every source with its health, in the shape of admin.dataSources() in src/api/admin.js. */
export async function dataSources(now = new Date()) {
  const settings = await getSettings();
  const sources = (await DataSource.find().lean())
    .sort((a, b) => ORDER.indexOf(a._id) - ORDER.indexOf(b._id))
    .map((source) => toRow(source, settings, now));
  const count = (test) => sources.filter(test).length;
  return {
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
}
