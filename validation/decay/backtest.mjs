/* global process, URL, console */
/**
 * Decay backtest (P5, plan task 3): for objects that have already re-entered, run the estimate
 * of SRS A.10 at 30, 10 and 3 days before re-entry, with the element set and the solar and
 * geomagnetic indices of that day, and count how often the real date falls inside the window.
 *
 *   node validation/decay/backtest.mjs [reentries.json]
 *
 * The input comes from Space-Track (decay records plus the GP history of each object) and NOAA
 * (F10.7 and Kp), in this shape:
 *
 *   [{ "noradId": 12345, "name": "...", "decayDate": "2025-03-01T12:00:00Z",
 *      "elementSets": [{ "epoch": "...", "line1": "...", "line2": "..." }, ...],
 *      "indices": [{ "date": "2025-01-30", "f107": 150, "kp": 2.3 }, ...] }]
 *
 * Writes record.md and backtest.json next to this file.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { estimateDecay } from '../../src/engine/decay.js';
import { satrecFor } from '../../src/engine/propagate.js';

export const LEADS_DAYS = [30, 10, 3];
const DAY = 86400000;

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** The indices of the day nearest a date. */
function indicesOn(indices, date) {
  if (!indices?.length) return { f107: 110, kp: 2 };
  return indices.reduce((best, entry) =>
    Math.abs(new Date(entry.date) - date) < Math.abs(new Date(best.date) - date) ? entry : best,
  );
}

/** One object at one lead time: the estimate made then, and how it did. */
export function backtestOne(object, leadDays) {
  const decay = new Date(object.decayDate);
  const asOf = new Date(decay.getTime() - leadDays * DAY);
  const set = object.elementSets
    .filter((s) => new Date(s.epoch) <= asOf)
    .sort((a, b) => new Date(b.epoch) - new Date(a.epoch))[0];
  if (!set) return null;
  const satrec = satrecFor(set.line1, set.line2);
  if (!satrec) return null;

  const { f107, kp } = indicesOn(object.indices, asOf);
  const estimate = estimateDecay({
    meanMotion: (satrec.no * 1440) / (2 * Math.PI),
    eccentricity: satrec.ecco,
    bstar: satrec.bstar,
    f107,
    kp,
    now: asOf,
  });
  if (!estimate.windowStart)
    return { leadDays, covered: false, errorDays: null, status: estimate.status };

  const start = new Date(estimate.windowStart);
  const end = new Date(estimate.windowEnd);
  const centre = new Date(asOf.getTime() + estimate.lifetimeDays * DAY);
  return {
    leadDays,
    covered: decay >= start && decay <= end,
    errorDays: (centre - decay) / DAY,
    windowDays: (end - start) / DAY,
    status: estimate.status,
  };
}

export function backtest(objects) {
  return LEADS_DAYS.map((leadDays) => {
    const results = objects.map((o) => backtestOne(o, leadDays)).filter(Boolean);
    const errors = results.map((r) => r.errorDays).filter((e) => e !== null);
    return {
      leadDays,
      objects: results.length,
      coverage: results.length ? results.filter((r) => r.covered).length / results.length : null,
      medianErrorDays: median(errors.map(Math.abs)),
      medianBiasDays: median(errors),
      medianWindowDays: median(results.map((r) => r.windowDays).filter((w) => w !== undefined)),
    };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const input = process.argv[2] ?? new URL('reentries.json', import.meta.url).pathname;
  const objects = existsSync(input) ? JSON.parse(readFileSync(input, 'utf8')) : [];
  const summary = backtest(objects);
  writeFileSync(new URL('backtest.json', import.meta.url), JSON.stringify(summary, null, 1));
  const fmt = (v, digits = 1) => (v === null || v === undefined ? 'n/a' : v.toFixed(digits));
  const lines = [
    '# Validation record: decay estimate backtest (SRS A.10, P5 plan task 3)',
    '',
    objects.length
      ? `${objects.length} re-entered objects from \`${input.split('/').pop()}\`.`
      : '**Pending.** The backtest needs Space-Track decay records and element-set history, and the team has no Space-Track account yet (plan section 06). Fill `reentries.json` in the shape described in `backtest.mjs` and run it again.',
    '',
    '| Days before re-entry | Objects | Real date inside the window | Median error, days | Median bias, days (+ late) | Median window width, days |',
    '| --- | --- | --- | --- | --- | --- |',
    ...summary.map(
      (s) =>
        `| ${s.leadDays} | ${s.objects} | ${s.coverage === null ? 'n/a' : `${Math.round(s.coverage * 100)}%`} | ${fmt(s.medianErrorDays)} | ${fmt(s.medianBiasDays)} | ${fmt(s.medianWindowDays)} |`,
    ),
    '',
    'Tuning: if the coverage is well under about 70%, widen the window (the 35% spread in decay.js); if it is',
    'near 100% with wide windows, narrow it. A steady bias points at the 2.2 factor on the current loss rate.',
  ];
  writeFileSync(new URL('record.md', import.meta.url), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
}
