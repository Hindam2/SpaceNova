import Joi from 'joi';
import mongoose from 'mongoose';
import { paging } from '../../lib/query.js';
import { typedNumber } from '../locations/schema.js';

export const OUTCOMES = {
  observed: { label: 'Observed', tone: 'good' },
  'clouded-out': { label: 'Clouded out', tone: 'warn' },
  missed: { label: 'Missed', tone: 'bad' },
  partial: { label: 'Partially observed', tone: 'warn' },
};

/**
 * One entry of a person's observation log (SRS 5.5). The object's name and the site are kept as
 * they were when it was logged, so editing or deleting the site later does not rewrite the log.
 */
const observationSchema = new mongoose.Schema(
  {
    _id: String,
    userId: { type: String, required: true },
    objectId: { type: String, required: true },
    objectName: String,
    noradId: Number,
    locationId: String,
    site: { name: String, latitude: Number, longitude: Number, altitude: Number },
    observedAt: { type: Date, required: true },
    outcome: { type: String, enum: Object.keys(OUTCOMES), required: true },
    predictedMaxElevation: Number,
    observedMaxElevation: Number,
    acquisitionErrorSeconds: Number,
    estimatedMagnitude: Number,
    // What the observer reported. The screens call it reportedMagnitude.
    magnitude: Number,
    cloudCover: Number,
    seeing: String,
    equipment: String,
    notes: String,
    // How old the newest element set was at the moment observed, for the accuracy study.
    elementSetAgeHours: Number,
    hasImage: Boolean,
  },
  { versionKey: false },
);
observationSchema.index({ userId: 1, observedAt: -1 });

export const Observation = mongoose.model('Observation', observationSchema);

/** The columns the log sorts by, and where each is stored. */
export const SORTS = {
  observedAt: 'observedAt',
  objectName: 'objectName',
  locationName: 'site.name',
  outcome: 'outcome',
  predictedMaxElevation: 'predictedMaxElevation',
  observedMaxElevation: 'observedMaxElevation',
  acquisitionErrorSeconds: 'acquisitionErrorSeconds',
  reportedMagnitude: 'magnitude',
  cloudCover: 'cloudCover',
  equipment: 'equipment',
};

export const logQuery = Joi.object({
  q: Joi.string().trim().allow('').max(100),
  outcome: Joi.array()
    .items(Joi.valid(...Object.keys(OUTCOMES)))
    .single()
    .default([]),
  objectId: Joi.string(),
  locationId: Joi.string(),
  sort: Joi.valid(...Object.keys(SORTS)).default('observedAt'),
  direction: Joi.valid('asc', 'desc').default('desc'),
  ...paging(20),
});

// Left empty, an optional figure is unknown.
const optional = (min, max, message) =>
  typedNumber(min, max, message).empty('').allow(null).default(null);
const ZONELESS = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?$/;
const ELEVATION = 'An elevation is between 0 and 90 degrees.';
const MAGNITUDE = 'A magnitude is between -30 and 30.';

export const entryBody = Joi.object({
  objectId: Joi.string().required().messages({ 'string.empty': 'Choose an object.' }),
  locationId: Joi.string().allow(''),
  // The form's time is labelled UTC and carries no zone: read it as UTC wherever the server runs.
  observedAt: Joi.any()
    .custom((value, helpers) => {
      const date = new Date(ZONELESS.test(value) ? `${value}Z` : value);
      return typeof value === 'string' && !Number.isNaN(date.getTime())
        ? date
        : helpers.error('field.time');
    })
    .messages({ 'field.time': 'Enter when it was, as a date and a time.' }),
  outcome: Joi.valid(...Object.keys(OUTCOMES)).default('observed'),
  predictedMaxElevation: optional(0, 90, ELEVATION),
  observedMaxElevation: optional(0, 90, ELEVATION),
  acquisitionErrorSeconds: optional(
    -3600,
    3600,
    'The acquisition error is within an hour either way.',
  ),
  estimatedMagnitude: optional(-30, 30, MAGNITUDE),
  reportedMagnitude: optional(-30, 30, MAGNITUDE),
  cloudCover: typedNumber(0, 1, 'Cloud cover is a fraction between 0 and 1.').empty('').default(0),
  seeing: Joi.valid('excellent', 'good', 'fair', 'poor').default('good'),
  equipment: Joi.string().trim().max(80).empty('').default('Naked eye'),
  notes: Joi.string().trim().allow('').max(2000).default(''),
});
