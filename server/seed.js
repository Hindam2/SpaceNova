/** npm run seed: replace the contents of the database with the fixtures of src/mock. */
import mongoose from 'mongoose';
import { getApp } from './app.js';
import { config } from './lib/config.js';
import { connectDb } from './lib/db.js';
import { seedDatabase } from './lib/seed.js';

const onThisMachine = /^mongodb:\/\/(localhost|127\.0\.0\.1)[:/]/.test(config.mongoUrl);

if (config.production)
  throw new Error('Seeding replaces every record, so it never runs in production.');
if (!onThisMachine && !process.argv.includes('--force')) {
  throw new Error(
    'MONGO_URL is not on this machine, and seeding replaces every record in it. ' +
      'If that is what you want, run: npm run seed -- --force',
  );
}
if (!process.env.SEED_PASSWORD)
  throw new Error('SEED_PASSWORD is not set. Copy it from .env.example.');

// Loading the modules first lets connectDb create their indexes before the data goes in.
await getApp();
await connectDb(config.mongoUrl);
console.table(await seedDatabase());
await mongoose.disconnect();
