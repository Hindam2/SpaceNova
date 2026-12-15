import mongoose from 'mongoose';
import { expect, test } from 'vitest';
import { db } from '../../../src/mock/db.js';
import { as } from '../../test/helpers.js';

/* Research workspaces (SRS 5.7): private to the owner and the people they invite. */

const owner = as('mohammed-essam'); // owns Pass Prediction Accuracy
const editor = as('hana-suzuki'); // edit access there; owns Amateur Band Doppler Study
const reader = as('freya-nilsen'); // read access to Amateur Band Doppler Study
const stranger = as('clara-wolff'); // a researcher in no workspace
const PPA = '/api/workspaces/pass-prediction-accuracy';
const ABD = '/api/workspaces/amateur-band-doppler-study';

const fixture = (id) => db().workspaces.find((workspace) => workspace.id === id);
const byId = (rows) => rows.toSorted((a, b) => a.id.localeCompare(b.id));
const newestFirst = (rows, key) =>
  rows
    .map((row) => row[key])
    .toSorted()
    .reverse();

test('a researcher lists the workspaces they own or were invited to, with their counts', async () => {
  const { body } = await editor.get('/api/workspaces').expect(200);
  expect(body.data.map(({ id, access }) => [id, access])).toEqual([
    ['amateur-band-doppler-study', 'owner'],
    ['pass-prediction-accuracy', 'edit'],
  ]);
  const { projects, collaborators, ...workspace } = fixture('pass-prediction-accuracy');
  expect(body.data[1]).toEqual({
    ...workspace,
    access: 'edit',
    projectCount: projects.length,
    collaboratorCount: collaborators.length,
  });
  expect(body.meta).toMatchObject({ kind: 'user', sourceLabel: 'Research workspaces' });

  expect((await stranger.get('/api/workspaces').expect(200)).body.data).toEqual([]);
  await as('layla-haddad').get('/api/workspaces').expect(403);
  await as('omar-farouk').get('/api/workspaces').expect(403);
  await as(null).get('/api/workspaces').expect(401);
});

test('a workspace opens with its projects, datasets, queries, notes and people', async () => {
  const { body } = await owner.get(PPA).expect(200);
  const { projects, collaborators, ...workspace } = fixture('pass-prediction-accuracy');
  const byUser = (rows) => rows.toSorted((a, b) => a.userId.localeCompare(b.userId));
  const sorted = (project) => ({
    ...project,
    datasets: byId(project.datasets),
    notes: byId(project.notes),
    savedQueries: byId(project.savedQueries),
  });

  expect({
    ...body.data,
    projects: byId(body.data.projects).map(sorted),
    collaborators: byUser(body.data.collaborators),
  }).toEqual({
    ...workspace,
    access: 'owner',
    collaborators: byUser(collaborators),
    projects: byId(projects)
      .map(sorted)
      .map((project) => ({
        ...project,
        datasets: project.datasets.map((dataset) => ({ ...dataset, origin: 'query' })),
      })),
  });

  // The newest dataset and note come first, as new ones did in the fixture.
  for (const project of body.data.projects) {
    expect(project.datasets.map(({ frozenAt }) => frozenAt)).toEqual(
      newestFirst(project.datasets, 'frozenAt'),
    );
    expect(project.notes.map(({ createdAt }) => createdAt)).toEqual(
      newestFirst(project.notes, 'createdAt'),
    );
  }
});

test('a researcher who was not invited is told the workspace does not exist', async () => {
  const project = `${PPA}/projects/pass-prediction-accuracy-baseline-comparison`;
  await stranger.get(PPA).expect(404);
  await stranger.get(project).expect(404);
  await stranger.post(`${PPA}/projects`, { name: 'Mine now', description: '' }).expect(404);
  await stranger
    .post(`${project}/notes`, { title: 'Hello', body: 'Is anyone in here?' })
    .expect(404);
  await stranger.delete(PPA).expect(404);
  // A project is only reached through its own workspace.
  await editor.get(`${ABD}/projects/pass-prediction-accuracy-baseline-comparison`).expect(404);
});

