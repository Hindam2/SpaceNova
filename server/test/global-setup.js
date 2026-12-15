import { MongoMemoryServer } from 'mongodb-memory-server-core';

/** One MongoDB for the whole run. Each test file gets its own database in it (see setup.js). */
export default async function startMongo({ provide }) {
  // Mongo deletes expired documents by the real clock, and the tests store data recorded on
  // 2026-12-15 with the dates it had then. The app checks expiry itself; no test waits for Mongo.
  const server = await MongoMemoryServer.create({
    instance: { args: ['--setParameter', 'ttlMonitorEnabled=false'] },
  });
  provide('mongoUrl', server.getUri());
  return () => server.stop();
}
