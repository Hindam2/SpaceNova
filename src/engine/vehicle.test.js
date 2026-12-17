import { describe, expect, test } from 'vitest';
import {
  analyseVehicle,
  DELTA_V_TARGETS,
  effectiveIsp,
  G0,
  payloadCapacity,
  splitStages,
  verdictFor,
} from './vehicle.js';

/* Small, made-up parts with round numbers, so every figure can be worked out by hand. */
const engine = (extra = {}) => ({ kind: 'engine', name: 'Engine', dryMassKg: 1000, thrustSlN: 2_000_000, thrustVacN: 2_200_000, ispSlS: 300, ispVacS: 330, ...extra });
const vacEngine = (extra = {}) => ({ kind: 'engine', name: 'Vacuum engine', dryMassKg: 500, thrustSlN: 0, thrustVacN: 300_000, ispSlS: 0, ispVacS: 350, ...extra });
const tank = (propellant, dry, extra = {}) => ({ kind: 'tank', name: 'Tank', dryMassKg: dry, propellantMassKg: propellant, diameterM: 3.7, ...extra });
const interstage = { kind: 'interstage', name: 'Interstage', dryMassKg: 1000, diameterM: 3.7 };
const payload = (mass) => ({ kind: 'payload', name: 'Payload', dryMassKg: mass });
const fairing = { kind: 'fairing', name: 'Fairing', dryMassKg: 1000 };

const twoStage = (payloadKg = 5000) => [
  engine({ count: 9 }),
  tank(400_000, 20_000),
  interstage,
  vacEngine(),
  tank(100_000, 4000),
  payload(payloadKg),
  fairing,
];

describe('effectiveIsp', () => {
  test('is the thrust-weighted harmonic mean, not the plain average', () => {
    // 100 kN at 300 s and 100 kN at 400 s: 200 kN over a mass flow of 100/300 + 100/400.
    const isp = effectiveIsp([{ thrustN: 100e3, ispS: 300 }, { thrustN: 100e3, ispS: 400 }]);
    expect(isp).toBeCloseTo(200 / (100 / 300 + 100 / 400), 9);
    expect(isp).toBeLessThan(350);
  });

  test('ignores engines without thrust or specific impulse, and is 0 with none', () => {
    expect(effectiveIsp([{ thrustN: 1e5, ispS: 300 }, { thrustN: 0, ispS: 400 }])).toBeCloseTo(300, 9);
    expect(effectiveIsp([])).toBe(0);
  });
});

describe('splitStages', () => {
  test('an interstage ends the stage below it, and payload parts are kept apart', () => {
    const { stages, payloadParts } = splitStages(twoStage());
    expect(stages.map((s) => s.map((p) => p.kind))).toEqual([['engine', 'tank', 'interstage'], ['engine', 'tank']]);
    expect(payloadParts.map((p) => p.kind)).toEqual(['payload', 'fairing']);
  });

  test('a group without propulsion is not a stage', () => {
    const { stages } = splitStages([interstage, engine(), tank(1000, 100)]);
    expect(stages).toHaveLength(1);
  });
});

