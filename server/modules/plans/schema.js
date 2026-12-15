import Joi from 'joi';
import mongoose from 'mongoose';

/**
 * An observation plan (SRS 5.5): a site, a span and the objects to watch. The thresholds in force
 * when it was saved go with it, so it reopens with the same rules. Its windows are computed when
 * it is opened (Person 4), never stored.
 */
const planSchema = new mongoose.Schema(
  {
    _id: String,
    userId: { type: String, required: true },
    name: { type: String, required: true },
    locationId: { type: String, required: true },
    objectIds: { type: [String], required: true },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    spanDays: { type: Number, required: true },
    thresholds: {
      minElevationDeg: Number,
      twilightThresholdDeg: Number,
      propagationHorizonDays: Number,
      minScore: Number,
      visibleOnly: Boolean,
    },
    status: { type: String, default: 'draft' },
    notes: { type: String, default: '' },
    createdAt: Date,
  },
  { versionKey: false },
);
planSchema.index({ userId: 1, createdAt: -1 });
planSchema.index({ userId: 1, locationId: 1 });

export const Plan = mongoose.model('Plan', planSchema);

const NAME = 'Give the plan a name.';
const name = Joi.string()
  .trim()
  .min(2)
  .max(80)
  .messages({ 'string.empty': NAME, 'string.min': NAME });
const notes = Joi.string().trim().allow('').max(2000);

export const planBody = Joi.object({
  name: name.required(),
  locationId: Joi.string().required().messages({ 'string.empty': 'Choose an observer location.' }),
  objectIds: Joi.array().items(Joi.string()).min(1).max(50).unique().required().messages({
    'array.min': 'Choose at least one object to watch.',
    'array.max': 'A plan watches at most 50 objects.',
  }),
  startsAt: Joi.date().iso(),
  spanDays: Joi.number().integer().min(1).max(30).default(1),
  minScore: Joi.number().min(0).max(100).default(0),
  visibleOnly: Joi.boolean().default(true),
  notes: notes.default(''),
});

// A saved plan is renamed or annotated. Changing what it watches is a new plan.
export const planPatch = Joi.object({ name, notes }).min(1);
