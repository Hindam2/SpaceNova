import Joi from 'joi';
import mongoose from 'mongoose';
import { ApiError } from '../../lib/errors.js';

/*
 * Research workspaces (SRS 5.7): private to the owner and the people they invite. The seed keeps
 * each part in its own collection, as SRS Appendix C.3 lays them out.
 */

const options = { versionKey: false };

export const Workspace = mongoose.model(
  'Workspace',
  new mongoose.Schema(
    {
      _id: String,
      name: { type: String, required: true },
      description: { type: String, default: '' },
      ownerId: { type: String, required: true, index: true },
      visibility: { type: String, default: 'private' },
      createdAt: Date,
      updatedAt: Date,
    },
    options,
  ),
);

/** Someone the owner invited, with read or edit access. The id is `${workspaceId}:${userId}`. */
export const Collaborator = mongoose.model(
  'Collaborator',
  new mongoose.Schema(
    {
      _id: String,
      workspaceId: { type: String, required: true, index: true },
      userId: { type: String, required: true, index: true },
      access: { type: String, enum: ['read', 'edit'], required: true },
      invitedAt: Date,
      acceptedAt: Date,
    },
    options,
  ),
);

/**
 * An invitation by email, kept until someone signed in with that address opens their workspaces.
 * The address need not have an account yet.
 */
export const Invitation = mongoose.model(
  'Invitation',
  new mongoose.Schema(
    {
      _id: String,
      workspaceId: { type: String, required: true },
      email: { type: String, required: true, index: true },
      access: { type: String, enum: ['read', 'edit'], required: true },
      invitedBy: String,
      invitedAt: Date,
    },
    options,
  ).index({ workspaceId: 1, email: 1 }, { unique: true }),
);

export const Project = mongoose.model(
  'Project',
  new mongoose.Schema(
    {
      _id: String,
      workspaceId: { type: String, required: true, index: true },
      name: { type: String, required: true },
      description: { type: String, default: '' },
      objectIds: { type: [String], default: [] },
      createdAt: Date,
      updatedAt: Date,
    },
    options,
  ),
);

export const Note = mongoose.model(
  'Note',
  new mongoose.Schema(
    {
      _id: String,
      projectId: { type: String, required: true, index: true },
      authorId: { type: String, required: true },
      // The dataset the note is about, if any.
      datasetRef: { type: String, default: null },
      title: { type: String, required: true },
      body: { type: String, required: true },
      createdAt: Date,
      updatedAt: Date,
    },
    options,
  ),
);

export const SavedQuery = mongoose.model(
  'SavedQuery',
  new mongoose.Schema(
    {
      _id: String,
      projectId: { type: String, required: true, index: true },
      name: { type: String, required: true },
      definition: { kind: String, json: String },
      lastRunAt: Date,
      lastRowCount: Number,
      createdAt: Date,
    },
    options,
  ),
);

const provenance = new mongoose.Schema(
  { source: String, endpoint: String, retrievedAt: Date, licence: String },
  { _id: false },
);

/**
 * MongoDB refuses a dataset without its seal. It cannot refuse a later change by itself: a
 * validator sees only the new document, and MongoDB fixes `$$NOW` when it takes on a validator,
 * so a rule on the time refuses every new dataset from a minute after it is put on. The model
 * refuses changes, as it does for the audit log. Deleting is not a change: a deleted workspace
 * still takes its datasets with it.
 */
export const SEALED = { sealedAt: { $type: 'date' } };
const RULE = { validator: SEALED, validationLevel: 'strict', validationAction: 'error' };

/** Put the rule on the collection, which may be older than the rule. */
export async function sealDatasets() {
  const { db } = mongoose.connection;
  if (!(await db.listCollections({ name: 'datasets' }).hasNext())) {
    await db.createCollection('datasets');
  }
  await db.command({ collMod: 'datasets', ...RULE });
}

const neverChanged = () => {
  throw new ApiError('A dataset is never changed once it is frozen.', {
    status: 409,
    code: 'immutable',
  });
};

