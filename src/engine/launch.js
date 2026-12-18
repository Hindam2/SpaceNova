/**
 * The flight a launch animation plays, built from the builder's own analysis.
 *
 * The velocity it reports is the ideal rocket equation, stage by stage, so it
 * agrees exactly with the figures on the builder. The height and the turn are
 * an illustrative profile: gravity, drag and steering are not integrated here
 * either, so the path is shaped to look like an ascent rather than computed.
 */

import { G0 } from './vehicle.js';

/** Seconds between one stage burning out and the next one lighting. */
export const COAST_S = 3;

/** The height an orbital flight ends at in the drawing, a typical parking orbit. */
export const ORBIT_KM = 200;

/** Low Earth orbit needs about this much velocity change once losses are counted. */
const LEO_DELTA_V = 9400;

/** How long a flight that falls short keeps coasting before it hits the ground. */
const FALL_S = 40;

/** How long the drawing carries on after the vehicle is destroyed. */
const WRECK_S = 6;

/** How long a rocket too heavy to lift off strains on the pad before it fails. */
const STRAIN_S = 3;

/** Velocity gained after burning for `t` seconds, by the ideal rocket equation. */
function gainedAfter(stage, t) {
  const burnt = Math.min(t, stage.burnTimeS) * stage.massFlowKgS;
  const remaining = stage.igniteMassKg - burnt;
  if (remaining <= 0 || stage.igniteMassKg <= 0) return stage.deltaVMs;
  return stage.ispS * G0 * Math.log(stage.igniteMassKg / remaining);
}

/**
 * Plan a launch.
 *
 * @param {object} analysis The result of analyseVehicle().
 * @returns {object|null} The outcome, the timed events and the length of the
 *   flight, or null when there is no stage to fly.
 */
export function planLaunch(analysis) {
  const all = analysis?.stages ?? [];
  if (!all.length) return null;

  /*
   * A stage the builder flags as broken, or one that cannot burn, is where the
   * flight fails. Everything below it flies; the vehicle breaks up when that
   * stage should light.
   */
  const broken = new Set((analysis.findings ?? []).filter((f) => f.level === 'error' && f.stage).map((f) => f.stage));
  const failsAt = all.findIndex((s) => broken.has(s.number) || !(s.burnTimeS > 0 && s.thrustN > 0));
  const stages = failsAt === -1 ? all : all.slice(0, failsAt);

  if (!stages.length || !(analysis.liftoffTwr > 1)) {
    const why =
      !stages.length && !(all[0].burnTimeS > 0 && all[0].thrustN > 0)
        ? `Stage ${all[0].number} cannot produce thrust`
      : 'Thrust is lower than the weight: the vehicle cannot lift off';
    return {
      outcome: 'pad',
      label: 'Destroyed on the pad',
      reason: why,
      stages: all.slice(0, 1),
      phases: [],
      events: [
        { t: 0, code: 'IGNITION', label: 'Ignition' },
        { t: 1, code: 'NO LIFT', label: why },
        { t: STRAIN_S, code: 'ANOMALY', label: 'Vehicle destroyed on the pad' },
      ],
      explodeAt: STRAIN_S,
      durationS: STRAIN_S + WRECK_S,
      totalDeltaVMs: 0,
    };
  }
  const failing = failsAt === -1 ? null : all[failsAt];

  const phases = [];
  const events = [{ t: 0, code: 'LIFTOFF', label: 'Ignition and lift-off' }];
  let t = 0;
  stages.forEach((stage, index) => {
    phases.push({ stage, index, start: t, end: t + stage.burnTimeS });
    t += stage.burnTimeS;
    const last = index === stages.length - 1;
    const cutoff = index === 0 ? 'MECO' : last && !failing ? 'SECO' : `S${stage.number} CUTOFF`;
    events.push({ t, code: cutoff, label: last && !failing ? 'Final engine cut-off' : `Stage ${stage.number} burnout` });
    if (!last) {
      events.push({ t: t + 1, code: 'STAGE SEP', label: `Stage ${stage.number} separation` });
      t += COAST_S;
      events.push({ t, code: `S${stages[index + 1].number} IGNITION`, label: `Stage ${stages[index + 1].number} ignition` });
    }
  });
  const burnEnd = t;

  // A fairing is shed once the air is thin, a little into the upper stage's burn.
  const fairingAt =
    stages.length > 1 ? phases[1].start + Math.min(15, phases[1].stage.burnTimeS / 3) : burnEnd * 0.7;
  if (analysis.payloadParts?.some((p) => p.kind === 'payload')) {
    events.push({ t: fairingAt, code: 'FAIRING', label: 'Fairing separation' });
  }
  const maxQ = Math.min(70, stages[0].burnTimeS * 0.45);
  events.push({ t: maxQ, code: 'MAX-Q', label: 'Maximum aerodynamic pressure' });

  if (failing) {
    // The broken stage never lights: the stack breaks up where it should have.
    const breakAt = burnEnd + 1;
    const why = `Stage ${failing.number} fails to ignite`;
    events.push({ t: breakAt, code: 'ANOMALY', label: `${why}: vehicle breaks up` });
    events.sort((a, b) => a.t - b.t);
    return {
      outcome: 'breakup',
      label: 'Destroyed in flight',
      reason: why,
      stages,
      phases,
      events: events.filter((e) => e.t <= breakAt),
      fairingAt: fairingAt < breakAt ? fairingAt : undefined,
      burnEndS: burnEnd,
      explodeAt: breakAt,
      durationS: breakAt + WRECK_S,
      totalDeltaVMs: stages.reduce((n, s) => n + s.deltaVMs, 0),
    };
  }

  const orbital = !!analysis.best;
  const impactAt = burnEnd + FALL_S;
  events.push({
    t: burnEnd + 2,
    code: orbital ? 'ORBIT' : 'NO ORBIT',
    label: orbital ? `Orbit reached: ${analysis.best.label}` : 'Falls short of orbit',
  });
  if (!orbital) events.push({ t: impactAt, code: 'IMPACT', label: 'Impact: vehicle destroyed' });
  events.sort((a, b) => a.t - b.t);

  return {
    outcome: orbital ? 'orbit' : 'short',
    label: orbital ? `Reaches ${analysis.best.label.toLowerCase()}` : 'Falls short of orbit and crashes',
    reason: orbital ? null : 'Not enough velocity change for orbit',
    stages,
    phases,
    events,
    fairingAt,
    burnEndS: burnEnd,
    explodeAt: orbital ? undefined : impactAt,
    durationS: orbital ? burnEnd + 6 : impactAt + WRECK_S,
    totalDeltaVMs: stages.reduce((n, s) => n + s.deltaVMs, 0),
  };
}

