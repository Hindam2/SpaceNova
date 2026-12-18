import { describe, expect, test } from 'vitest';
import { analyseVehicle } from './vehicle.js';
import { flightAt, planLaunch, COAST_S, ORBIT_KM } from './launch.js';
import { COMPONENTS_BY_ID } from '../mock/vehicles.js';

const stackOf = (entries) =>
  entries.map(([id, count = 1], i) => ({ ...COMPONENTS_BY_ID.get(id), slotId: `s${i}`, count }));

const FALCON = analyseVehicle(
  stackOf([
    ['merlin-1d', 9],
    ['f9-s1-tank'],
    ['f9-interstage'],
    ['merlin-1d-vac'],
    ['f9-s2-tank'],
    ['payload-adapter'],
    ['comsat'],
    ['f9-fairing'],
  ]),
);

describe('planLaunch', () => {
  test('a two-stage orbital vehicle burns, separates and reaches orbit', () => {
    const plan = planLaunch(FALCON);
    expect(plan.outcome).toBe('orbit');
    expect(plan.phases).toHaveLength(2);
    expect(plan.phases[1].start).toBeCloseTo(plan.phases[0].end + COAST_S);
    const labels = plan.events.map((e) => e.label);
    expect(labels).toContain('Stage 1 separation');
    expect(labels).toContain('Fairing separation');
    expect(labels.at(-1)).toMatch(/^Orbit reached/);
    // Events come in time order.
    expect(plan.events.map((e) => e.t)).toEqual([...plan.events.map((e) => e.t)].sort((a, b) => a - b));
  });

  test('nothing to fly gives no plan, and too little thrust stays on the pad', () => {
    expect(planLaunch(analyseVehicle([]))).toBeNull();
    const heavy = analyseVehicle(stackOf([['rutherford'], ['f9-s1-tank'], ['comsat']]));
    expect(planLaunch(heavy).outcome).toBe('pad');
    expect(flightAt(planLaunch(heavy), 10).destroyed).toBe(true);
  });

  test('a broken upper stage breaks up in flight, and a short flight crashes later', () => {
    const noUpperEngine = analyseVehicle(stackOf([['merlin-1d', 9], ['f9-s1-tank'], ['f9-interstage'], ['f9-s2-tank'], ['comsat']]));
    const breakup = planLaunch(noUpperEngine);
    expect(breakup.outcome).toBe('breakup');
    expect(flightAt(breakup, breakup.explodeAt - 2).destroyed).toBe(false);
    expect(flightAt(breakup, breakup.explodeAt).destroyed).toBe(true);
    expect(flightAt(breakup, breakup.explodeAt).altitudeKm).toBeGreaterThan(10);

    const short = planLaunch({ ...FALCON, best: null });
    expect(short.outcome).toBe('short');
    expect(short.explodeAt).toBeGreaterThan(breakup.explodeAt);
    expect(flightAt(short, short.explodeAt).altitudeKm).toBe(0);
    expect(planLaunch(FALCON).explodeAt).toBeUndefined();
  });
});

describe('flightAt', () => {
  const plan = planLaunch(FALCON);

  test('the velocity gained matches the builder at every burnout', () => {
    expect(flightAt(plan, plan.phases[0].end).deltaVMs).toBeCloseTo(FALCON.stages[0].deltaVMs, 0);
    expect(flightAt(plan, plan.durationS).deltaVMs).toBeCloseTo(FALCON.totalDeltaVMs, 0);
  });

  test('climbs, turns over and ends in orbit', () => {
    const start = flightAt(plan, 0);
    const end = flightAt(plan, plan.durationS);
    expect(start).toMatchObject({ stageIndex: 0, burning: true, altitudeKm: 0, pitchDeg: 90 });
    expect(end.altitudeKm).toBeCloseTo(ORBIT_KM, 0);
    expect(end.pitchDeg).toBeCloseTo(0, 0);
    expect(end.burning).toBe(false);
  });

  test('the first stage drops off one second after burnout and the fairing later', () => {
    const { end } = plan.phases[0];
    expect(flightAt(plan, end + 0.5).stageIndex).toBe(0);
    expect(flightAt(plan, end + 1.5).stageIndex).toBe(1);
    expect(flightAt(plan, plan.fairingAt - 1).fairing).toBe(true);
    expect(flightAt(plan, plan.fairingAt + 1).fairing).toBe(false);
  });
});
