import { expect, test } from 'vitest';
import { findPasses } from './passes.js';
import { stateAt } from './propagate.js';
import { CAIRO, EPOCH, objectFor, orbit } from './test/fixtures.js';

/* The performance targets of SRS 6.1. CI fails when a change breaks one. */

test('one propagation step takes under 1 ms', () => {
  const { satrec } = orbit();
  const steps = 5000;
  const started = performance.now();
  for (let i = 0; i < steps; i += 1) stateAt(satrec, new Date(EPOCH.getTime() + i * 30000));
  expect((performance.now() - started) / steps).toBeLessThan(1);
});

test('the passes of 10 objects over 7 days take under 5 s', () => {
  const objects = Array.from({ length: 10 }, (_, i) => {
    const o = orbit({ raan: i * 36, meanAnomaly: i * 30, altitudeKm: 400 + i * 50, noradId: 99100 + i });
    return { satrec: o.satrec, object: objectFor(o, { id: `object-${i}` }) };
  });
  const started = performance.now();
  const total = objects.reduce(
    (sum, { satrec, object }) =>
      sum + findPasses({ satrec, object, observer: CAIRO, start: EPOCH, hours: 24 * 7 }).length,
    0,
  );
  expect(total).toBeGreaterThan(100);
  expect(performance.now() - started).toBeLessThan(5000);
});
