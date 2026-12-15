/** Reading a two-line element set: the fixed columns of the format, and the orbit they describe. */

import {
  apsides,
  epochFromLine1,
  periodMinutes,
  semiMajorAxis,
  tleChecksum,
} from '../../../src/engine/tle.js';

/** " 98215-4" is 0.98215e-4: a sign, five digits after an assumed point, then a power of ten. */
const assumedPoint = (field) =>
  Number(`${field[0] === '-' ? '-' : ''}0.${field.slice(1, 6)}e${field.slice(6, 8)}`);

/** "98067A" is "1998-067A". Two-digit years before 57 are in this century, as in the epoch. */
function designator(field) {
  const text = field.trim();
  if (!text) return null;
  const yy = Number(text.slice(0, 2));
  return `${yy < 57 ? 2000 + yy : 1900 + yy}-${text.slice(2)}`;
}

/** The catalog number, designator and orbital elements of one element set. */
export function parseTle(line1, line2) {
  const meanMotion = Number(line2.slice(52, 63));
  const eccentricity = Number(`0.${line2.slice(26, 33)}`);
  return {
    noradId: Number(line1.slice(2, 7)),
    intlDes: designator(line1.slice(9, 17)),
    epoch: epochFromLine1(line1),
    elsetNumber: Number(line1.slice(64, 68)),
    bstar: assumedPoint(line1.slice(53, 61)),
    inclination: Number(line2.slice(8, 16)),
    raan: Number(line2.slice(17, 25)),
    eccentricity,
    argPerigee: Number(line2.slice(34, 42)),
    meanAnomaly: Number(line2.slice(43, 51)),
    meanMotion,
    revNumber: Number(line2.slice(63, 68)),
    ...apsides(meanMotion, eccentricity),
    semiMajorAxisKm: semiMajorAxis(meanMotion),
    periodMinutes: periodMinutes(meanMotion),
  };
}

/** The range each element must be in. Wider than any real orbit, narrower than a misread column. */
const RANGES = {
  inclination: [0, 180],
  raan: [0, 360],
  eccentricity: [0, 0.999999],
  argPerigee: [0, 360],
  meanAnomaly: [0, 360],
  meanMotion: [0.01, 20],
  revNumber: [0, 99999],
};

/** What is wrong with an element set, if anything (SRS 5.10.3). */
export function checkTle(line1, line2) {
  const problems = [];
  if (!line1.startsWith('1 ') || line1.length !== 69) problems.push('line 1 is not 69 characters');
  if (!line2.startsWith('2 ') || line2.length !== 69) problems.push('line 2 is not 69 characters');
  if (problems.length) return problems;

  if (line1.slice(2, 7) !== line2.slice(2, 7)) problems.push('the lines are of different objects');
  for (const [number, line] of [
    [1, line1],
    [2, line2],
  ]) {
    if (String(tleChecksum(line)) !== line[68]) problems.push(`line ${number} fails its checksum`);
  }

  const elements = parseTle(line1, line2);
  for (const [field, [least, most]] of Object.entries(RANGES)) {
    const value = elements[field];
    if (!Number.isFinite(value) || value < least || value > most)
      problems.push(`${field} is out of range`);
  }
  if (!(elements.noradId > 0)) problems.push('the catalog number is not a number');
  if (Number.isNaN(elements.epoch.getTime())) problems.push('the epoch is not a date');
  if (!Number.isFinite(elements.bstar)) problems.push('B* is not a number');
  return problems;
}
