import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { expect, test } from 'vitest';
import { citationFor } from '../../../src/lib/citation.js';
import { db } from '../../../src/mock/db.js';
import { as } from '../../test/helpers.js';
import { Dataset, SEALED } from './schema.js';

/* Frozen datasets (SRS 5.7): a query's answer, kept as it was, never changed again. */

const owner = as('mohammed-essam');
const reader = as('freya-nilsen'); // read access to Amateur Band Doppler Study
const stranger = as('clara-wolff');
const PROJECT =
  '/api/workspaces/pass-prediction-accuracy/projects/pass-prediction-accuracy-baseline-comparison';
const OTHER =
  '/api/workspaces/amateur-band-doppler-study/projects/amateur-band-doppler-study-observer-variance';

const fixtureProject = () =>
  db()
    .workspaces.flatMap(({ projects }) => projects)
    .find(({ id }) => id === 'pass-prediction-accuracy-baseline-comparison');

test("freezing a saved catalog query keeps its rows, their sources and the day's thresholds", async () => {
  const project = fixtureProject();
  const [query] = project.savedQueries; // LEO payloads above 50 degrees inclination
  const { body } = await owner
    .post(`${PROJECT}/datasets`, {
      queryLabel: query.label,
      queryKind: query.kind,
      queryJson: query.json,
      rowCount: query.lastRowCount,
    })
    .expect(201);
  const dataset = body.data;
  const found = db().objects.filter(
    ({ orbitClass, type, inclination }) =>
      orbitClass === 'LEO' && type === 'payload' && inclination >= 50,
  );

  expect(dataset).toMatchObject({
    origin: 'query',
    name: `${query.label} (snapshot ${project.datasets.length + 1})`,
    queryLabel: query.label,
    queryKind: 'catalog',
    queryJson: query.json,
    rowCount: found.length,
    rowsStored: found.length,
    rowsTruncated: false,
    columns: 12,
    frozenBy: 'Mohammed Essam',
    immutable: true,
    provenance: [
      {
        source: 'Bundled fixture catalogue',
        endpoint: 'local://fixtures/objects',
        retrievedAt: dataset.frozenAt,
        licence: 'Fixture data, no redistribution restriction',
      },
    ],
    thresholdsUsed: { minElevationDeg: 10, twilightThresholdDeg: -12, propagationHorizonDays: 10 },
  });
  expect(dataset.rows.map(({ noradId }) => noradId).sort()).toEqual(
    found.map(({ noradId }) => noradId).sort(),
  );
  expect(dataset.fields.map(({ name }) => name)).toEqual(Object.keys(dataset.rows[0]));
  expect(dataset.checksum).toBe(
    `sha256:${createHash('sha256').update(JSON.stringify(dataset.rows)).digest('hex')}`,
  );
  expect(dataset).not.toHaveProperty('sealedAt');

  // The saved query remembers the run, and the project lists the snapshot first, without rows.
  const { body: opened } = await owner.get(PROJECT).expect(200);
  expect(opened.data.project.savedQueries.find(({ id }) => id === query.id)).toMatchObject({
    lastRunAt: dataset.frozenAt,
    lastRowCount: found.length,
  });
  expect(opened.data.project.datasets[0].id).toBe(dataset.id);
  expect(opened.data.project.datasets[0]).not.toHaveProperty('rows');

  // Opened later it is the same, with the citation an export carries.
  const { body: read } = await owner.get(`${PROJECT}/datasets/${dataset.id}`).expect(200);
  expect(read.data.dataset).toEqual(dataset);
  expect(read.data.workspace).toEqual({
    id: 'pass-prediction-accuracy',
    name: 'Pass Prediction Accuracy',
    ownerName: 'Mohammed Essam',
  });
  expect(read.data.project).toEqual({ id: project.id, name: 'Baseline comparison' });
  const [, exported] = read.data.citation.match(/Exported (\S+) from SpaceNova\.$/);
  expect(read.data.citation).toBe(
    citationFor(dataset, read.data.project, read.data.workspace, new Date(exported)),
  );
});

