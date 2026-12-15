/*
 * The citation block a dataset export carries. The browser's fixture and the server build it with
 * this one function, so an export reads the same whichever answered.
 */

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
