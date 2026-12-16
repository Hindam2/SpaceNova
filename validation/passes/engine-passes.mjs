/* global URL, console */
/**
 * The engine's side of the independent check (SRS A.13): passes of the four objects in
 * elements.tle over Cairo for 14 days, written to engine-passes.json for skyfield_check.py.
 *
 *   node validation/passes/engine-passes.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { DEFAULTS } from '../../src/engine/defaults.js';
import { findPasses } from '../../src/engine/passes.js';
import { lookAngles, satrecFor, stateAt } from '../../src/engine/propagate.js';
import { epochFromLine1 } from '../../src/engine/tle.js';

const here = new URL('./', import.meta.url);
export const SITE = { name: 'Cairo', latitude: 30.0444, longitude: 31.2357, altitudeM: 23 };
export const START = new Date('2026-12-15T12:00:00Z');
const DAYS = 14;

const lines = readFileSync(new URL('elements.tle', here), 'utf8').trim().split('\n');
const objects = [];
for (let i = 0; i < lines.length; i += 3) {
  objects.push({ name: lines[i].trim(), line1: lines[i + 1], line2: lines[i + 2] });
}

// The check covers the geometry, so the element-set age limit is lifted for the 14 days.
const config = { ...DEFAULTS, propagationHorizonDays: 30 };

const out = {
  site: SITE,
  start: START.toISOString(),
  days: DAYS,
  minElevationDeg: config.minElevationDeg,
  objects: [],
};
for (const o of objects) {
  const satrec = satrecFor(o.line1, o.line2);
  const object = {
    id: o.name,
    name: o.name,
    elementSet: { epoch: epochFromLine1(o.line1) },
    standardMagnitude: null,
  };
  const passes = findPasses({
    satrec,
    object,
    observer: SITE,
    start: START,
    hours: DAYS * 24,
    config,
  }).map((p) => ({
    aos: p.aos,
    tca: p.tca,
    los: p.los,
    maxElevation: p.maxElevation,
    sunlitAtTca: p.eclipseState === 'sunlit',
  }));
  // A geostationary satellite never rises or sets, so compare its look angles every 6 hours.
  const lookAnglesEvery6h = [];
  for (let h = 0; h <= DAYS * 24; h += 6) {
    const t = new Date(START.getTime() + h * 3600000);
    const look = lookAngles(satrec, t, SITE);
    lookAnglesEvery6h.push({
      t: t.toISOString(),
      azimuth: look.azimuth,
      elevation: look.elevation,
      sunlit: stateAt(satrec, t).eclipse.state === 'sunlit',
    });
  }
  out.objects.push({ ...o, passes, lookAnglesEvery6h });
}
writeFileSync(new URL('engine-passes.json', here), JSON.stringify(out, null, 1));
console.log(out.objects.map((o) => `${o.name}: ${o.passes.length} passes`).join('\n'));
