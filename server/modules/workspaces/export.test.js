import { expect, test } from 'vitest';
import { datasetExport } from '../../../src/lib/citation.js';
import { digestOf, parseTable } from '../../../src/lib/parse-table.js';
import { as } from '../../test/helpers.js';

/* A dataset's export files carry its citation block, written as the dataset page writes them. */

const owner = as('mohammed-essam');
const PROJECT =
  '/api/workspaces/pass-prediction-accuracy/projects/pass-prediction-accuracy-baseline-comparison';
// The citation says when it was exported, which differs from one request to the next.
const anyTime = (text) => text.replace(/Exported \S+ from SpaceNova\./, 'Exported (now).');

test('a dataset exports as CSV and JSON as its page writes them, citation first', async () => {
  const text = 'object,notes\nISS (ZARYA),"bright, steady"\nHST,faint';
  const table = parseTable(text, 'sightings.csv');
  const { body: uploaded } = await owner
    .post(`${PROJECT}/datasets/upload`, {
      name: 'Sightings',
      notes: '',
      filename: 'sightings.csv',
      format: table.format,
      delimiterLabel: table.delimiterLabel,
      fields: table.fields,
      rows: table.rows,
      rowCount: table.rowCount,
      truncated: table.truncated,
      warnings: table.warnings,
      sizeBytes: text.length,
      digest: await digestOf(text),
    })
    .expect(201);
  const dataset = `${PROJECT}/datasets/${uploaded.data.id}`;
  const { body: page } = await owner.get(dataset).expect(200);
  const files = datasetExport(page.data.dataset, page.data.citation);

  const csv = await owner
    .get(`${dataset}/export?format=csv`)
    .expect(200)
    .expect('Content-Type', /^text\/csv; ?charset=utf-8$/)
    .expect('Content-Disposition', 'attachment; filename=sightings.csv');
  expect(anyTime(csv.text)).toBe(anyTime(files.csv.text));
  const lines = csv.text.split('\r\n');
  const year = new Date(uploaded.data.frozenAt).getUTCFullYear();
  expect(lines[0]).toBe(`# Mohammed Essam (${year}). "Sightings".`);
  expect(lines.filter((line) => line.startsWith('# '))).toHaveLength(
    page.data.citation.split('\n').length,
  );
  expect(lines.slice(-3)).toEqual(['object,notes', 'ISS (ZARYA),"bright, steady"', 'HST,faint']);

  const json = await owner
    .get(`${dataset}/export?format=json`)
    .expect(200)
    .expect('Content-Type', /^application\/json; ?charset=utf-8$/)
    .expect('Content-Disposition', 'attachment; filename=sightings.json');
  expect(anyTime(json.text)).toBe(anyTime(files.json.text));
  expect(JSON.parse(json.text)).toMatchObject({
    dataset: {
      name: 'Sightings',
      origin: 'upload',
      rowCount: 2,
      rowsStored: 2,
      checksum: uploaded.data.checksum,
      frozenAt: uploaded.data.frozenAt,
      frozenBy: 'Mohammed Essam',
    },
    provenance: uploaded.data.provenance,
    thresholdsUsed: uploaded.data.thresholdsUsed,
    fields: table.fields,
    rows: table.rows,
  });
});

test('a snapshot without rows has nothing to export, and nobody else gets the file', async () => {
  const seeded = `${PROJECT}/datasets/pass-prediction-accuracy-baseline-comparison-ds-0`;
  const { body } = await owner.get(`${seeded}/export`).expect(409);
  expect(body.error.message).toBe('This snapshot records a query rather than a copy of its rows.');
  await owner.get(`${seeded}/export?format=xml`).expect(422);
  await as('clara-wolff').get(`${seeded}/export`).expect(404);
});
