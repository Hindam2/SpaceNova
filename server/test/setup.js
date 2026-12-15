import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, inject, vi } from 'vitest';
import { connectDb } from '../lib/db.js';
import { seedDatabase } from '../lib/seed.js';

/* Every test file starts with its own freshly seeded database. No test sends mail or calls a provider. */

vi.mock('../lib/mail.js', () => ({ sendMail: vi.fn() }));

// No test reaches a data provider: they answer from the recordings in server/modules/ingest/samples.
// Set directly rather than stubbed, so that vi.unstubAllGlobals() in a test puts this back.
globalThis.fetch = async (url) => {
  throw new Error(`A test asked the network for ${url}. Answer it from a recorded sample instead.`);
};

beforeAll(async () => {
  await connectDb(inject('mongoUrl') + randomUUID());
  await seedDatabase();
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
