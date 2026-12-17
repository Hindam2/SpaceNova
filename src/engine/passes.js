/**
 * Pass detection and refinement, SRS Appendix A.4, assembled with A.5 to A.8
 * into the pass records the dashboard and the pass detail screen display.
 *
 * The scan is coarse (default 30 s) because a pass that clears 10 degrees lasts
 * minutes, and the edges are then refined by bisection to the 1 s tolerance the
 * SRS states. Closest approach is found by a golden-section search rather than
 * by stepping, so the refinement cost does not depend on the step size.
 */

import { DEFAULTS } from './defaults.js';
import { elevationAt, observerGd, stateAt, lookAnglesFromState, phaseAngleFor } from './propagate.js';
import { sunLookAngles } from './sun.js';
import { evaluateVisibility, maskElevationAt } from './visibility.js';
import { estimateMagnitude, visibilityClass } from './magnitude.js';
import { scorePass } from './score.js';
import { freshnessOf } from './freshness.js';

/** Refine a horizon crossing to within `tolerance` seconds by bisection. */
function refineCrossing(satrec, gd, tBelow, tAbove, threshold, toleranceMs) {
  let lo = tBelow;
  let hi = tAbove;
  let guard = 0;
  while (Math.abs(hi - lo) > toleranceMs && guard < 40) {
    const mid = (lo + hi) / 2;
    const el = elevationAt(satrec, new Date(mid), gd);
    if (el === null) break;
    if (el >= threshold) hi = mid;
    else lo = mid;
    guard += 1;
  }
  return (lo + hi) / 2;
}

/** Golden-section search for the time of maximum elevation. */
function findCulmination(satrec, gd, tStart, tEnd) {
  const phi = 0.6180339887;
  let a = tStart;
  let b = tEnd;
  let c = b - phi * (b - a);
  let d = a + phi * (b - a);
  let guard = 0;
  while (Math.abs(b - a) > 1000 && guard < 60) {
    const ec = elevationAt(satrec, new Date(c), gd) ?? -90;
    const ed = elevationAt(satrec, new Date(d), gd) ?? -90;
    if (ec > ed) {
      b = d;
      d = c;
      c = b - phi * (b - a);
    } else {
      a = c;
      c = d;
      d = a + phi * (b - a);
    }
    guard += 1;
  }
  return (a + b) / 2;
}

/**
 * Find every pass of one object over one observer in a time window.
 *
 * @param {object} args
 * @param {object} args.satrec
 * @param {object} args.object Catalog record; supplies the standard magnitude and epoch.
 * @param {{latitude:number, longitude:number, altitudeM?:number, horizonMask?:number[]}} args.observer
 * @param {Date} args.start
 * @param {number} args.hours
 * @param {(date: Date) => number|null} [args.cloudCoverAt] Optional forecast lookup.
 * @param {typeof DEFAULTS} [args.config]
 * @returns {Array<object>} Pass records, earliest first.
 */
export function findPasses({
  satrec,
  object,
  observer,
  start,
  hours = 72,
  cloudCoverAt,
  config = DEFAULTS,
}) {
  if (!satrec) return [];

  const freshness = freshnessOf(object?.elementSet?.epoch ?? start, start, config);
  // A.7: refuse to propagate an expired element set.
  if (!freshness.usable) return [];

  const gd = observerGd(observer);
  const stepMs = config.coarseStepSeconds * 1000;
  const toleranceMs = config.refineToleranceSeconds * 1000;
  const threshold = config.minElevationDeg;

  const startMs = start.getTime();
  const endMs = startMs + hours * 3600000;

  const passes = [];
  let previousElevation = elevationAt(satrec, new Date(startMs), gd);
  let aosMs = previousElevation !== null && previousElevation >= threshold ? startMs : null;

  for (let t = startMs + stepMs; t <= endMs; t += stepMs) {
    const elevation = elevationAt(satrec, new Date(t), gd);
    if (elevation === null) continue;

    const wasAbove = previousElevation !== null && previousElevation >= threshold;
    const isAbove = elevation >= threshold;

    if (!wasAbove && isAbove) {
      aosMs = refineCrossing(satrec, gd, t - stepMs, t, threshold, toleranceMs);
    } else if (wasAbove && !isAbove && aosMs !== null) {
      const losMs = refineCrossing(satrec, gd, t, t - stepMs, threshold, toleranceMs);
      const record = buildPass({
        satrec,
        object,
        observer,
        aosMs,
        losMs,
        gd,
        cloudCoverAt,
        freshness,
        config,
      });
      if (record) passes.push(record);
      aosMs = null;
    }

    previousElevation = elevation;
  }

  return passes;
}

