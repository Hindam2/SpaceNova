import Joi from 'joi';
import mongoose from 'mongoose';
import { pointSchema, siteFields, typedNumber } from '../locations/schema.js';

/* Ground stations and their bookings (SRS 5.8), shared by every Engineer. */

const options = { versionKey: false };

/** A station as SRS C.3 stores it: the screens' latitude, longitude and altitudeM become a point. */
export const GroundStation = mongoose.model(
  'GroundStation',
  new mongoose.Schema(
    {
      _id: String,
      ownerId: { type: String, required: true, index: true },
      name: { type: String, required: true },
      place: String,
      location: { type: pointSchema, required: true },
      altitude: Number,
      bands: [String],
      antenna: String,
      minElevationDeg: Number,
      turnaroundMinutes: Number,
      horizonMask: [Number],
      health: String,
      healthNote: String,
      gainDbi: Number,
      noiseFigureDb: Number,
      slewRateDegPerSec: Number,
      lastCalibratedAt: Date,
      utilisation: Number,
      source: String,
    },
    options,
  ).index({ location: '2dsphere' }),
);

export const Booking = mongoose.model(
  'Booking',
  new mongoose.Schema(
    {
      _id: String,
      stationId: { type: String, required: true },
      objectId: { type: String, required: true },
      noradId: Number,
      aos: { type: Date, required: true },
      los: { type: Date, required: true },
      durationMinutes: Number,
      maxElevationDeg: Number,
      band: String,
      purpose: String,
      // Booked or tentative. Whether it conflicts is worked out each time it is read.
      status: { type: String, enum: ['booked', 'tentative'], default: 'tentative' },
      requestedBy: String,
      requestedById: String,
      createdAt: Date,
    },
    options,
  ).index({ stationId: 1, aos: 1 }),
);

const BANDS = ['VHF', 'UHF', 'L', 'S', 'C', 'X', 'Ku', 'K', 'Ka'];
const config = {
  antenna: Joi.string().trim().min(3).max(200).messages({
    'string.empty': 'Describe the antenna.',
    'string.min': 'Describe the antenna.',
    'string.max': 'Keep the antenna to 200 characters.',
  }),
  minElevationDeg: typedNumber(0, 45, 'The minimum elevation is between 0 and 45 degrees.'),
  turnaroundMinutes: typedNumber(0, 15, 'The turnaround gap is between 0 and 15 minutes.'),
  horizonMask: siteFields.horizonMask,
};

export const stationBody = Joi.object({
  ...config,
  name: Joi.string().trim().min(3).max(80).required().messages({
    'string.empty': 'Give the station a name.',
    'string.min': 'Give the station a name.',
    'string.max': 'Keep the name to 80 characters.',
  }),
  place: siteFields.place.default(''),
  latitude: siteFields.latitude.required(),
  longitude: siteFields.longitude.required(),
  altitudeM: siteFields.altitudeM.default(0),
  bands: Joi.array()
    .items(Joi.valid(...BANDS))
    .min(1)
    .unique()
    .required()
    .messages({
      'array.min': 'Choose at least one band.',
      'any.only': 'Choose bands from the list.',
    }),
  antenna: config.antenna.required(),
  gainDbi: typedNumber(0, 80, 'The gain is between 0 and 80 dBi.').empty('').default(null),
  noiseFigureDb: typedNumber(0, 20, 'The noise figure is between 0 and 20 dB.')
    .empty('')
    .default(null),
  slewRateDegPerSec: typedNumber(0, 30, 'The slew rate is between 0 and 30 degrees a second.')
    .empty('')
    .default(null),
});

/** The configuration an Engineer edits on the station page. */
export const stationPatch = Joi.object(config).min(1);

export const bookingBody = Joi.object({
  objectId: Joi.string().required().messages({ 'string.empty': 'Choose an object.' }),
  startsAt: Joi.date().iso().required(),
  durationMinutes: typedNumber(1, 120, 'A booking lasts 1 to 120 minutes.').empty('').default(8),
  maxElevationDeg: typedNumber(0, 90, 'An elevation is between 0 and 90 degrees.').empty(''),
  band: Joi.string().empty(''),
  purpose: Joi.string().trim().max(120).empty('').default('Telemetry downlink'),
});
