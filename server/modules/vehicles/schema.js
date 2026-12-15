import Joi from 'joi';
import mongoose from 'mongoose';
import { COMPONENTS_BY_ID } from '../../../src/mock/vehicles.js';

/** A launch vehicle design (SRS C.3): one Engineer's ordered stack, bottom stage first. */
export const VehicleDesign = mongoose.model(
  'VehicleDesign',
  new mongoose.Schema(
    {
      _id: String,
      ownerId: { type: String, required: true },
      name: { type: String, required: true },
      notes: String,
      // Components come from the fixed library, so a design keeps only their ids.
      stack: [new mongoose.Schema({ componentId: String, count: Number }, { _id: false })],
      createdAt: Date,
      updatedAt: Date,
    },
    { versionKey: false },
  ).index({ ownerId: 1, updatedAt: -1 }),
);

const NAME = 'Give the design a name.';
const UNITS = 'A component stands for 1 to 40 identical units.';

/** The whole design, as the builder saves it. Its slot ids only matter on the screen. */
export const designBody = Joi.object({
  name: Joi.string().trim().min(3).max(120).required().messages({
    'string.empty': NAME,
    'string.min': NAME,
    'string.max': 'Keep the name to 120 characters.',
  }),
  notes: Joi.string().trim().allow('').max(4000).default(''),
  stack: Joi.array()
    .items(
      Joi.object({
        slotId: Joi.any().strip(),
        componentId: Joi.string()
          .valid(...COMPONENTS_BY_ID.keys())
          .required()
          .messages({ 'any.only': 'Choose components from the library.' }),
        count: Joi.number()
          .integer()
          .min(1)
          .max(40)
          .default(1)
          .messages({ 'number.integer': UNITS, 'number.min': UNITS, 'number.max': UNITS }),
      }),
    )
    .min(1)
    .max(100)
    .required()
    .messages({
      'array.min': 'A design needs at least one component.',
      'array.max': 'A design holds at most 100 components.',
    }),
});
