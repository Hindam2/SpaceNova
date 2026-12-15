import mongoose from 'mongoose';

const { Schema } = mongoose;

/* ------------------------------------------------- collections (SRS C.3) --- */

/** One reading of every index, appended each run and never changed (SRS C.4). */
export const SpaceWeatherSample = mongoose.model(
  'SpaceWeatherSample',
  new Schema(
    {
      // Set by whoever writes it: a default would break the upsert that keeps one sample per time.
      _id: String,
      timestamp: { type: Date, required: true },
      kp: Number,
      // Kp comes in three-hour intervals, so it is often older than the rest.
      kpAt: Date,
      solarWindSpeed: Number,
      bz: Number,
      bt: Number,
      xrayFlux: Number,
      f107: Number,
      /** The data source, or "fixture" for the seeded series. */
      sourceId: String,
    },
    { versionKey: false },
  )
    .index({ sourceId: 1, timestamp: -1 }, { unique: true })
    // The summary reads the newest sample, of a series that grows by one every 15 minutes.
    .index({ timestamp: -1 }),
  'spaceweathersamples',
);
