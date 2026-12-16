/**
 * P3's anonymised observation log (GET /api/admin/observations/export) as training rows.
 *
 * The export has one row per logged observation with these columns: observedAt, objectId,
 * objectName, noradId, outcome, predictedMaxElevation, observedMaxElevation,
 * acquisitionErrorSeconds, estimatedMagnitude, magnitude, cloudCover, seeing,
 * elementSetAgeHours, latitude, longitude. Ids, names and free text are left out, and each site
 * is rounded to whole degrees.
 *
 * Only what was known before the pass becomes a feature (predicted elevation, estimated
 * magnitude, cloud cover, element-set age). What the observer reported afterwards (observed
 * elevation, timing error) would leak the answer, so it stays out. The rounded site stands in
 * for the observer, so the observer split keeps one site's entries together.
 */

const BOM = String.fromCharCode(0xfeff);

/** Rows of a CSV text, with quoted fields (commas, quotes and line breaks inside quotes). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const body = text.startsWith(BOM) ? text.slice(1) : text;
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && body[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) rows.push([...row, field]);
  const [header, ...data] = rows.filter(
    (r) => !(r.length === 1 && r[0] === '') && !r[0]?.startsWith('#'),
  );
  return data.map((values) =>
    Object.fromEntries(header.map((name, i) => [name.trim(), values[i] ?? ''])),
  );
}

const number = (value) =>
  value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value);

/** The outcomes that count as seen (plan task 7): observed or partly observed. */
const SEEN = new Set(['observed', 'partial']);
const KNOWN = new Set(['observed', 'partial', 'clouded-out', 'missed']);

/** Training rows from the export text, in the columns of data/training.csv. */
export function realRows(text) {
  return parseCsv(text)
    .filter((entry) => KNOWN.has(entry.outcome))
    .map((entry) => ({
      source: 'real',
      observer: `site ${entry.latitude} ${entry.longitude}`,
      time: entry.observedAt,
      maxElevation: number(entry.predictedMaxElevation),
      durationMinutes: null,
      magnitude: number(entry.estimatedMagnitude),
      sunElevation: null,
      moonIllumination: null,
      moonSeparation: null,
      cloudCover: number(entry.cloudCover),
      bortleClass: null,
      elementSetAgeHours: number(entry.elementSetAgeHours),
      score: null,
      success: SEEN.has(entry.outcome) ? 1 : 0,
    }));
}
