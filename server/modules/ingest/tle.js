/** Reading a two-line element set: the fixed columns of the format, and the orbit they describe. */

import { apsides, epochFromLine1, periodMinutes, semiMajorAxis } from '../../../src/engine/tle.js';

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

/** What is wrong with an element set, if anything. */
export function checkTle(line1, line2) {
  const problems = [];
  if (!line1.startsWith('1 ') || line1.length !== 69) problems.push('line 1 is not 69 characters');
  if (!line2.startsWith('2 ') || line2.length !== 69) problems.push('line 2 is not 69 characters');
  if (line1.slice(2, 7) !== line2.slice(2, 7)) problems.push('the lines are of different objects');
  return problems;
}