describe('analyseVehicle', () => {
  const analysis = analyseVehicle(twoStage());

  test('applies the rocket equation to each stage, by hand', () => {
    const [first, second] = analysis.stages;
    // Stage 2 ignites with its own wet mass plus payload and fairing: 500 + 4000 + 100000 + 6000.
    expect(second.igniteMassKg).toBe(110_500);
    expect(second.burnoutMassKg).toBe(10_500);
    expect(second.deltaVMs).toBeCloseTo(350 * G0 * Math.log(110_500 / 10_500), 6);
    // Stage 1 lifts everything: 9 engines, its tank, the interstage, and the whole of stage 2 and up.
    expect(first.igniteMassKg).toBe(9000 + 420_000 + 1000 + 110_500);
    expect(first.deltaVMs).toBeCloseTo(300 * G0 * Math.log(first.igniteMassKg / (first.igniteMassKg - 400_000)), 6);
    expect(analysis.totalDeltaVMs).toBeCloseTo(first.deltaVMs + second.deltaVMs, 6);
  });

  test('the first stage runs at sea level, the upper stages in vacuum', () => {
    const [first, second] = analysis.stages;
    expect(first.thrustN).toBe(18_000_000);
    expect(first.ispS).toBeCloseTo(300, 9);
    expect(second.thrustN).toBe(300_000);
    expect(second.ispS).toBeCloseTo(350, 9);
    expect(first.engineCount).toBe(9);
  });

  test('burn time is propellant over mass flow, and thrust-to-weight is at ignition', () => {
    const [first] = analysis.stages;
    expect(first.massFlowKgS).toBeCloseTo(18e6 / (300 * G0), 6);
    expect(first.burnTimeS).toBeCloseTo(400_000 / first.massFlowKgS, 6);
    expect(analysis.liftoffTwr).toBeCloseTo(18e6 / (first.igniteMassKg * G0), 9);
  });

  test('totals and fractions add up', () => {
    expect(analysis.grossMassKg).toBe(9000 + 420_000 + 1000 + 500 + 104_000 + 6000);
    expect(analysis.payloadMassKg).toBe(6000);
    expect(analysis.propellantMassKg).toBe(500_000);
    expect(analysis.dryMassKg).toBe(analysis.grossMassKg - 500_000 - 6000);
    expect(analysis.payloadFraction).toBeCloseTo(6000 / analysis.grossMassKg, 12);
    expect(analysis.flyable).toBe(true);
  });

  test('marks the targets it reaches and names the best and the next', () => {
    const reached = analysis.targets.filter((t) => t.reached).map((t) => t.key);
    expect(analysis.targets).toHaveLength(DELTA_V_TARGETS.length);
    for (const target of analysis.targets) {
      expect(target.reached).toBe(analysis.totalDeltaVMs >= target.deltaV);
      expect(target.marginMs).toBeCloseTo(analysis.totalDeltaVMs - target.deltaV, 6);
    }
    expect(analysis.best?.key ?? null).toBe(reached.at(-1) ?? null);
  });

  test('a count stands for that many identical units', () => {
    const one = analyseVehicle([engine({ count: 2 }), tank(10_000, 1000), payload(100)]);
    const two = analyseVehicle([engine({ dryMassKg: 2000, thrustSlN: 4_000_000, thrustVacN: 4_400_000 }), tank(10_000, 1000), payload(100)]);
    expect(one.totalDeltaVMs).toBeCloseTo(two.totalDeltaVMs, 9);
    expect(one.liftoffThrustN).toBe(two.liftoffThrustN);
  });
});

