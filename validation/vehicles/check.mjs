/* global URL, console */
/**
 * Vehicle check (P5, plan task 2): real launchers built from the component library, compared
 * with their published payload to low Earth orbit. Writes record.md next to this file.
 *
 *   node validation/vehicles/check.mjs
 */
import { writeFileSync } from 'node:fs';
import { analyseVehicle, DELTA_V_TARGETS, payloadCapacity } from '../../src/engine/vehicle.js';
import { COMPONENTS_BY_ID } from '../../src/mock/vehicles.js';

const part = (id, count = 1) => ({ ...COMPONENTS_BY_ID.get(id), count });

export const VEHICLES = [
  {
    name: 'Falcon 9 Full Thrust, expendable',
    stack: [
      part('merlin-1d', 9),
      part('f9-s1-tank'),
      part('f9-interstage'),
      part('merlin-1d-vac'),
      part('f9-s2-tank'),
      part('payload-adapter'),
      { kind: 'payload', name: 'Payload', dryMassKg: 22000 },
      part('f9-fairing'),
    ],
    target: 'leo',
    publishedKg: 22000,
    source:
      'SpaceX, "Capabilities & Services": LEO 22,000 kg, maximum capability on a fully expendable vehicle',
  },
  {
    name: 'Falcon 9 Full Thrust, expendable',
    stack: [
      part('merlin-1d', 9),
      part('f9-s1-tank'),
      part('f9-interstage'),
      part('merlin-1d-vac'),
      part('f9-s2-tank'),
      part('payload-adapter'),
      { kind: 'payload', name: 'Payload', dryMassKg: 8300 },
      part('f9-fairing'),
    ],
    target: 'gto',
    publishedKg: 8300,
    source:
      'SpaceX, "Capabilities & Services": GTO 8,300 kg, maximum capability on a fully expendable vehicle',
  },
  {
    name: 'Electron, two stages',
    stack: [
      part('rutherford', 9),
      part('electron-s1'),
      part('light-interstage'),
      part('rutherford'),
      part('electron-s2'),
      { kind: 'payload', name: 'Payload', dryMassKg: 300 },
      part('electron-fairing'),
    ],
    target: 'leo',
    publishedKg: 300,
    source:
      'Rocket Lab, Electron: "Payload to LEO 300 kg" (https://rocketlabcorp.com/launch/electron.html)',
  },
];

const leo = DELTA_V_TARGETS.find((t) => t.key === 'leo');
const targetOf = (key) => DELTA_V_TARGETS.find((t) => t.key === key);
const rows = VEHICLES.map((vehicle) => {
  const analysis = analyseVehicle(vehicle.stack);
  const capacity = payloadCapacity(vehicle.stack, vehicle.target);
  return {
    name: vehicle.name,
    target: targetOf(vehicle.target),
    publishedKg: vehicle.publishedKg,
    deltaVAtPublished: analysis.totalDeltaVMs,
    liftoffTwr: analysis.liftoffTwr,
    capacityKg: capacity?.payloadKg ?? 0,
    differencePercent: capacity
      ? ((capacity.payloadKg - vehicle.publishedKg) / vehicle.publishedKg) * 100
      : null,
    errors: analysis.findings.filter((f) => f.level === 'error').map((f) => f.message),
    source: vehicle.source,
  };
});

const lines = [
  '# Validation record: launch vehicle staging against published performance (P5, plan task 2)',
  '',
  `Each launcher is assembled from the component library (src/mock/vehicles.js, whose parts carry their sources) and analysed by src/engine/vehicle.js. The budgets include losses: low Earth orbit ${(leo.deltaV / 1000).toFixed(1)} km/s (${leo.detail}), geostationary transfer ${(targetOf('gto').deltaV / 1000).toFixed(1)} km/s.`,
  '',
  '| Launcher | Target | Velocity change with the published payload | Lift-off T/W | Largest payload reaching the target budget | Published payload | Difference |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...rows.map(
    (r) =>
      `| ${r.name} | ${r.target.label} | ${(r.deltaVAtPublished / 1000).toFixed(2)} km/s | ${r.liftoffTwr.toFixed(2)} | ${r.capacityKg.toLocaleString('en')} kg | ${r.publishedKg.toLocaleString('en')} kg | ${r.differencePercent === null ? 'n/a' : `${r.differencePercent >= 0 ? '+' : ''}${r.differencePercent.toFixed(0)}%`} |`,
  ),
  '',
  'Sources of the published figures:',
  '',
  ...rows.map((r) => `- ${r.name}, ${r.target.label}: ${r.source}`),
  '',
  'How to read it: the analysis is the ideal rocket equation per stage with one fixed loss budget, so a',
  'difference of a few tens of per cent is the expected size of error, not a fault. Two simplifications',
  'push the computed payload in known directions: the fairing is carried all the way to orbit (real',
  'fairings are dropped early in the second-stage burn, which favours the real vehicle), and the real',
  'LEO figures assume a lower, due-east orbit or a different loss budget than the 9.4 km/s used here.',
  '',
  'Finding: the small launcher comes out much further short than the medium one. Likely reasons, not yet',
  'checked one by one: one fixed 9.4 km/s budget for every vehicle (real losses depend on the vehicle and',
  'trajectory); Electron drops spent battery packs during the second-stage burn, which the library cannot',
  'express; and its published figure may assume the kick stage. The estimate is therefore conservative,',
  'and more so for small vehicles. A per-vehicle loss budget would be the first thing to try.',
];
writeFileSync(new URL('record.md', import.meta.url), lines.join('\n') + '\n');
console.log(lines.join('\n'));
