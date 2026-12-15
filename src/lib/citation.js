/*
 * A dataset's export files and the citation block they carry. The browser and the server build
 * them with these functions, so an export reads the same whichever wrote it.
 */

import { csvText, fileSlug, jsonText } from './download.js';

/** Assembled from a dataset's provenance. */
export function citationFor(dataset, project, workspace, now = new Date()) {
  const lines = [
    `${workspace.ownerName} (${new Date(dataset.frozenAt).getUTCFullYear()}). "${dataset.name}".`,
    `Dataset snapshot from the project "${project.name}" in the SpaceNova workspace "${workspace.name}".`,
    `Frozen ${new Date(dataset.frozenAt).toISOString()}. ${dataset.rowCount} rows. Checksum ${dataset.checksum}.`,
    '',
    'Sources:',
    ...dataset.provenance.map(
      (p) => `  - ${p.source}. ${p.endpoint}. Retrieved ${new Date(p.retrievedAt).toISOString()}. ${p.licence}`,
    ),
    '',
    'Thresholds applied at snapshot time:',
    ...Object.entries(dataset.thresholdsUsed).map(([k, v]) => `  - ${k}: ${v}`),
    '',
    `Exported ${now.toISOString()} from SpaceNova.`,
  ];
  return lines.join('\n');
}

/** The CSV and JSON files of a dataset that keeps its rows, as its page writes them. */
export function datasetExport(dataset, citation) {
  const name = fileSlug(dataset.name);
  return {
    csv: {
      filename: `${name}.csv`,
      type: 'text/csv;charset=utf-8',
      text: csvText(
        dataset.rows,
        dataset.fields.map((f) => ({ key: f.name, header: f.name })),
        citation.split('\n'),
      ),
    },
    json: {
      filename: `${name}.json`,
      type: 'application/json;charset=utf-8',
      text: jsonText({
        dataset: {
          name: dataset.name,
          origin: dataset.origin ?? 'query',
          rowCount: dataset.rowCount,
          rowsStored: dataset.rows.length,
          checksum: dataset.checksum,
          frozenAt: dataset.frozenAt,
          frozenBy: dataset.frozenBy,
        },
        citation,
        provenance: dataset.provenance,
        thresholdsUsed: dataset.thresholdsUsed,
        fields: dataset.fields,
        rows: dataset.rows,
      }),
    },
  };
}