test('only catalog queries run, and one that cannot run says why', async () => {
  const freeze = (body) => owner.post(`${PROJECT}/datasets`, body);
  const { body: passes } = await freeze({ queryKind: 'passes', queryJson: '{"hours":24}' }).expect(
    422,
  );
  expect(passes.error.code).toBe('unsupported_query');
  const { body: broken } = await freeze({ queryJson: '{oops' }).expect(422);
  expect(broken.error).toMatchObject({
    code: 'invalid_query',
    message: 'This query is not valid JSON.',
  });
  const { body: unknown } = await freeze({ queryJson: '{"colour":"red"}' }).expect(422);
  expect(unknown.error.message).toBe('This query cannot run: "colour" is not allowed.');

  // An ad hoc query of the whole catalogue has every object.
  const { body: all } = await freeze({ queryLabel: '', queryJson: '' }).expect(201);
  expect(all.data).toMatchObject({ queryLabel: 'Ad hoc query', rowCount: db().objects.length });

  await stranger.post(`${PROJECT}/datasets`, { queryJson: '{}' }).expect(404);
  await stranger.get(`${PROJECT}/datasets/${all.data.id}`).expect(404);
  await reader.post(`${OTHER}/datasets`, { queryJson: '{}' }).expect(403);
  await reader
    .get(`${OTHER}/datasets/amateur-band-doppler-study-observer-variance-ds-0`)
    .expect(200);
  await reader.get(`${OTHER}/datasets/${all.data.id}`).expect(404);
});

test('a dataset is never changed, by the API, the model or MongoDB itself', async () => {
  const id = 'pass-prediction-accuracy-baseline-comparison-ds-0';
  await owner.patch(`${PROJECT}/datasets/${id}`, { rowCount: 1 }).expect(404);
  await owner.delete(`${PROJECT}/datasets/${id}`).expect(404);

  const refused = 'A dataset is never changed once it is frozen.';
  await expect(Dataset.updateOne({ _id: id }, { $set: { rowCount: 1 } })).rejects.toThrow(refused);
  await expect(Dataset.findOneAndUpdate({ _id: id }, { rowCount: 1 })).rejects.toThrow(refused);
  const stored = await Dataset.findById(id);
  stored.rowCount = 1;
  await expect(stored.save()).rejects.toThrow(refused);

  // Past its first minute a dataset cannot be changed by anyone, model or not.
  const datasets = mongoose.connection.collection('datasets');
  const old = {
    _id: 'sealed-yesterday',
    projectId: 'p',
    origin: 'query',
    name: 'Yesterday',
    rowCount: 3,
    sealedAt: new Date(Date.now() - 86_400_000),
  };
  await datasets.insertOne(old, { bypassDocumentValidation: true });
  await expect(datasets.updateOne({ _id: old._id }, { $set: { rowCount: 4 } })).rejects.toThrow(
    'Document failed validation',
  );
  await expect(datasets.replaceOne({ _id: old._id }, { ...old, rowCount: 4 })).rejects.toThrow(
    'Document failed validation',
  );
  await expect(
    datasets.insertOne({ _id: 'unsealed', projectId: 'p', origin: 'query', name: 'Unsealed' }),
  ).rejects.toThrow('Document failed validation');
  expect(await datasets.findOne({ _id: old._id })).toMatchObject({ rowCount: 3 });

  const [collection] = await mongoose.connection.db.listCollections({ name: 'datasets' }).toArray();
  expect(collection.options).toMatchObject({
    validator: SEALED,
    validationLevel: 'strict',
    validationAction: 'error',
  });
  // Deleting is not changing: a workspace takes its datasets with it.
  await datasets.deleteOne({ _id: old._id });
});
