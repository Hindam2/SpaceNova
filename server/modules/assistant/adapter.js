import {
  proposeQuery,
  shapeAnalysis,
  shapeDataset,
  shapeExplanation,
  shapeHistory,
  shapeLaunch,
  shapeObject,
  shapeObservation,
  shapePlan,
  shapePrediction,
  shapeSearchRow,
} from '../../../ai/assistant/shape.js';
import { vehicleGeometry } from '../../../src/engine/vehicle-geometry.js';
import { ApiError } from '../../lib/errors.js';
import { dataSources } from '../admin-data/service.js';
import { elementSetHistory, getObject, suggest } from '../catalog/service.js';
import { decay } from '../engineering/service.js';
import { nextLaunches } from '../launches/service.js';
import { listLog } from '../observations/service.js';
import { listPlans } from '../plans/service.js';
import { summary } from '../space-weather/service.js';
import { getStation, listStations } from '../stations/service.js';
import { getDesign, listDesigns } from '../vehicles/service.js';
import { getDataset, getProject, getWorkspace, listWorkspaces } from '../workspaces/service.js';

/*
 * The tools over the server's own services: the same methods as ai/assistant/adapters/fixture.js,
 * reading the live data with the signed-in person's permissions. Every call here only reads: it
 * uses the list and get functions of each module, never one that saves.
 *
 * Plans, observations, stations, vehicle designs and workspaces are P3's modules. Their own
 * functions apply their own rules: a person sees only their plans, log and designs, and only the
 * workspaces they own or were invited to.
 */

/*
 * The pass routes are P4's module. They are loaded when the tool first runs, so this module also
 * works on a branch where server/modules/passes does not exist yet: the tool then says it is not
 * available.
 */
let passRoutes;
async function passService() {
  passRoutes ??= import('../passes/service.js').catch(() => null);
  const service = await passRoutes;
  if (!service) {
    throw new ApiError('Pass predictions are not available on this server yet.', {
      status: 404,
      code: 'unavailable',
    });
  }
  return service;
}

const keep = (envelope, data) => ({ data, meta: envelope.meta });
const userMeta = (label, now) => ({
  source: 'spacenova',
  sourceLabel: label,
  kind: 'user',
  retrievedAt: now.toISOString(),
});

export const serverAdapter = {
  async search_objects({ query }) {
    const found = await suggest({ q: query, limit: 10 });
    return keep(found, { objects: found.data.map(shapeSearchRow) });
  },

  async get_object({ objectId }, { now }) {
    const found = await getObject(objectId, now);
    return keep(found, shapeObject(found.data));
  },

  async next_passes({ objectIds, hours = 48, visibleOnly = false, locationId }, { user, now }) {
    const { predict } = await passService();
    const found = await predict(
      user,
      {
        objectIds,
        locationId,
        hours: Math.min(hours, 168),
        visibleOnly,
        minScore: 0,
        thresholds: {},
      },
      now,
    );
    return keep(found, shapePrediction(found.data));
  },

  async explain_pass({ objectId, aos }, { user, now }) {
    const { detail } = await passService();
    const found = await detail(user, objectId, { aos: new Date(aos) }, now);
    return keep(found, shapeExplanation(found.data));
  },

  async upcoming_launches({ count = 5 }, { now }) {
    const found = await nextLaunches({ count }, now);
    return keep(found, found.data.map(shapeLaunch));
  },

  async space_weather(input, { now }) {
    return summary(now);
  },

  async my_plans(input, { user, now }) {
    const plans = await listPlans(user.id);
    return {
      data: plans.slice(0, 25).map(shapePlan),
      meta: userMeta('Your observation plans', now),
    };
  },

  async my_recent_observations({ limit = 10 }, { user, now }) {
    const log = await listLog(user.id, {
      outcome: [],
      sort: 'observedAt',
      direction: 'desc',
      page: 1,
      pageSize: limit,
    });
    return {
      data: { stats: log.stats, observations: log.rows.map(shapeObservation) },
      meta: userMeta('Your observation log', now),
    };
  },

  async element_set_history({ objectId }, { now }) {
    const found = await elementSetHistory(objectId, now);
    return keep(found, shapeHistory(found.data));
  },

  async decay_estimate({ objectId }, { now }) {
    const found = await decay(
      { q: '', status: [], sort: 'perigeeKm', direction: 'asc', page: 1, pageSize: 100 },
      now,
    );
    const rows = objectId
      ? found.data.rows.filter((row) => row.id === objectId || row.objectId === objectId)
      : found.data.rows.slice(0, 15);
    return keep(found, {
      activity: found.data.activity,
      disclaimer: found.data.disclaimer,
      total: found.data.total,
      estimates: rows,
    });
  },

  async analyse_vehicle({ designId }, { user, now }) {
    if (!designId) {
      return { data: await listDesigns(user.id), meta: userMeta('Your vehicle designs', now) };
    }
    const { design, parts, analysis } = await getDesign(user.id, designId);
    return {
      data: shapeAnalysis(design, analysis, vehicleGeometry(parts).stability),
      meta: {
        source: 'engine',
        sourceLabel: 'Computed by the staging analysis',
        kind: 'computed',
        retrievedAt: now.toISOString(),
      },
    };
  },

  async station_bookings({ stationId }, { now }) {
    const meta = userMeta('Ground station register', now);
    if (!stationId) return { data: await listStations(), meta };
    return { data: await getStation(stationId), meta };
  },

  async describe_dataset({ workspaceId, projectId, datasetId, rows = 10 }, { user, now }) {
    const meta = userMeta('Your research workspaces', now);
    if (!workspaceId) return { data: await listWorkspaces(user.id), meta };
    if (!projectId) return { data: await getWorkspace(user.id, workspaceId), meta };
    if (!datasetId) return { data: await getProject(user.id, workspaceId, projectId), meta };
    const found = await getDataset(user.id, workspaceId, projectId, datasetId);
    return { data: shapeDataset(found, rows), meta: { ...meta, sourceLabel: 'Frozen dataset' } };
  },

  async draft_citation({ workspaceId, projectId, datasetId }, { user, now }) {
    const found = await getDataset(user.id, workspaceId, projectId, datasetId);
    return {
      data: { dataset: found.dataset.name, citation: found.citation },
      meta: userMeta('Frozen dataset', now),
    };
  },

  async propose_saved_query(input, { now }) {
    return {
      data: proposeQuery(input),
      meta: {
        source: 'assistant',
        sourceLabel: 'Proposed by the assistant, not saved',
        kind: 'computed',
        retrievedAt: now.toISOString(),
      },
    };
  },

  async data_source_health(input, { now }) {
    return dataSources(now);
  },
};
