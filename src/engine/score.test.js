import { describe, expect, test } from 'vitest';
import { DEFAULTS, qualityBand } from './defaults.js';
import { resolveConflicts, scorePass } from './score.js';

const pass = {
  maxElevation: 80,
  durationSeconds: 660,
  eclipseState: 'sunlit',
  sunElevation: -18,
  magnitude: -1,
  cloudCover: 0,
  freshness: { key: 'fresh', label: 'Fresh' },
};

describe('scorePass (A.8)', () => {
  test('a perfect pass scores 1', () => {
    const { score, band, degraded } = scorePass(pass);
    expect(score).toBeCloseTo(1, 12);
    expect(band.key).toBe('excellent');
    expect(degraded).toBe(false);
  });

  test('the contributions add up to the score and the weights are normalised', () => {
    const result = scorePass({ ...pass, maxElevation: 40, cloudCover: 0.5 });
    const sum = result.terms.reduce((total, term) => total + term.contribution, 0);
    expect(sum).toBeCloseTo(result.score, 12);
    const doubled = { ...DEFAULTS, scoreWeights: Object.fromEntries(Object.entries(DEFAULTS.scoreWeights).map(([k, v]) => [k, v * 2])) };
    expect(scorePass({ ...pass, maxElevation: 40 }, doubled).score).toBeCloseTo(scorePass({ ...pass, maxElevation: 40 }).score, 12);
  });

  test('each term follows its own rule', () => {
    const terms = (input) => Object.fromEntries(scorePass({ ...pass, ...input }).terms.map((t) => [t.key, t.value]));
    expect(terms({ maxElevation: 10 }).elevation).toBe(0);
    expect(terms({ maxElevation: 45 }).elevation).toBeCloseTo(35 / 70, 12);
    expect(terms({ durationSeconds: 120 }).duration).toBe(0);
    expect(terms({ eclipseState: 'umbra' }).illumination).toBe(0);
    expect(terms({ eclipseState: 'penumbra', magnitude: 7 }).illumination).toBeCloseTo(0.35 * 0.55, 12);
    expect(terms({ magnitude: null }).illumination).toBeCloseTo(0.55 + 0.45 * 0.5, 12);
    expect(terms({ sunElevation: -6 }).sky).toBe(0);
    expect(terms({ cloudCover: 0.75 }).sky).toBeCloseTo(0.25, 12);
    expect(terms({ freshness: { key: 'stale' } }).freshness).toBeCloseTo(0.3, 12);
    expect(terms({ freshness: undefined }).freshness).toBe(1);
  });

  test('without a cloud forecast the sky term uses darkness only and is marked degraded', () => {
    const result = scorePass({ ...pass, cloudCover: null });
    expect(result.degraded).toBe(true);
    expect(result.terms.find((t) => t.key === 'sky')).toMatchObject({ value: 1, degraded: true });
  });

  test('a zero total weight does not divide by zero', () => {
    const none = { ...DEFAULTS, scoreWeights: { elevation: 0, duration: 0, illumination: 0, sky: 0, freshness: 0 } };
    expect(scorePass(pass, none).score).toBe(0);
  });
});

describe('qualityBand', () => {
  test.each([
    [0.9, 'excellent'],
    [0.6, 'good'],
    [0.4, 'fair'],
    [0.1, 'poor'],
    [-1, 'poor'],
  ])('%d is %s', (score, key) => {
    expect(qualityBand(score).key).toBe(key);
  });
});

describe('resolveConflicts (A.9)', () => {
  const at = (minute) => new Date(Date.UTC(2026, 2, 20, 20, minute)).toISOString();
  const window = (id, from, to, score) => ({ id, aos: at(from), los: at(to), score });

  test('keeps the higher-scoring of two overlapping windows', () => {
    const { kept, dropped } = resolveConflicts([window('a', 0, 10, 0.5), window('b', 5, 15, 0.8)]);
    expect(kept.map((w) => w.id)).toEqual(['b']);
    expect(dropped).toHaveLength(1);
    expect(dropped[0]).toMatchObject({ id: 'a', droppedFor: { id: 'b' } });
    expect(dropped[0].reason).toContain('2 minute');
  });

  test('drops a window inside the turnaround gap and keeps one just after it', () => {
    const tight = resolveConflicts([window('a', 0, 10, 0.9), window('b', 11, 20, 0.5)]);
    expect(tight.kept.map((w) => w.id)).toEqual(['a']);
    const clear = resolveConflicts([window('a', 0, 10, 0.9), window('b', 12, 20, 0.5)]);
    expect(clear.kept.map((w) => w.id)).toEqual(['a', 'b']);
  });

  test('a zero gap allows back-to-back windows, and both lists come back in time order', () => {
    const config = { ...DEFAULTS, turnaroundMinutes: 0 };
    const { kept } = resolveConflicts([window('late', 30, 40, 0.1), window('a', 0, 10, 0.2), window('b', 10, 20, 0.9)], config);
    expect(kept.map((w) => w.id)).toEqual(['a', 'b', 'late']);
  });
});
