import Joi from 'joi';
import mongoose from 'mongoose';

const pointSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['Point'], required: true },
    // [longitude, latitude], the GeoJSON order.
    coordinates: { type: [Number], required: true },
  },
  { _id: false },
);

/** An observer location (SRS C.3). The screens' latitude, longitude and altitudeM are stored as a point and altitude. */
const locationSchema = new mongoose.Schema(
  {
    _id: String,
    userId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    place: { type: String, default: '' },
    timezone: { type: String, default: 'UTC' },
    altitude: { type: Number, default: 0 },
    bortleClass: Number,
    notes: { type: String, default: '' },
    isDefault: { type: Boolean, default: false },
    minElevationDeg: Number,
    // Obstruction in degrees for each 10 degrees of azimuth, starting at north.
    horizonMask: [Number],
    location: { type: pointSchema, required: true },
    createdAt: Date,
    lastUsedAt: Date,
  },
  { versionKey: false },
);
locationSchema.index({ location: '2dsphere' });

export const Location = mongoose.model('Location', locationSchema);

/**
 * A number typed into a form, which may arrive as text. Out of range, empty or not a number, it
 * gets the message under its field (a 422), not the 400 that a value of the wrong type gets.
 */
export const typedNumber = (min, max, message) =>
  Joi.any()
    .custom((value, helpers) => {
      const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
      return typeof number === 'number' && number >= min && number <= max
        ? number
        : helpers.error('field.range');
    })
    .messages({ 'field.range': message });

const NAME = 'Give the location a name.';
const zone = (value, helpers) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return value;
  } catch {
    return helpers.error('field.zone');
  }
};

const fields = {
  name: Joi.string().trim().min(2).max(80).messages({
    'string.empty': NAME,
    'string.min': NAME,
    'string.max': 'Keep the name to 80 characters.',
  }),
  place: Joi.string().trim().allow('').max(120),
  timezone: Joi.string()
    .custom(zone)
    .messages({ 'field.zone': 'Choose a time zone such as Africa/Cairo.' }),
  latitude: typedNumber(-90, 90, 'Latitude is between -90 and 90.'),
  longitude: typedNumber(-180, 180, 'Longitude is between -180 and 180.'),
  altitudeM: typedNumber(-500, 9000, 'Altitude is between -500 and 9,000 m.').empty(''),
  bortleClass: typedNumber(1, 9, 'The Bortle class is between 1 and 9.').empty(''),
  minElevationDeg: typedNumber(0, 90, 'The minimum elevation is between 0 and 90 degrees.').empty(
    '',
  ),
  notes: Joi.string().trim().allow('').max(2000),
  horizonMask: Joi.array()
    .items(Joi.number().min(0).max(90))
    .length(36)
    .messages({ 'array.length': 'The horizon mask has 36 values, one for every 10 degrees.' }),
};

export const locationBody = Joi.object({
  ...fields,
  name: fields.name.required(),
  latitude: fields.latitude.required(),
  longitude: fields.longitude.required(),
  place: fields.place.default(''),
  timezone: fields.timezone.default('UTC'),
  altitudeM: fields.altitudeM.default(0),
  bortleClass: fields.bortleClass.default(5),
  notes: fields.notes.default(''),
});

export const locationPatch = Joi.object({
  ...fields,
  // A location becomes the default; it stops being one only when another takes over.
  isDefault: Joi.valid(true),
}).min(1);

// Ground stations are sites too.
export { fields as siteFields, pointSchema };
