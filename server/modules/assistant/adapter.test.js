import { describe, expect, test } from 'vitest';
import { runTool } from '../../../ai/assistant/tools.js';
import { serverAdapter } from './adapter.js';

/* The tools over the live services, against the seeded database. */

const user = { id: 'layla-haddad', role: 'user', name: 'Layla' };
const run = async (name, input, who = user) => {
  const result = await runTool(name, input, { user: who, adapter: serverAdapter, now: new Date() });
  return { ...result, body: JSON.parse(result.content) };
};

describe('server tools', () => {
  test('search, object, launches and space weather answer with their source', async () => {
    const found = await run('search_objects', { query: 'ISS' });
    expect(found.isError).toBe(false);
    const iss = found.body.data.objects.find((o) => o.noradId === 25544);
    expect(iss).toBeTruthy();
    expect(found.body.source).toMatchObject({
      label: expect.any(String),
      kind: expect.any(String),
    });

    const object = await run('get_object', { objectId: iss.id });
    expect(object.body.data).toMatchObject({ id: iss.id, orbitClass: 'LEO' });
    expect((await run('upcoming_launches', { count: 2 })).isError).toBe(false);
    expect((await run('space_weather', {})).isError).toBe(false);
  });

  test("my plans and observations are only the asker's own", async () => {
    // The seed gives the fixture plans and log to the Observer demo account.
    const mine = await run('my_plans', {});
    expect(mine.body.data.length).toBeGreaterThan(0);
    expect(mine.body.source.kind).toBe('user');
    const engineer = { id: 'nadia-petrova', role: 'engineer', name: 'Nadia' };
    const theirs = await run('my_plans', {}, engineer);
    expect(theirs.body.data.map((p) => p.id)).not.toEqual(
      expect.arrayContaining(mine.body.data.map((p) => p.id)),
    );
    const log = await run('my_recent_observations', { limit: 3 });
    expect(log.body.data.observations.length).toBeLessThanOrEqual(3);
    expect(log.body.data.stats.total).toBeGreaterThan(0);
  });

  test('stations, vehicle designs and research datasets come from their own modules', async () => {
    const engineer = { id: 'nadia-petrova', role: 'engineer', name: 'Nadia' };
    const stations = await run('station_bookings', {}, engineer);
    expect(stations.isError).toBe(false);
    expect(stations.body.data.length).toBeGreaterThan(0);
    const one = await run('station_bookings', { stationId: stations.body.data[0].id }, engineer);
    expect(one.body.data).toHaveProperty('bookings');

    const designs = await run('analyse_vehicle', {}, engineer);
    expect(designs.isError).toBe(false);

    const researcher = { id: 'mohammed-essam', role: 'researcher', name: 'Mohammed' };
    const workspaces = await run('describe_dataset', {}, researcher);
    expect(workspaces.isError).toBe(false);
    const workspace = workspaces.body.data[0];
    if (workspace) {
      const full = await run('describe_dataset', { workspaceId: workspace.id }, researcher);
      const project = full.body.data.projects.find((p) => p.datasets.length);
      if (project) {
        const ids = {
          workspaceId: workspace.id,
          projectId: project.id,
          datasetId: project.datasets[0].id,
        };
        const dataset = await run('describe_dataset', { ...ids, rows: 60 }, researcher);
        expect(dataset.body.data.rowsShown).toBeLessThanOrEqual(50);
        const citation = await run('draft_citation', ids, researcher);
        expect(citation.body.data.citation).toBeTruthy();
      }
    }
    // Someone outside a workspace cannot read it through the assistant either.
    if (workspace) {
      const stranger = { id: 'layla-haddad', role: 'researcher', name: 'Layla' };
      expect((await run('describe_dataset', { workspaceId: workspace.id }, stranger)).isError).toBe(
        true,
      );
    }
  });
});