/**
 * Where the flight is at `t` seconds after ignition.
 *
 * @returns {{stageIndex:number, burning:boolean, deltaVMs:number, altitudeKm:number,
 *   pitchDeg:number, fairing:boolean, destroyed:boolean}} stageIndex is the lowest stage
 *   still attached; pitchDeg is the angle above the horizon (90 = straight up).
 */
export function flightAt(plan, t) {
  const destroyed = plan?.explodeAt !== undefined && t >= plan.explodeAt;
  if (!plan || plan.outcome === 'pad') {
    return { stageIndex: 0, burning: !destroyed && t < (plan?.durationS ?? 0), deltaVMs: 0, altitudeKm: 0, pitchDeg: 90, fairing: true, destroyed };
  }
  // After the vehicle is destroyed, everything stays where it was at that moment.
  if (destroyed) t = plan.explodeAt;
  let deltaVMs = 0;
  let burning = false;
  for (const phase of plan.phases) {
    if (t >= phase.end) {
      deltaVMs += phase.stage.deltaVMs;
    } else {
      if (t >= phase.start) {
        deltaVMs += gainedAfter(phase.stage, t - phase.start);
        burning = true;
      }
      break;
    }
  }
  // A spent stage stays attached for one second after burnout, then separates.
  const last = plan.phases.length - 1;
  const stageIndex = plan.phases.filter((p) => p.index < last && t >= p.end + 1).length;

  // Progress towards orbit drives the illustrative climb and the turn over.
  const goal = Math.max(plan.totalDeltaVMs, LEO_DELTA_V);
  const p = Math.min(1, deltaVMs / goal);
  const peakKm = ORBIT_KM * Math.min(1, plan.totalDeltaVMs / LEO_DELTA_V);
  // Slow off the pad, steep through the middle, levelling out near orbit.
  const u = Math.min(1, p / 0.65);
  let altitudeKm = peakKm * u * u * (2 - u);
  let pitchDeg = 90 * (1 - p) ** 1.5;

  if (plan.outcome === 'short' && t > plan.burnEndS) {
    // Out of propellant below orbital speed: the climb rolls over and falls back.
    const fall = Math.min(1, (t - plan.burnEndS) / (plan.explodeAt - plan.burnEndS));
    altitudeKm *= 1 - fall ** 2;
    pitchDeg = -60 * fall;
  }
  return {
    stageIndex,
    burning,
    deltaVMs,
    altitudeKm: Math.max(0, altitudeKm),
    pitchDeg,
    fairing: !(plan.fairingAt !== undefined && t >= plan.fairingAt),
    destroyed,
  };
}