/** Assemble one pass record from its refined AOS and LOS. */
function buildPass({
  satrec,
  object,
  observer,
  aosMs,
  losMs,
  gd,
  cloudCoverAt,
  freshness,
  config,
}) {
  const tcaMs = findCulmination(satrec, gd, aosMs, losMs);
  const aos = new Date(aosMs);
  const tca = new Date(tcaMs);
  const los = new Date(losMs);

  const stateTca = stateAt(satrec, tca);
  if (!stateTca) return null;

  const lookAos = lookAnglesAt(satrec, aos, observer);
  const lookTca = lookAnglesFromState(stateTca, tca, observer);
  const lookLos = lookAnglesAt(satrec, los, observer);
  if (!lookAos || !lookTca || !lookLos) return null;

  const sun = sunLookAngles(tca, observer, stateTca.gmst);
  const phase = phaseAngleFor(stateTca, tca, observer);
  const { segment } = visibleSegmentOf(satrec, observer, aosMs, losMs, config);

  // The brightness that matters is where the pass can be seen: closest approach when it is
  // sunlit there, otherwise the highest point of the visible part.
  let magnitude = null;
  if (stateTca.eclipse.state === 'sunlit') {
    magnitude = estimateMagnitude(object?.standardMagnitude ?? null, lookTca.rangeKm, phase);
  } else if (segment) {
    const { state, look, date } = segment.peak;
    magnitude = estimateMagnitude(
      object?.standardMagnitude ?? null,
      look.rangeKm,
      phaseAngleFor(state, date, observer),
    );
  }

  const cloudCover = cloudCoverAt ? cloudCoverAt(tca) : null;
  const durationSeconds = (losMs - aosMs) / 1000;

  // A.5 across the whole pass: when part of it is visible, the clauses are reported where
  // it is visible; otherwise at closest approach, so the screen can name what failed.
  const at = segment?.peak;
  const visibility = evaluateVisibility(
    at
      ? {
          maxElevation: at.look.elevation,
          azimuthAtMax: at.look.azimuth,
          eclipseState: at.state.eclipse.state,
          sunElevation: at.sun.elevation,
          horizonMask: observer.horizonMask,
        }
      : {
          maxElevation: lookTca.elevation,
          azimuthAtMax: lookTca.azimuth,
          eclipseState: stateTca.eclipse.state,
          sunElevation: sun.elevation,
          horizonMask: observer.horizonMask,
        },
    config,
  );
  visibility.evaluatedAt = at ? 'visible-segment' : 'closest-approach';
  visibility.segment = segment && {
    start: segment.start,
    end: segment.end,
    durationSeconds: segment.durationSeconds,
    maxElevation: segment.maxElevation,
    azimuthStart: segment.azimuthStart,
    azimuthEnd: segment.azimuthEnd,
    wholePass: segment.durationSeconds >= durationSeconds - 2 * SEGMENT_STEP_SECONDS,
  };

  const cloudy =
    cloudCover !== null && cloudCover !== undefined && cloudCover >= (config.cloudCoverThreshold ?? DEFAULTS.cloudCoverThreshold);

  const quality = scorePass(
    {
      maxElevation: lookTca.elevation,
      durationSeconds,
      eclipseState: stateTca.eclipse.state,
      sunElevation: sun.elevation,
      magnitude,
      cloudCover,
      freshness,
    },
    config,
  );

  return {
    id: `${object?.id ?? 'obj'}-${Math.round(aosMs / 1000)}`,
    objectId: object?.id ?? null,
    objectName: object?.name ?? 'Unknown object',
    noradId: object?.noradId ?? null,
    aos: aos.toISOString(),
    tca: tca.toISOString(),
    los: los.toISOString(),
    durationSeconds,
    maxElevation: lookTca.elevation,
    azimuthAos: lookAos.azimuth,
    azimuthTca: lookTca.azimuth,
    azimuthLos: lookLos.azimuth,
    rangeAtTcaKm: lookTca.rangeKm,
    rangeRateAtTcaKms: lookTca.rangeRateKms,
    altitudeAtTcaKm: stateTca.altitudeKm,
    eclipseState: stateTca.eclipse.state,
    sunElevation: sun.elevation,
    phaseAngle: phase,
    magnitude,
    magnitudeClass: visibilityClass(magnitude),
    cloudCover,
    // A label from the forecast, not a clause: the pass is still predicted.
    cloudy,
    cloudLabel: cloudy ? 'Likely clouded out' : null,
    freshness,
    visibility,
    score: quality.score,
    scoreBand: quality.band,
    scoreTerms: quality.terms,
    scoreDegraded: quality.degraded,
    status: 'predicted',
  };
}

