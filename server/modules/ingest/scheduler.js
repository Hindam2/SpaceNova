import { DataSource } from './schema.js';
import { runSource } from './service.js';

/**
 * Start every enabled source whose next run has come. A source's next run is stored with its
 * health, so restarting the server does not ask a provider again before its time.
 * Sources fetched on demand, such as cloud cover for a place, are never due.
 */
export async function tick({ now = new Date(), get } = {}) {
  const due = await DataSource.find(
    {
      enabled: true,
      onDemand: { $ne: true },
      $or: [{ 'health.nextRunAt': null }, { 'health.nextRunAt': { $lte: now } }],
    },
    '_id',
  ).lean();
  // A failed run is in the source's health already.
  return Promise.allSettled(due.map(({ _id }) => runSource(_id, { get, now })));
}

/** Look once a minute. Each source keeps its own interval, so a tick runs only the ones that are due. */
export function startScheduler() {
  const check = () =>
    tick().catch((error) => console.error('The ingestion schedule failed:', error));
  check();
  return setInterval(check, 60_000);
}
