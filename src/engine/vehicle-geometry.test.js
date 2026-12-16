import { describe, expect, test } from 'vitest';
import { centreOfMass, centreOfPressure, layoutVehicle, stabilityOf, vehicleGeometry } from './vehicle-geometry.js';

/* A model rocket from the textbook: a 1 m body tube of 10 cm and a 30 cm conical nose. */
const tube = { kind: 'tank', name: 'Body tube', dryMassKg: 10, diameterM: 0.1, lengthM: 1, slotId: 'tube' };
const cone = { kind: 'payload', name: 'Nose cone', dryMassKg: 2, diameterM: 0.1, lengthM: 0.3, slotId: 'nose' };

describe('layoutVehicle', () => {
  test('stacks in-line parts bottom first and counts stages at each interstage', () => {
    const layout = layoutVehicle([
      { kind: 'engine', name: 'E', dryMassKg: 100, lengthM: 2, slotId: 'e' },
      { ...tube, lengthM: 10 },
      { kind: 'interstage', name: 'I', dryMassKg: 50, lengthM: 1, slotId: 'i' },
      { ...tube, lengthM: 5, slotId: 't2' },
      { kind: 'unknown', name: 'ignored' },
    ]);
    expect(layout.items.map((i) => [i.yBottom, i.yTop, i.stage])).toEqual([
      [0, 2, 1],
      [2, 12, 1],
      [12, 13, 1],
      [13, 18, 2],
    ]);
    expect(layout.totalLengthM).toBe(18);
    expect(layout.grossMassKg).toBe(100 + 10 + 50 + 10);
  });

  test('a fairing closes over the payload and adapter beneath it', () => {
    const layout = layoutVehicle([
      { ...tube, lengthM: 10 },
      { kind: 'adapter', name: 'A', dryMassKg: 1, lengthM: 0.5, diameterM: 0.1, slotId: 'a' },
      { ...cone, lengthM: 1 },
      { kind: 'fairing', name: 'F', dryMassKg: 3, lengthM: 1, diameterM: 0.15, slotId: 'f' },
    ]);
    const fairing = layout.items.find((i) => i.kind === 'fairing');
    expect(fairing).toMatchObject({ yBottom: 10, yTop: 11.5, lengthM: 1.5, encloses: ['a', 'nose'] });
    expect(layout.items.filter((i) => i.enclosed).map((i) => i.slotId)).toEqual(['a', 'nose']);
    expect(layout.totalLengthM).toBe(11.5);
  });

  test('a strap-on booster hangs alongside its stage and does not lengthen the vehicle', () => {
    const layout = layoutVehicle([
      { kind: 'engine', name: 'E', dryMassKg: 100, lengthM: 2, slotId: 'e' },
      { ...tube, lengthM: 10 },
      { kind: 'booster', name: 'B', dryMassKg: 500, propellantMassKg: 1000, lengthM: 8, count: 2, slotId: 'b' },
    ]);
    expect(layout.boosters[0]).toMatchObject({ yBottom: 0, yTop: 8, stage: 1, massKg: 3000 });
    expect(layout.totalLengthM).toBe(12);
  });
});

describe('centreOfMass', () => {
  test('is the mass-weighted middle of the parts', () => {
    const cog = centreOfMass(layoutVehicle([tube, cone]));
    // 10 kg at 0.5 m and 2 kg at 1.15 m.
    expect(cog.yM).toBeCloseTo((10 * 0.5 + 2 * 1.15) / 12, 12);
    expect(cog.massKg).toBe(12);
  });

  test('is null without mass', () => {
    expect(centreOfMass(layoutVehicle([{ ...tube, dryMassKg: 0 }]))).toBeNull();
  });
});

