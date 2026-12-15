import Joi from 'joi';
import mongoose from 'mongoose';
import { paging } from '../../lib/query.js';

const { Schema } = mongoose;

/* ------------------------------------------------- collections (SRS C.3) --- */

export const Launch = mongoose.model(
  'Launch',
  new Schema(
    {
      // The provider's id, so the same launch is the same record run after run.
      _id: String,
      name: String,
      payloadName: String,
      payloadKind: String,
      description: String,
      provider: String,
      providerCountry: String,
      vehicle: String,
      padName: String,
      padLocation: String,
      padLatitude: Number,
      padLongitude: Number,
      net: Date,
      windowStart: Date,
      windowClose: Date,
      windowMinutes: Number,
      destination: String,
      status: String,
      statusLabel: String,
      statusTone: String,
      probability: Number,
      webcast: Boolean,
      payloadMassKg: Number,
      orbitTargetKm: Number,
      reused: Boolean,
      updatedAt: Date,
      /** The data source, or "fixture" for the seeded schedule. */
      sourceId: String,
    },
    { versionKey: false },
  ),
  'launches',
);

/* ------------------------------------------------------------- requests --- */

const words = Joi.array().items(Joi.string().max(100)).single().default([]);

/** The filters, sorting and paging of launches.list() in src/api/launches.js. */
export const launchesQuery = Joi.object({
  q: Joi.string().trim().max(100).allow(''),
  provider: words,
  statusKey: words,
  payloadKind: words,
  upcoming: Joi.boolean(),
  sort: Joi.valid(
    'net',
    'name',
    'provider',
    'vehicle',
    'destination',
    'statusKey',
    'probability',
  ).default('net'),
  direction: Joi.valid('asc', 'desc').default('asc'),
  ...paging(20),
});

export const nextQuery = Joi.object({ count: Joi.number().integer().min(1).max(20).default(4) });