/** Seconds between samples when the visible part of a pass is searched. */
const SEGMENT_STEP_SECONDS = 5;

/**
 * Sample the whole pass and find where it can really be seen (A.5 across the pass).
 *
 * The four clauses hold at a sample when it clears the minimum elevation and the horizon
 * mask, the satellite is sunlit and the observer's sky is dark enough. A pass that slides
 * into the Earth's shadow halfway up keeps only the part before it.
 *
 * @returns {{ samples: object[], segment: object|null }} The samples, and the longest run
 *   of visible samples with its start, end, duration and highest point, or null.
 */
export function visibleSegmentOf(satrec, observer, aosMs, losMs, config = DEFAULTS) {
  const steps = Math.max(2, Math.ceil((losMs - aosMs) / (SEGMENT_STEP_SECONDS * 1000)));
  const samples = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = aosMs + ((losMs - aosMs) * i) / steps;
    const date = new Date(t);
    const state = stateAt(satrec, date);
    if (!state) continue;
    const look = lookAnglesFromState(state, date, observer);
    const sun = sunLookAngles(date, observer, state.gmst);
    const obstruction = config.applyHorizonMask
      ? maskElevationAt(observer.horizonMask, look.azimuth)
      : 0;
    const visible =
      look.elevation >= config.minElevationDeg - 0.05 &&
      look.elevation >= obstruction &&
      (!config.requireIllumination || state.eclipse.state === 'sunlit') &&
      sun.elevation <= config.twilightThresholdDeg;
    samples.push({ t, date, state, look, sun, visible });
  }

  let best = null;
  let run = null;
  for (const sample of samples) {
    if (sample.visible) {
      run ??= { first: sample, last: sample, peak: sample };
      run.last = sample;
      if (sample.look.elevation > run.peak.look.elevation) run.peak = sample;
    }
    if (!sample.visible || sample === samples.at(-1)) {
      if (run && (!best || run.last.t - run.first.t > best.last.t - best.first.t)) best = run;
      run = null;
    }
  }

  return {
    samples,
    segment: best && {
      start: best.first.date.toISOString(),
      end: best.last.date.toISOString(),
      durationSeconds: Math.round((best.last.t - best.first.t) / 1000),
      maxElevation: best.peak.look.elevation,
      azimuthStart: best.first.look.azimuth,
      azimuthEnd: best.last.look.azimuth,
      peak: best.peak,
    },
  };
}

function lookAnglesAt(satrec, date, observer) {
  const state = stateAt(satrec, date);
  if (!state) return null;
  return lookAnglesFromState(state, date, observer);
}

/**
 * Elevation/azimuth samples across a pass, for the polar track drawing.
 * @returns {Array<{t: string, azimuth: number, elevation: number}>}
 */
export function passTrack(satrec, observer, aos, los, samples = 60) {
  const startMs = new Date(aos).getTime();
  const endMs = new Date(los).getTime();
  const step = (endMs - startMs) / samples;
  const out = [];
  for (let i = 0; i <= samples; i += 1) {
    const date = new Date(startMs + i * step);
    const state = stateAt(satrec, date);
    if (!state) continue;
    const look = lookAnglesFromState(state, date, observer);
    out.push({
      t: date.toISOString(),
      azimuth: look.azimuth,
      elevation: look.elevation,
      illuminated: state.eclipse.illuminated,
    });
  }
  return out;
}
