import { admin } from '../../../src/api/admin.js';
import { catalog } from '../../../src/api/catalog.js';
import { engineering } from '../../../src/api/engineering.js';
import { launches } from '../../../src/api/launches.js';
import { passes } from '../../../src/api/passes.js';
import { spaceWeather } from '../../../src/api/space-weather.js';
import { locations, observations, plans } from '../../../src/api/user-data.js';
import { workspaces } from '../../../src/api/workspaces.js';
import { vehicleGeometry } from '../../../src/engine/vehicle-geometry.js';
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
} from '../shape.js';

/*
 * The tools over the src/api fixture modules (plan, "Start on day 1"). They run in Node with
 * no backend, so the evaluation set and the tests work anywhere. The fixtures hold one demo
 * account, so "my plans" are the demo account's plans whoever asks.
 */

const keep = (envelope, data) => ({ data, meta: envelope.meta });

export const fixtureAdapter = {
  async search_objects({ query }) {
    const found = await catalog.list({ q: query, pageSize: 10 });
    return keep(found, { total: found.data.total, objects: found.data.rows.map(shapeSearchRow) });
  },

  async get_object({ objectId }) {
    const found = await catalog.get(objectId);
    return keep(found, shapeObject(found.data));
  },

  async next_passes({ objectIds, hours = 48, visibleOnly = false, locationId }) {
    const location = locationId ?? (await defaultLocationId());
    const found = await passes.predict({
      objectIds,
      hours: Math.min(hours, 168),
      visibleOnly,
      locationId: location,
    });
    return keep(found, shapePrediction(found.data));
  },

  async explain_pass({ objectId, aos }) {
    const found = await passes.detail({ objectId, aos, locationId: await defaultLocationId() });
    return keep(found, shapeExplanation(found.data));
  },

  async upcoming_launches({ count = 5 }) {
    const found = await launches.next(count);
    return keep(found, found.data.map(shapeLaunch));
  },

  async space_weather() {
    return spaceWeather.summary();
  },

  async my_plans() {
    const found = await plans.list();
    return keep(found, found.data.map(shapePlan));
  },

  async my_recent_observations({ limit = 10 }) {
    const found = await observations.list({ pageSize: limit });
    return keep(found, {
      stats: found.data.stats,
      observations: found.data.rows.map(shapeObservation),
    });
  },

  async element_set_history({ objectId }) {
    const found = await engineering.diagnostics(objectId);
    return keep(found, shapeHistory(found.data));
  },

  async decay_estimate({ objectId }) {
    const found = await engineering.decay({ pageSize: 100 });
    const rows = objectId
      ? found.data.rows.filter((r) => r.id === objectId || r.objectId === objectId)
      : found.data.rows.slice(0, 15);
    return keep(found, {
      activity: found.data.activity,
      disclaimer: found.data.disclaimer,
      total: found.data.total,
      estimates: rows,
    });
  },

  async analyse_vehicle({ designId }) {
    if (!designId) return engineering.vehicles.list();
    const found = await engineering.vehicles.get(designId);
    const { design, parts, analysis } = found.data;
    return keep(found, shapeAnalysis(design, analysis, vehicleGeometry(parts).stability));
  },

  async station_bookings({ stationId }) {
    return stationId ? engineering.stations.get(stationId) : engineering.stations.list();
  },

  async describe_dataset({ workspaceId, projectId, datasetId, rows = 10 }) {
    if (!workspaceId) return workspaces.list();
    if (!projectId) return workspaces.get(workspaceId);
    if (!datasetId) return workspaces.project(workspaceId, projectId);
    const found = await workspaces.dataset(workspaceId, projectId, datasetId);
    return keep(found, shapeDataset(found.data, rows));
  },

  async draft_citation({ workspaceId, projectId, datasetId }) {
    const found = await workspaces.dataset(workspaceId, projectId, datasetId);
    return keep(found, { dataset: found.data.dataset.name, citation: found.data.citation });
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

  async data_source_health() {
    return admin.dataSources();
  },
};

async function defaultLocationId() {
  const { data } = await locations.list();
  return (data.find((l) => l.isDefault) ?? data[0])?.id;
}