test('read access opens everything and changes nothing', async () => {
  const { body } = await reader.get(ABD).expect(200);
  expect(body.data.access).toBe('read');
  const [project] = body.data.projects;
  const { body: opened } = await reader.get(`${ABD}/projects/${project.id}`).expect(200);
  expect(opened.data.workspace).toEqual({
    id: 'amateur-band-doppler-study',
    name: 'Amateur Band Doppler Study',
    ownerName: 'Hana Suzuki',
    access: 'read',
  });
  expect(opened.data.project).toEqual(project);

  const notes = `${ABD}/projects/${project.id}/notes`;
  for (const attempt of [
    reader.post(`${ABD}/projects`, { name: 'Side study', description: '' }),
    reader.post(notes, { title: 'A thought', body: 'Something worth writing down.' }),
    reader.delete(`${notes}/${project.notes[0].id}`),
    reader.delete(ABD),
  ]) {
    await attempt.expect(403);
  }
});

test('edit access adds projects and notes, and removes only its own notes', async () => {
  const { body: created } = await editor
    .post(`${PPA}/projects`, { name: 'Clock drift', description: 'How far the laptop clock runs.' })
    .expect(201);
  expect(created.data).toMatchObject({
    workspaceId: 'pass-prediction-accuracy',
    name: 'Clock drift',
    objectIds: [],
    datasets: [],
    notes: [],
    savedQueries: [],
  });

  const notes = `${PPA}/projects/${created.data.id}/notes`;
  const { body: note } = await editor
    .post(notes, { title: 'First run', body: 'The drift was 1.2 s over the session.' })
    .expect(201);
  expect(note.data).toMatchObject({
    title: 'First run',
    authorName: 'Hana Suzuki',
    datasetId: null,
  });
  const { body: owners } = await owner
    .post(notes, { title: 'Station clock', body: 'Recorded against the station clock.' })
    .expect(201);

  await editor.delete(`${notes}/${owners.data.id}`).expect(403);
  await editor.delete(`${notes}/${note.data.id}`).expect(200);
  await editor.delete(PPA).expect(403);

  const { body: list } = await owner.get('/api/workspaces').expect(200);
  const { projects, noteCount } = fixture('pass-prediction-accuracy');
  expect(list.data[0]).toMatchObject({
    id: 'pass-prediction-accuracy',
    projectCount: projects.length + 1,
    noteCount: noteCount + 1,
  });
});

test('a wrong entry says which field is wrong', async () => {
  const { body } = await stranger
    .post('/api/workspaces', { name: 'X', description: '' })
    .expect(422);
  expect(body.error.fields).toEqual({ name: 'Give the workspace a name.' });
  const { body: project } = await owner.post(`${PPA}/projects`, { name: '' }).expect(422);
  expect(project.error.fields).toEqual({ name: 'Give the project a name.' });

  const notes = `${PPA}/projects/pass-prediction-accuracy-baseline-comparison/notes`;
  const { body: note } = await owner.post(notes, { title: 'Hi', body: 'Short.' }).expect(422);
  expect(note.error.fields).toEqual({
    title: 'Give the note a title.',
    body: 'Write at least a sentence.',
  });
  const { body: other } = await owner
    .post(notes, {
      title: 'About a dataset',
      body: 'A dataset of another project.',
      datasetId: 'x',
    })
    .expect(422);
  expect(other.error.fields).toEqual({ datasetId: 'Choose a dataset of this project.' });
});

test('the owner creates a workspace, and deleting one removes everything in it', async () => {
  const { body } = await stranger
    .post('/api/workspaces', {
      name: 'Re-entry timing',
      description: 'When decaying objects fall.',
    })
    .expect(201);
  expect(body.data).toMatchObject({
    name: 'Re-entry timing',
    ownerId: 'clara-wolff',
    ownerName: 'Clara Wolff',
    visibility: 'private',
    access: 'owner',
    projects: [],
    collaborators: [],
    datasetCount: 0,
    noteCount: 0,
  });
  expect((await stranger.get('/api/workspaces').expect(200)).body.data).toHaveLength(1);

  await owner.delete(PPA).expect(200);
  await owner.get(PPA).expect(404);
  const projectIds = fixture('pass-prediction-accuracy').projects.map(({ id }) => id);
  const left = async (collection, filter) =>
    mongoose.connection.collection(collection).countDocuments(filter);
  for (const collection of ['datasets', 'savedqueries', 'notes']) {
    expect(await left(collection, { projectId: { $in: projectIds } })).toBe(0);
  }
  for (const collection of ['projects', 'collaborators']) {
    expect(await left(collection, { workspaceId: 'pass-prediction-accuracy' })).toBe(0);
  }
  expect((await editor.get('/api/workspaces').expect(200)).body.data).toHaveLength(1);
});
