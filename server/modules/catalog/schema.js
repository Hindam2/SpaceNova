import Joi from 'joi';
import mongoose from 'mongoose';
import { paging } from '../../lib/query.js';

const { Schema } = mongoose;

/* ------------------------------------------------- collections (SRS C.3) --- */

/** An element set as stored, and as copied onto its object while it is the newest. */
const ELEMENT_SET = {
  noradId: Number,
  line1: String,
  line2: String,
  epoch: Date,
  elsetNumber: Number,
  source: String,
  sourceLabel: String,
  retrievedAt: Date,
  inclination: Number,
  raan: Number,
  eccentricity: Number,
  argPerigee: Number,
  meanAnomaly: Number,
  meanMotion: Number,
  bstar: Number,
  revNumber: Number,
  apogeeKm: Number,
  perigeeKm: Number,
  semiMajorAxisKm: Number,
  periodMinutes: Number,
};

export const SpaceObject = mongoose.model(
  'SpaceObject',
  new Schema(
    {
      _id: String,
      noradId: { type: Number, required: true, unique: true },
      intlDes: String,
      name: String,
      category: String,
      categoryLabel: String,
      type: String,
      operator: String,
      country: String,
      launchDate: String,
      status: String,
      orbitClass: String,
      standardMagnitude: Number,
      massKg: Number,
      rcsM2: Number,
      bands: [String],
      downlinkHz: Number,
      // The newest element set, so a list needs no second query.
      elementSet: new Schema({ id: String, ...ELEMENT_SET }, { _id: false }),
      apogeeKm: Number,
      perigeeKm: Number,
      periodMinutes: Number,
      inclination: Number,
      eccentricity: Number,
      /** The source that delivered the current element set: fixture-catalogue until a provider does. */
      dataSource: String,
      trackable: Boolean,
      /** The fields an Admin corrected, which a provider no longer changes. */
      correctedFields: [String],
    },
    { versionKey: false },
  )
    // Lists are sorted by name the way a person reads it, so the index has the same collation.
    .index({ name: 1 }, { collation: { locale: 'en' } }),
  'spaceobjects',
);

export const ElementSet = mongoose.model(
  'ElementSet',
  new Schema(
    {
      _id: String,
      objectId: { type: String, required: true },
      ...ELEMENT_SET,
      // Removed 30 days after it is too old to propagate (SRS C.4). Generated sets have none.
      deleteAt: { type: Date, expires: 0 },
    },
    { versionKey: false },
  ).index({ objectId: 1, epoch: -1 }, { unique: true }),
  'elementsets',
);

/* ------------------------------------------------------------- requests --- */

const words = Joi.array().items(Joi.string().max(60)).single().default([]);
const ids = Joi.array().items(Joi.string().max(100)).single().max(100);

/** The filters, sorting and paging of catalog.list() in src/api/catalog.js. */
export const objectsQuery = Joi.object({
  q: Joi.string().trim().max(100).allow(''),
  category: words,
  orbitClass: words,
  country: words,
  type: words,
  status: words,
  perigeeMaxKm: Joi.number(),
  inclinationMin: Joi.number(),
  objectIds: ids,
  sort: Joi.valid(
    'name',
    'noradId',
    'intlDes',
    'categoryLabel',
    'orbitClass',
    'country',
    'operator',
    'status',
    'launchDate',
    'perigeeKm',
    'apogeeKm',
    'inclination',
    'periodMinutes',
    'standardMagnitude',
  ).default('name'),
  direction: Joi.valid('asc', 'desc').default('asc'),
  ...paging(25),
});

export const suggestQuery = Joi.object({
  q: Joi.string().trim().max(100).allow(''),
  limit: Joi.number().integer().min(1).max(50).default(12),
});

export const trackingQuery = Joi.object({ objectIds: ids.default([]) });
