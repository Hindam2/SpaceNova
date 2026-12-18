import { randomUUID } from 'node:crypto';
import Joi from 'joi';
import mongoose from 'mongoose';

const { Schema } = mongoose;
const id = { type: String, default: randomUUID };

export const ROLE_NAMES = ['user', 'researcher', 'engineer', 'admin'];
export const STATUS_NAMES = ['unverified', 'active', 'suspended'];

/* ------------------------------------------------- collections (SRS C.3) --- */

export const User = mongoose.model(
  'User',
  new Schema(
    {
      _id: id,
      email: { type: String, required: true, unique: true, lowercase: true },
      name: { type: String, required: true },
      institution: { type: String, default: 'Independent' },
      timezone: { type: String, default: 'UTC' },
      passwordHash: { type: String, required: true },
      role: { type: String, enum: ROLE_NAMES, default: 'user' },
      status: { type: String, enum: STATUS_NAMES, default: 'unverified' },
      emailVerified: { type: Boolean, default: false },
      twoFactor: { type: Boolean, default: false },
      createdAt: { type: Date, default: Date.now },
      lastSeenAt: Date,
    },
    { versionKey: false },
  ),
);

export const Session = mongoose.model(
  'Session',
  new Schema(
    {
      _id: id,
      userId: { type: String, required: true, index: true },
      tokenHash: { type: String, required: true },
      // The token this one replaced, still accepted for a moment so two open tabs can refresh together.
      previousHash: String,
      rotatedAt: Date,
      expiresAt: { type: Date, required: true, expires: 0 },
      revokedAt: Date,
      userAgent: String,
    },
    { versionKey: false },
  ),
);

export const EmailToken = mongoose.model(
  'EmailToken',
  new Schema(
    {
      _id: id,
      userId: { type: String, required: true, index: true },
      purpose: { type: String, enum: ['verify', 'reset'], required: true },
      tokenHash: { type: String, required: true, unique: true },
      // Set when the link confirms a change of address.
      newEmail: String,
      expiresAt: { type: Date, required: true, expires: 0 },
      usedAt: Date,
    },
    { versionKey: false },
  ),
);

/* --------------------------------------------------------------- requests --- */

/** Intl knows the same timezone names as the browser, so it decides whether one exists. */
function knownTimezone(value, helpers) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return value;
  } catch {
    return helpers.error('any.invalid');
  }
}

/** Field rules shared with the profile module. The messages are the ones the forms show. */
export const rules = {
  name: Joi.string().trim().min(2).max(100).messages({
    'string.empty': 'Enter your full name.',
    'string.min': 'Enter your full name.',
    'string.max': 'Use at most 100 characters.',
  }),
  email: Joi.string().trim().lowercase().max(254).email({ tlds: false }).messages({
    'string.empty': 'Enter a valid email address.',
    'string.max': 'Enter a valid email address.',
    'string.email': 'Enter a valid email address.',
  }),
  // bcrypt reads only the first 72 bytes, so a longer password would be cut without telling anybody.
  password: Joi.string()
    .min(8)
    .max(72, 'utf8')
    .pattern(/[a-zA-Z]/)
    .pattern(/[0-9]/)
    .messages({
      'string.empty': 'Use at least eight characters.',
      'string.min': 'Use at least eight characters.',
      'string.max': 'Use at most 72 characters.',
      'string.pattern.base': 'Mix letters and numbers.',
    }),
  confirmPassword: Joi.valid(Joi.ref('password')).messages({
    'any.only': 'The two passwords do not match.',
  }),
  currentPassword: Joi.string().messages({ 'string.empty': 'Enter your password.' }),
  timezone: Joi.string().custom(knownTimezone).messages({
    'string.empty': 'Choose a timezone.',
    'any.invalid': 'Choose a timezone from the list.',
  }),
};

const token = Joi.string().max(200).messages({ 'string.empty': 'This link is incomplete.' });

export const registerBody = Joi.object({
  name: rules.name.required(),
  email: rules.email.required(),
  password: rules.password.required(),
  confirmPassword: rules.confirmPassword.required(),
  // The browser fills this in, so a name Intl does not know must not stop anybody from signing up.
  timezone: rules.timezone.failover('UTC'),
  // Only an Administrator can make another Administrator (Accounts page), never sign-up.
  role: Joi.string().valid('user', 'researcher', 'engineer').default('user').messages({
    'any.only': 'Choose Observer, Researcher or Engineer.',
  }),
  acceptedTerms: Joi.boolean().strict().valid(true).required().messages({
    'any.only': 'Accept the terms to continue.',
  }),
});

export const loginBody = Joi.object({
  email: rules.email.required(),
  password: rules.currentPassword.required(),
});

export const tokenBody = Joi.object({ token: token.required() });
export const emailBody = Joi.object({ email: rules.email.required() });

export const resetBody = Joi.object({
  token: token.required(),
  password: rules.password.required(),
  confirmPassword: rules.confirmPassword.required(),
});
