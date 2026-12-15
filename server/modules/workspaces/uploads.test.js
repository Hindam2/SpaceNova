import { expect, test } from 'vitest';
import { digestOf, parseTable } from '../../../src/lib/parse-table.js';
import { as } from '../../test/helpers.js';

/* Uploaded datasets (SRS 5.7): a file the browser parsed, kept as it arrived. */

const owner = as('mohammed-essam');
const PROJECT =
  '/api/workspaces/pass-prediction-accuracy/projects/pass-prediction-accuracy-baseline-comparison';
const OTHER =
  '/api/workspaces/amateur-band-doppler-study/projects/amateur-band-doppler-study-observer-variance';
const upload = (body, who = owner) => who.post(`${PROJECT}/datasets/upload`, body);

/** What the project screen sends after reading a file, made with the browser's own parser. */
async function payload(text, filename) {
  const table = parseTable(text, filename);
  return {
    name: filename.replace(/\.[^.]+$/, ''),
    notes: '',
    filename,
    format: table.format,
    delimiterLabel: table.delimiterLabel,
    fields: table.fields,
    rows: table.rows,
    rowCount: table.rowCount,
    truncated: table.truncated,
    warnings: table.warnings,
    sizeBytes: Buffer.byteLength(text),
    digest: await digestOf(text),
  };
}

// Column names with a dot and a dollar sign, which MongoDB treats with care.
const CSV = [
  'observed_at,object,mag.v,$note',
  '2026-12-01T18:02:11Z,ISS (ZARYA),-3.1,bright',
  '2026-12-02T17:40:05Z,HST,,faint',
].join('\n');

test('an upload keeps its columns, rows, row count and digest, and opens again as it was', async () => {
  const sent = await payload(CSV, 'sightings.csv');
  const { body } = await upload({ ...sent, notes: 'From the club log.' }).expect(201);
  expect(sent.digest.algorithm).toBe('sha256');
  expect(body.data).toMatchObject({
    origin: 'upload',
    name: 'sightings',
    filename: 'sightings.csv',
    fileFormat: 'csv',
    delimiterLabel: sent.delimiterLabel,
    queryKind: 'upload',
    rowCount: 2,
    rowsStored: 2,
    rowsTruncated: false,
    columns: 4,
    fields: sent.fields,
    rows: sent.rows,
    sizeBytes: sent.sizeBytes,
    frozenBy: 'Mohammed Essam',
    immutable: true,
    checksum: `sha256:${sent.digest.value}`,
    checksumAlgorithm: 'sha256',
    parseWarnings: sent.warnings,
    notes: 'From the club log.',
    provenance: [
      {
        source: 'Uploaded file: sightings.csv',
        endpoint: 'upload://local-file',
        retrievedAt: body.data.frozenAt,
      },
    ],
  });

  const { body: read } = await owner.get(`${PROJECT}/datasets/${body.data.id}`).expect(200);
  expect(read.data.dataset).toEqual(body.data);
  expect(read.data.citation).toContain(`2 rows. Checksum sha256:${sent.digest.value}.`);
});

test('a file of more than 5,000 rows keeps the first 5,000 and the count of all', async () => {
  const text = ['n,square', ...Array.from({ length: 6000 }, (_, n) => `${n},${n * n}`)].join('\n');
  const sent = await payload(text, 'squares.csv');
  expect(sent.rows).toHaveLength(5000);
  const { body } = await upload(sent).expect(201);
  expect(body.data).toMatchObject({ rowCount: 6000, rowsStored: 5000, rowsTruncated: true });
});

test('an upload that breaks a rule says which', async () => {
  const sent = await payload(CSV, 'sightings.csv');
  const { body } = await upload({ ...sent, name: 'X' }).expect(422);
  expect(body.error.fields).toEqual({ name: 'Give the dataset a name.' });

  const UNEVEN = 'Every row needs the columns the file declares, each holding one value.';
  for (const [change, message] of [
    [
      { sizeBytes: 26 * 1024 * 1024 },
      'The file is larger than 25 MB. Sample it or split it first.',
    ],
    [{ fields: [], rows: [], rowCount: 0 }, 'The file produced no columns.'],
    [{ rows: [], rowCount: 0 }, 'The file produced no rows.'],
    [
      { rows: Array(5001).fill(sent.rows[0]), rowCount: 5001 },
      'Send at most 5,000 rows. The row count covers the rest.',
    ],
    [{ rowCount: 1 }, 'The row count is smaller than the rows sent.'],
    [{ rows: [{ ...sent.rows[0], extra: 1 }] }, UNEVEN],
    [{ rows: [{ object: { $gt: '' } }] }, UNEVEN],
  ]) {
    const { body: refused } = await upload({ ...sent, ...change }).expect(422);
    expect(refused.error).toMatchObject({ code: 'invalid_file', message });
  }

  await as('freya-nilsen').post(`${OTHER}/datasets/upload`, sent).expect(403);
  await upload(sent, as('clara-wolff')).expect(404);
});