describe('findings', () => {
  const messages = (parts) => analyseVehicle(parts).findings.map((f) => `${f.level}: ${f.message}`);

  test('an empty pad and a stack without propulsion', () => {
    expect(messages([])).toEqual([expect.stringMatching(/^info: Nothing on the pad/)]);
    expect(messages([payload(100)])).toContainEqual(expect.stringMatching(/^error: No propulsive stage/));
  });

  test('a stage without an engine, or without propellant', () => {
    expect(messages([tank(1000, 100), interstage, engine(), tank(1000, 100), payload(10)])).toContainEqual(
      expect.stringMatching(/Stage 1 carries propellant but has no engine/),
    );
    expect(messages([engine(), interstage, payload(10)])).toContainEqual(
      expect.stringMatching(/Stage 1 has an engine but no propellant/),
    );
  });

  test('a vacuum engine cannot start from the ground', () => {
    expect(messages([vacEngine(), tank(1000, 100), payload(10)])).toContainEqual(
      expect.stringMatching(/produces no thrust at this altitude/),
    );
  });

  test('thrust-to-weight below 1, below 1.2 and above 2.2', () => {
    expect(messages([engine(), tank(400_000, 20_000), payload(10)])).toContainEqual(expect.stringMatching(/cannot leave the pad/));
    expect(messages([engine(), tank(170_000, 10_000), payload(10)])).toContainEqual(expect.stringMatching(/only 1\.\d\d/));
    expect(messages([engine({ count: 9 }), tank(50_000, 5000), payload(10)])).toContainEqual(expect.stringMatching(/which is high/));
  });

  test('an odd number of strap-on boosters is off the centreline', () => {
    const booster = { kind: 'booster', name: 'Solid motor', dryMassKg: 5000, propellantMassKg: 40_000, thrustSlN: 2e6, thrustVacN: 2.1e6, ispSlS: 265, ispVacS: 280 };
    expect(messages([engine({ count: 9 }), tank(400_000, 20_000), { ...booster, count: 3 }, payload(10)])).toContainEqual(
      expect.stringMatching(/odd number \(3\)/),
    );
    expect(messages([engine({ count: 9 }), tank(400_000, 20_000), { ...booster, count: 1 }, payload(10)])).toContainEqual(
      expect.stringMatching(/A single Solid motor/),
    );
    expect(messages([engine({ count: 9 }), tank(400_000, 20_000), { ...booster, count: 2 }, payload(10)]).join()).not.toMatch(/centreline/);
  });

  test('no payload, a fairing below hardware, mismatched diameters and a heavy structure', () => {
    expect(messages([engine({ count: 9 }), tank(400_000, 20_000)])).toContainEqual(expect.stringMatching(/No payload on the stack/));
    expect(messages([engine({ count: 9 }), fairing, tank(400_000, 20_000), payload(10)])).toContainEqual(
      expect.stringMatching(/fairing has vehicle hardware above it/),
    );
    expect(messages([engine({ count: 9 }), tank(400_000, 20_000, { diameterM: 5.2 }), { ...interstage, diameterM: 3.7 }, vacEngine(), tank(1000, 100), payload(10)])).toContainEqual(
      expect.stringMatching(/needs an adapter/),
    );
    expect(messages([engine({ count: 9 }), tank(400_000, 300_000), payload(10)])).toContainEqual(
      expect.stringMatching(/% structure by mass/),
    );
  });
});

describe('verdictFor', () => {
  test('names the outcome of every kind of analysis', () => {
    expect(verdictFor(null)).toBeNull();
    expect(verdictFor(analyseVehicle([vacEngine(), tank(1000, 100), payload(1)])).label).toBe('Will not fly');
    expect(verdictFor({ findings: [], stages: [] }).label).toBe('Incomplete');
    const short = verdictFor(analyseVehicle([engine(), tank(100_000, 10_000), payload(1000)]));
    expect(short.label).toBe('Reaches no orbit');
    expect(short.detail).toMatch(/km\/s short of low Earth orbit/);
    expect(verdictFor({ findings: [], stages: [{}], best: null, nextUp: null, totalDeltaVMs: 0 }).detail).toBe(
      'Not enough velocity change for low Earth orbit.',
    );
    const good = verdictFor(analyseVehicle(twoStage(1000)));
    expect(good.tone).toBe('good');
    expect(good.label).toMatch(/^Reaches /);
  });
});

describe('payloadCapacity', () => {
  test('finds the largest payload that still reaches the target', () => {
    const { payloadKg } = payloadCapacity(twoStage(), 'leo');
    expect(analyseVehicle(twoStage(payloadKg)).totalDeltaVMs).toBeGreaterThanOrEqual(9400);
    expect(analyseVehicle(twoStage(payloadKg + 2)).totalDeltaVMs).toBeLessThan(9400);
  });

  test('a harder target carries less, and an unknown or unreachable one gives null', () => {
    expect(payloadCapacity(twoStage(), 'gto').payloadKg).toBeLessThan(payloadCapacity(twoStage(), 'leo').payloadKg);
    expect(payloadCapacity(twoStage(), 'mars')).toBeNull();
    expect(payloadCapacity([engine(), tank(10_000, 9000)], 'leo')).toBeNull();
  });
});
