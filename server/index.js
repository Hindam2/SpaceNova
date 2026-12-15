import { createApp } from './app.js';
import { config } from './lib/config.js';
import { connectDb } from './lib/db.js';
import { startScheduler } from './modules/ingest/scheduler.js';

const app = await createApp();
await connectDb(config.mongoUrl);
if (config.ingest) startScheduler();

// In development only this machine can reach the API, because DEV_AUTH trusts a header.
app.listen(config.port, config.production ? '0.0.0.0' : '127.0.0.1', (error) => {
  if (error) throw error;
  console.log(`SpaceNova API on http://localhost:${config.port}`);
});