describe('centreOfPressure (Barrowman with body lift)', () => {
  test('matches the textbook terms for a conical nose on a tube', () => {
    const cop = centreOfPressure(layoutVehicle([tube, cone]));
    const area = (Math.PI / 4) * 0.1 ** 2;
    const terms = [
      { cn: 2, x: 0.666 * 0.3 }, // the cone, at two-thirds of its length
      { cn: (1.1 * 0.1 * 0.3) / area, x: 0.15 }, // body lift of the nose section
      { cn: (1.1 * 0.1 * 1) / area, x: 0.8 }, // body lift of the tube
    ];
    const cn = terms.reduce((n, t) => n + t.cn, 0);
    const x = terms.reduce((n, t) => n + t.cn * t.x, 0) / cn;
    expect(cop.cnAlpha).toBeCloseTo(cn, 9);
    expect(cop.yM).toBeCloseTo(1.3 - x, 9);
    expect(cop.contributions.map((c) => c.kind)).toEqual(['nose', 'body', 'body']);
  });

  test('an ogive fairing puts its centre of pressure further forward than a cone', () => {
    const fairingNose = { kind: 'fairing', name: 'Ogive', dryMassKg: 2, diameterM: 0.1, lengthM: 0.3, slotId: 'o' };
    expect(centreOfPressure(layoutVehicle([tube, fairingNose])).contributions[0].xM).toBeCloseTo(0.466 * 0.3, 9);
  });

  test('a change of diameter adds a shoulder term, spread over an adapter', () => {
    const wide = { ...tube, diameterM: 0.2, slotId: 'wide' };
    const adapter = { kind: 'interstage', name: 'Taper', dryMassKg: 1, diameterM: 0.1, lengthM: 0.2, slotId: 'taper' };
    const plain = centreOfPressure(layoutVehicle([wide, adapter, cone]));
    expect(plain.contributions.find((c) => c.kind === 'transition')).toMatchObject({ label: '0.10 m to 0.20 m' });
    const tapered = centreOfPressure(layoutVehicle([wide, { ...adapter, kind: 'adapter', diameterM: 0.1 }, { ...cone, slotId: 'n2' }]));
    expect(tapered).not.toBeNull();
  });

  test('is unavailable without an outline, or when the method breaks down', () => {
    expect(centreOfPressure(layoutVehicle([{ kind: 'engine', name: 'E', dryMassKg: 1, slotId: 'e' }]))).toBeNull();
    expect(centreOfPressure(layoutVehicle([{ ...tube, diameterM: 0 }]))).toBeNull();
    // A wide nose on a narrow stub with no body to speak of: the shoulder cancels the nose and the
    // answer lands outside the vehicle, the known limit of the method.
    const broken = layoutVehicle([
      { ...tube, diameterM: 0.1, lengthM: 0.05, slotId: 'stub' },
      { ...cone, diameterM: 3, lengthM: 0.05 },
    ]);
    expect(centreOfPressure(broken)).toBeNull();
  });
});

describe('stability', () => {
  test('a rocket with its weight forward is stable, one with its weight aft is not', () => {
    const noseHeavy = vehicleGeometry([tube, { ...cone, dryMassKg: 40 }]);
    expect(noseHeavy.stability).toMatchObject({ stable: true, label: 'Statically stable' });
    expect(noseHeavy.stability.calibers).toBeCloseTo((noseHeavy.cog.yM - noseHeavy.cop.yM) / 0.1, 9);

    const tailHeavy = vehicleGeometry([{ kind: 'engine', name: 'E', dryMassKg: 500, lengthM: 0.1, slotId: 'e' }, tube, cone]);
    expect(tailHeavy.stability).toMatchObject({ stable: false, label: 'Aerodynamically unstable' });
  });

  test('is null when either centre is missing', () => {
    expect(stabilityOf({ maxDiameterM: 1 }, null, { yM: 1 })).toBeNull();
    expect(stabilityOf({ maxDiameterM: 0 }, { yM: 1 }, { yM: 1 })).toBeNull();
    expect(vehicleGeometry().stability).toBeNull();
  });
});
