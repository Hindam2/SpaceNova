/**
 * What the browser and the server share about a response.
 *
 * Every answer is the envelope { data, meta }. SRS module 9 and section 6.9 require every value
 * on screen to carry its source and its age, and the degraded-mode rules require a visible
 * staleness banner when cached data is served past its time to live; `meta` carries both.
 */

export class ApiError extends Error {
  constructor(message, { status = 400, code = 'bad_request', fields = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

/**
 * Build the response envelope.
 *
 * @template T
 * @param {T} data
 * @param {object} [meta]
 * @returns {{ data: T, meta: object }}
 */
export function envelope(data, meta = {}) {
  const retrievedAt = meta.retrievedAt ?? new Date().toISOString();
  return {
    data,
    meta: {
      source: meta.source ?? 'fixture',
      sourceLabel: meta.sourceLabel ?? 'Bundled fixture',
      // 'computed' marks a value the engine derived rather than one that was
      // fetched. The interface must never present a computed value as measured.
      kind: meta.kind ?? 'fixture',
      retrievedAt,
      cached: meta.cached ?? false,
      cacheAgeMinutes: meta.cacheAgeMinutes ?? null,
      degraded: meta.degraded ?? false,
      degradedReason: meta.degradedReason ?? null,
      thresholds: meta.thresholds ?? null,
      ...meta,
    },
  };
}
