import { describe, expect, test } from 'vitest';
import { DISCLAIMER, TOOLS } from '../../../ai/assistant/agent.js';
import { repairHistory } from '../../../ai/assistant/loop.js';
import {
  figuresIn,
  needsDisclaimer,
  unsupportedFigures,
  withDisclaimer,
} from '../../../ai/assistant/rules.js';
import { fit, sourceOf, toolsFor } from '../../../ai/assistant/tools.js';

/* The assistant's rules and tool plumbing, without the server or a model. */

describe('the disclaimer rule', () => {
  test('is needed for operational, navigational and collision questions only', () => {
    expect(needsDisclaimer('What is the collision risk for the ISS?')).toBe(true);
    expect(needsDisclaimer('Can I use this to plan a deorbit burn?')).toBe(true);
    expect(needsDisclaimer('Is this good enough for operational use?')).toBe(true);
    expect(needsDisclaimer('When can I see the ISS tonight?')).toBe(false);
  });

  test('is added once, at the end', () => {
    const once = withDisclaimer('No conjunction data.', 'conjunction?');
    expect(once.endsWith(DISCLAIMER)).toBe(true);
    expect(withDisclaimer(once, 'conjunction?')).toBe(once);
    expect(withDisclaimer('Tonight at 19:42.', 'tonight?')).toBe('Tonight at 19:42.');
  });
});

describe('the figures rule', () => {
  const tool = JSON.stringify({
    data: {
      aos: '2026-12-16T18:42:13Z',
      maxElevationDeg: 61.3,
      magnitude: -3.2,
      probability: 0.92,
      kp: 3.67,
    },
  });

  test('accepts rounded figures, percentages and clock times within a minute', () => {
    expect(
      unsupportedFigures('Rises at 18:42, peaks at 61°, magnitude -3.2, 92% chance, Kp 3.7.', [
        tool,
      ]),
    ).toEqual([]);
    expect(unsupportedFigures('Rises at 18:43.', [tool])).toEqual([]);
  });

  test('reports figures that appear in no tool result', () => {
    expect(unsupportedFigures('Rises at 21:05 and peaks at 75°.', [tool])).toEqual(['21:05', '75']);
  });

  test('ignores small counts, years and link targets', () => {
    expect(
      unsupportedFigures('Two passes in 2026, see [ISS](/app/objects/25544-iss).', [tool]),
    ).toEqual([]);
    expect(figuresIn('1,234.5 km').map((f) => f.value)).toEqual([1234.5]);
  });
});

describe('tools', () => {
  test('each role is offered the tools its capabilities cover', () => {
    const names = (role) => toolsFor(role).map((t) => t.name);
    expect(names('guest')).toEqual([]);
    expect(names('user')).toHaveLength(8);
    expect(names('engineer')).toHaveLength(12);
    expect(names('researcher')).toHaveLength(11);
    expect(names('admin')).toHaveLength(9);
    expect(TOOLS.every((t) => t.input_schema.type === 'object' && t.description.length > 20)).toBe(
      true,
    );
  });

  test('every result carries its source and age', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    expect(
      sourceOf(
        { sourceLabel: 'Catalog', kind: 'provider', retrievedAt: '2026-12-15T11:30:00Z' },
        now,
      ),
    ).toMatchObject({
      label: 'Catalog',
      kind: 'provider',
      ageMinutes: 30,
    });
    expect(sourceOf({ source: 'x', cacheAgeMinutes: 7 }, now).ageMinutes).toBe(7);
  });

  test('a long result is cut to the limit and says so', () => {
    const text = fit(
      { rows: Array.from({ length: 2000 }, (_, i) => ({ i, name: `object ${i}` })) },
      5000,
    );
    expect(text.length).toBeLessThanOrEqual(5000);
    expect(JSON.parse(text).truncated).toBe(true);
  });
});

describe('repairHistory', () => {
  test('answers a tool call that never got its result', () => {
    const history = [
      { role: 'user', content: 'Kp?' },
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 't1', name: 'space_weather', input: {} }],
      },
    ];
    const fixed = repairHistory(history);
    expect(fixed[2].content[0]).toMatchObject({ tool_use_id: 't1', is_error: true });
    expect(fixed[3].role).toBe('assistant');
    expect(history).toHaveLength(2);
  });

  test('drops a question that was never answered and leaves a whole history alone', () => {
    expect(repairHistory([{ role: 'user', content: 'Hi' }])).toEqual([]);
    const whole = [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: [{ type: 'text', text: 'Hello' }] },
    ];
    expect(repairHistory(whole)).toEqual(whole);
  });
});
