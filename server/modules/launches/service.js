import { ApiError } from '../../lib/errors.js';
import { findPage, textFilter } from '../../lib/query.js';
import { getSettings } from '../../lib/settings.js';
import { sourceMeta } from '../ingest/degraded.js';
import { DataSource } from '../ingest/schema.js';
import { Launch } from './schema.js';

/** The stored name of a field the screens call otherwise. */
const STORED = { statusKey: 'status' };

/** A launch as the screens read it. Whether it is still to come is decided when it is read. */
const toLaunch = ({ _id, windowStart, status, sourceId, ...launch }, now) => ({
  id: _id,
  ...launch,
  windowOpen: windowStart,
  statusKey: status,
  upcoming: launch.net >= now,
  source: sourceId,
});

async function launchMeta(now) {
  const [settings, source] = await Promise.all([
    getSettings(),
    DataSource.findById('launch-library').lean(),
  ]);
  return sourceMeta([source], settings, now);
}

/** One page of the schedule, as launches.list() in src/api/launches.js. */
export async function listLaunches(query, now = new Date()) {
  const { q, provider, statusKey, payloadKind, upcoming, sort, direction, page, pageSize } = query;
  const meta = await launchMeta(now);
  const filter = textFilter(q, [
    'name',
    'payloadName',
    'provider',
    'vehicle',
    'padLocation',
    'destination',
  ]);
  if (provider.length) filter.provider = { $in: provider };
  if (statusKey.length) filter.status = { $in: statusKey };
  if (payloadKind.length) filter.payloadKind = { $in: payloadKind };
  if (upcoming !== undefined) filter.net = upcoming ? { $gte: now } : { $lt: now };

  const [found, providers, statuses] = await Promise.all([
    findPage(Launch.find(filter).sort({ [STORED[sort] ?? sort]: direction, _id: 1 }), {
      page,
      pageSize,
    }),
    Launch.distinct('provider'),
    Launch.distinct('status'),
  ]);
  return {
    data: { ...found, rows: found.rows.map((launch) => toLaunch(launch, now)) },
    meta: { ...meta, providers: providers.filter(Boolean).sort(), statuses },
  };
}

/** The next launches still to come. */
export async function nextLaunches({ count }, now = new Date()) {
  const meta = await launchMeta(now);
  const rows = await Launch.find({ net: { $gte: now } })
    .sort({ net: 1 })
    .limit(count)
    .lean();
  return { data: rows.map((launch) => toLaunch(launch, now)), meta };
}

export async function getLaunch(id, now = new Date()) {
  const launch = await Launch.findById(id).lean();
  if (!launch) throw new ApiError('Launch not found.', { status: 404, code: 'not_found' });
  return { data: { launch: toLaunch(launch, now) }, meta: await launchMeta(now) };
}
