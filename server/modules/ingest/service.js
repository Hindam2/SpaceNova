import { ApiError } from '../../lib/errors.js';
import { getSettings } from '../../lib/settings.js';
import { SpaceObject } from '../catalog/schema.js';
import { ADAPTERS } from './adapters/index.js';
import { httpGet } from './http.js';
import { DataSource } from './schema.js';
import { store } from './store.js';

/**
 * One ingestion run: fetch, validate, normalise and store (SRS G.2). A response that fails
 * validation throws before anything is written, so the data already stored stays as it was.
 * `context` says what the run is for, such as the place of a cloud forecast.
 */
export async function runSource(sourceId, { get = httpGet, context = {}, now = new Date() } = {}) {
  const source = await DataSource.findById(sourceId).lean();
  const adapter = ADAPTERS[sourceId];
  if (!source || !adapter)
    throw new ApiError('Data source not found.', { status: 404, code: 'not_found' });

  const run = { source, retrievedAt: now, settings: await getSettings(), ...context };
  // Space-Track is asked about the objects the catalog already has.
  if (sourceId === 'space-track') run.noradIds = await SpaceObject.distinct('noradId');

  const records = adapter.normalise(adapter.validate(await adapter.fetch(get, run)), run);
  return store(records, run);
}
