/* global process, URL, console */
/**
 * Training data for the "Will I see it?" model (P4, plan task 7).
 *
 *   node ai/ml/generate-data.mjs [--days 21] [--real ai/ml/data/real-logs.csv]
 *
 * Writes ai/ml/data/training.csv with one row per pass and these sources:
 *
 *   synthetic  The engine run over the seeded objects and sites, with the outcome drawn from the
 *              stated rule below plus noise. FOR BUILDING THE PIPELINE ONLY: a model trained on these
 *              rows learns this rule back, nothing about real observers.
 *   seed       The 26 seeded observation-log entries. Their outcomes were generated at random, so
 *              they carry no signal either; they are here to exercise the real-log path.
 *   real       P3's anonymised observation export, given with --real (mapped by real-log.mjs).
 *
 * The features come from src/engine/pass-features.js, the same function the server uses.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { db } from '../../src/mock/db.js';
import { FEATURES, passFeatures } from '../../src/engine/pass-features.js';
import { predictPasses } from '../../src/engine/prediction.js';
import { scorePass } from '../../src/engine/score.js';
import { realRows } from './real-log.mjs';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (pairs, arg, i, all) =>
        arg.startsWith('--') ? [...pairs, [arg.slice(2), all[i + 1]]] : pairs,
      [],
    ),
);
const DAYS = Number(args.days ?? 21);
const OUT = new URL('./data/training.csv', import.meta.url);

/* ------------------------------------------------------------ randomness --- */

// A seeded generator, so the same command writes the same file.
let state = 20261215;
const random = () => {
  state = (state * 1664525 + 1013904223) % 4294967296;
  return state / 4294967296;
};
const gauss = () => Math.sqrt(-2 * Math.log(random() || 1e-12)) * Math.cos(2 * Math.PI * random());
/** Cloud cover with mostly clear nights and some overcast ones, a little different per site. */
const cloud = (clearness) => Math.min(1, Math.max(0, random() ** clearness));

/* ---------------------------------------------------------- the stated rule --- */

/**
 * The rule the synthetic outcomes are drawn from. Written down so the model card can say what
 * the model learns from these rows: exactly this, plus noise.
 */
export function syntheticChance(f) {
  const magnitude = f.magnitude ?? 2;
  const logit =
    2.0 -
    4.0 * f.cloudCover +
    0.03 * (f.maxElevation - 30) -
    0.45 * (magnitude - 1) -
    0.12 * (f.sunElevation + 12) -
    0.8 * f.moonIllumination * Math.exp(-f.moonSeparation / 40) -
    0.12 * ((f.bortleClass ?? 5) - 4) -
    0.004 * (f.elementSetAgeHours ?? 24) +
    0.1 * (f.durationMinutes - 4) +
    0.6 * gauss();
  return 1 / (1 + Math.exp(-logit));
}

/* --------------------------------------------------------------- the rows --- */

const store = db();
const rows = [];
const start = new Date(store.builtAt);
// Each site has a handful of pretend observers, so the data can also be split by person.
const OBSERVERS_PER_SITE = 4;

for (const [siteIndex, location] of store.locations.entries()) {
  const clearness = 1.5 + siteIndex * 0.4;
  const objects = store.objects.filter(
    (o) => o.orbitClass === 'LEO' && o.standardMagnitude !== null,
  );
  const { passes } = predictPasses({
    objects,
    location,
    settings: store.settings,
    hours: DAYS * 24,
    visibleOnly: true,
    now: start,
  });
  for (const pass of passes) {
    const cloudCover = cloud(clearness);
    const features = passFeatures({ ...pass, cloudCover }, location);
    const success = random() < syntheticChance(features) ? 1 : 0;
    // The existing quality score of the same pass, with the same cloud cover, to compare against.
    const quality = scorePass({ ...pass, cloudCover }, store.settings);
    const terms = Object.fromEntries(quality.terms.map((t) => [`term_${t.key}`, t.value]));
    rows.push({
      source: 'synthetic',
      observer: `site${siteIndex}-observer${Math.floor(random() * OBSERVERS_PER_SITE)}`,
      time: pass.tca,
      ...features,
      score: quality.score,
      ...terms,
      success,
    });
  }
}

// The seeded log entries: what they record is all we have of them.
for (const entry of store.observations) {
  rows.push({
    source: 'seed',
    observer: 'seed-observer',
    time: entry.observedAt,
    maxElevation: entry.predictedMaxElevation,
    durationMinutes: null,
    magnitude: entry.estimatedMagnitude,
    sunElevation: null,
    moonIllumination: null,
    moonSeparation: null,
    cloudCover: entry.cloudCover,
    bortleClass: store.locations.find((l) => l.id === entry.locationId)?.bortleClass ?? null,
    elementSetAgeHours: entry.elementSetAgeHours,
    score: null,
    success: entry.outcome === 'observed' || entry.outcome === 'partial' ? 1 : 0,
  });
}

// P3's anonymised export (GET /api/admin/observations/export), mapped to these columns.
if (args.real) rows.push(...realRows(readFileSync(args.real, 'utf8')));

const COLUMNS = [
  'source',
  'observer',
  'time',
  ...FEATURES,
  'score',
  'term_elevation',
  'term_duration',
  'term_illumination',
  'term_sky',
  'term_freshness',
  'success',
];
const cell = (value) => (value === null || value === undefined ? '' : String(value));
writeFileSync(
  OUT,
  [COLUMNS.join(','), ...rows.map((row) => COLUMNS.map((c) => cell(row[c])).join(','))].join('\n') +
    '\n',
);

const count = (source) => rows.filter((r) => r.source === source).length;
console.log(
  `${rows.length} rows: ${count('synthetic')} synthetic, ${count('seed')} seeded, ${count('real')} real. ` +
    `Success rate of the synthetic rows ${(rows.filter((r) => r.source === 'synthetic' && r.success).length / count('synthetic')).toFixed(2)}.`,
);