/** A frozen query result or an uploaded file. createdAt is the moment it was frozen. */
const datasetSchema = new mongoose.Schema(
  {
    _id: String,
    projectId: { type: String, required: true, index: true },
    origin: { type: String, enum: ['query', 'upload'], required: true },
    name: { type: String, required: true },
    queryLabel: String,
    queryKind: String,
    queryJson: String,
    rowCount: Number,
    columns: Number,
    sizeBytes: Number,
    frozenBy: String,
    immutable: { type: Boolean, default: true },
    checksum: String,
    provenance: [provenance],
    thresholdsUsed: {
      minElevationDeg: Number,
      twilightThresholdDeg: Number,
      propagationHorizonDays: Number,
    },
    // The columns and up to ROW_LIMIT rows. rowCount counts them all.
    fields: [
      new mongoose.Schema(
        { name: String, type: { type: String }, nullCount: Number },
        { _id: false },
      ),
    ],
    rows: [mongoose.Schema.Types.Mixed],
    rowsStored: Number,
    rowsTruncated: Boolean,
    checksumAlgorithm: String,
    // An uploaded file: its name, format and what the parser noticed.
    filename: String,
    fileFormat: String,
    delimiterLabel: String,
    parseWarnings: { type: [String], default: undefined },
    notes: String,
    createdAt: Date,
    sealedAt: Date,
  },
  { ...options, collectionOptions: RULE },
);
datasetSchema.pre(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace'],
  neverChanged,
);
datasetSchema.pre('save', function () {
  if (!this.isNew) neverChanged();
});
export const Dataset = mongoose.model('Dataset', datasetSchema);

const text = (max) => Joi.string().trim().allow('').max(max).default('');
/** A required text: one message when it is empty or too short, another when it is too long. */
const named = (min, max, short, long) =>
  Joi.string()
    .trim()
    .min(min)
    .max(max)
    .required()
    .messages({ 'string.empty': short, 'string.min': short, 'string.max': long });

export const workspaceBody = Joi.object({
  name: named(3, 120, 'Give the workspace a name.', 'Keep the name to 120 characters.'),
  description: text(2000),
});

export const projectBody = Joi.object({
  name: named(2, 120, 'Give the project a name.', 'Keep the name to 120 characters.'),
  description: text(2000),
});

// The screen also sends the row count it last saw. The server counts for itself.
export const freezeBody = Joi.object({
  queryLabel: Joi.string().trim().max(160).empty('').default('Ad hoc query'),
  queryKind: Joi.string().default('catalog'),
  queryJson: Joi.string().max(5000).empty('').default('{}'),
  rowCount: Joi.any().strip(),
});

/** What the browser sends after parsing a file (src/lib/parse-table.js). */
export const uploadBody = Joi.object({
  name: named(3, 120, 'Give the dataset a name.', 'Keep the name to 120 characters.'),
  notes: text(2000),
  filename: Joi.string().trim().max(255).required(),
  format: Joi.valid('csv', 'json').required(),
  delimiterLabel: Joi.string().max(40).allow(null, '').default(null),
  fields: Joi.array()
    .items(
      Joi.object({
        name: Joi.string().max(200).required(),
        type: Joi.valid('empty', 'boolean', 'integer', 'number', 'timestamp', 'text').required(),
        nullCount: Joi.number().integer().min(0).required(),
      }),
    )
    .max(500)
    .unique('name')
    .required(),
  rows: Joi.array().items(Joi.object()).required(),
  rowCount: Joi.number().integer().min(0).required(),
  truncated: Joi.boolean().default(false),
  warnings: Joi.array().items(Joi.string().max(1000)).max(50).default([]),
  sizeBytes: Joi.number().integer().min(0).required(),
  digest: Joi.object({
    algorithm: Joi.valid('sha256', 'fnv1a32').required(),
    value: Joi.string().hex().max(128).required(),
    label: Joi.string().max(200),
  }).required(),
});

const ACCESS = Joi.valid('read', 'edit').messages({ 'any.only': 'Choose read or edit access.' });
const EMAIL = 'Enter a valid email address.';

export const inviteBody = Joi.object({
  email: Joi.string()
    .trim()
    .lowercase()
    .max(254)
    .email({ tlds: false })
    .required()
    .messages({ 'string.empty': EMAIL, 'string.email': EMAIL, 'string.max': EMAIL }),
  access: ACCESS.default('read'),
});

export const accessBody = Joi.object({ access: ACCESS.required() });

export const exportQuery = Joi.object({ format: Joi.valid('csv', 'json').default('csv') });

export const noteBody = Joi.object({
  title: named(3, 160, 'Give the note a title.', 'Keep the title to 160 characters.'),
  body: named(10, 20000, 'Write at least a sentence.', 'Keep a note to 20,000 characters.'),
  datasetId: Joi.string().allow(null, ''),
});
