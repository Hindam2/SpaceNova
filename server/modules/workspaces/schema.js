import Joi from 'joi';
import mongoose from 'mongoose';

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

/** A frozen query result or an uploaded file. createdAt is the moment it was frozen. */
export const Dataset = mongoose.model(
  'Dataset',
  new mongoose.Schema(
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
      createdAt: Date,
    },
    options,
  ),
);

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

export const noteBody = Joi.object({
  title: named(3, 160, 'Give the note a title.', 'Keep the title to 160 characters.'),
  body: named(10, 20000, 'Write at least a sentence.', 'Keep a note to 20,000 characters.'),
  datasetId: Joi.string().allow(null, ''),
});
