import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const { Schema } = mongoose;

/* ------------------------------------------------- collections (SRS C.3) --- */

export const DataSource = mongoose.model(
  'DataSource',
  new Schema(
    {
      _id: String,
      name: String,
      kind: String,
      endpoint: String,
      licence: String,
      ttlMinutes: Number,
      rateLimitPerHour: Number,
      enabled: Boolean,
      /** Asked when a screen needs it, such as cloud cover for a place, instead of on a schedule. */
      onDemand: Boolean,
      health: {
        status: String,
        lastAttemptAt: Date,
        lastSuccessAt: Date,
        lastFailureAt: Date,
        lastError: String,
        nextRunAt: Date,
        rateLimitedUntil: Date,
        /** Records stored since the seed, new or changed ones only. */
        recordsStored: Number,
        // Recent moments and timings, kept short: the screen counts the last hour or day of them.
        requests: [Date],
        failures: [Date],
        validationFailures: [Date],
        latenciesMs: [Number],
      },
    },
    { versionKey: false },
  ),
  'datasources',
);

/** Where one stored record came from. Append-only (SRS C.4). */
export const ProvenanceRecord = mongoose.model(
  'ProvenanceRecord',
  new Schema(
    {
      _id: { type: String, default: randomUUID },
      /** "<collection>/<id>" of the record. */
      recordRef: { type: String, required: true, index: true },
      sourceId: String,
      endpoint: String,
      retrievedAt: Date,
      licence: String,
    },
    { versionKey: false },
  ),
  'provenancerecords',
);

/** A response kept whole, because it is not a record of its own: flares, ejections, cloud cover. */
export const CacheEntry = mongoose.model(
  'CacheEntry',
  new Schema(
    {
      /** "<source id>:<key>". */
      _id: String,
      sourceId: { type: String, required: true, index: true },
      payload: Schema.Types.Mixed,
      retrievedAt: Date,
      /** The end of its time to live. After it, degraded mode serves it with a banner. */
      expiresAt: Date,
      // Kept at most seven days (SRS 6.9.3).
      deleteAt: { type: Date, expires: 0 },
    },
    { versionKey: false },
  ),
  'cacheentries',
);
