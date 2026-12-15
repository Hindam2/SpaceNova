import mongoose from 'mongoose';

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
