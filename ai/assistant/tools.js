/* global console, structuredClone */
import { CAPABILITIES } from '../../src/lib/capabilities.js';
import { TOOLS, TOOLS_BY_NAME } from './agent.js';

/*
 * Running a tool. Every tool is read-only: it calls one method of an adapter, which reads
 * SpaceNova's data with the signed-in person's permissions, and returns the envelope
 * { data, meta }. This file keeps the data the model needs and always adds where it came from
 * and how old it is (plan task 7: "Each tool returns the envelope's source and age").
 *
 * Two adapters implement the same methods:
 *   ai/assistant/adapters/fixture.js     the src/api fixture modules (works with no backend)
 *   server/modules/assistant/adapter.js  the server's own services (the live data)
 */

/** A tool result is cut to this many characters, so one answer cannot eat the budget. */
export const RESULT_LIMIT = 12_000;

const can = (role, capability) => (CAPABILITIES[role] ?? CAPABILITIES.guest).includes(capability);

/** The tool definitions this role is offered, in the shape the Messages API takes. */
export function toolsFor(role) {
  return TOOLS.filter((tool) => can(role, tool.capability)).map(
    ({ name, description, input_schema }) => ({ name, description, input_schema }),
  );
}

/** Where a result came from and how old it is, for the model and for the chips in the drawer. */
export function sourceOf(meta = {}, now = new Date()) {
  const asOf = meta.dataAsOf ?? meta.retrievedAt ?? null;
  const ageMinutes =
    meta.cacheAgeMinutes ??
    (asOf ? Math.max(0, Math.round((now - new Date(asOf)) / 60_000)) : null);
  return {
    label: meta.sourceLabel ?? meta.source ?? 'SpaceNova',
    kind: meta.kind ?? 'fixture',
    retrievedAt: meta.retrievedAt ?? null,
    ageMinutes,
    degraded: Boolean(meta.degraded),
    degradedReason: meta.degradedReason ?? null,
  };
}

const round = (value, digits = 1) =>
  typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(digits)) : value;

/** The parts of a pass the model needs to answer; the drawing data stays out. */
export function compactPass(pass) {
  return {
    id: pass.id,
    objectId: pass.objectId,
    objectName: pass.objectName,
    aos: pass.aos,
    tca: pass.tca,
    los: pass.los,
    durationMinutes: round(pass.durationSeconds / 60),
    maxElevationDeg: round(pass.maxElevation),
    azimuthRiseDeg: round(pass.azimuthAos, 0),
    azimuthSetDeg: round(pass.azimuthLos, 0),
    magnitude: round(pass.magnitude),
    visible: pass.visibility?.visible ?? null,
    notVisibleBecause: pass.visibility?.reason ?? null,
    visibleFrom: pass.visibility?.segment?.start ?? null,
    visibleUntil: pass.visibility?.segment?.end ?? null,
    score: round(pass.score, 0),
    scoreBand: pass.scoreBand,
    cloudCover: round(pass.cloudCover, 2),
    cloudLabel: pass.cloudLabel ?? null,
    elementSetFreshness: pass.freshness?.label ?? pass.freshness?.band ?? null,
  };
}

/** Keep the JSON under the limit by dropping rows from the longest arrays, and say so. */
export function fit(value, limit = RESULT_LIMIT) {
  let text = JSON.stringify(value);
  if (text.length <= limit) return text;
  const copy = structuredClone(value);
  const arrays = [];
  (function walk(node) {
    if (Array.isArray(node)) arrays.push(node);
    if (node && typeof node === 'object') Object.values(node).forEach(walk);
  })(copy);
  arrays.sort((a, b) => b.length - a.length);
  while (text.length > limit && arrays.some((a) => a.length > 1)) {
    const longest = arrays.find((a) => a.length > 1);
    longest.splice(Math.ceil(longest.length / 2));
    arrays.sort((a, b) => b.length - a.length);
    text = JSON.stringify({ ...copy, truncated: true });
  }
  return text.length <= limit ? text : `${text.slice(0, limit - 40)}…","truncated":true}`;
}

/**
 * Run one tool call for this person. Returns the text the model reads, the source for the drawer
 * and whether it failed. A tool the role does not have is refused here as well as in the list.
 */
export async function runTool(name, input, { user, adapter, now = new Date() }) {
  const tool = TOOLS_BY_NAME.get(name);
  if (!tool) return failed(`There is no tool named ${name}.`);
  if (!can(user.role, tool.capability))
    return failed("This person's role does not cover that tool.");
  if (typeof adapter[name] !== 'function') return failed('That tool is not available yet.');

  try {
    const { data, meta } = await adapter[name](input ?? {}, { user, now });
    const source = sourceOf(meta, now);
    return { content: fit({ data, source }), source, isError: false };
  } catch (error) {
    // Messages written for people (ApiError) go to the model; anything else is hidden.
    const message = error?.status && error.status < 500 ? error.message : 'The tool failed.';
    if (!error?.status) console.error(`[assistant] ${name} failed`, error);
    return failed(message);
  }
}

function failed(message) {
  return { content: JSON.stringify({ error: message }), source: null, isError: true };
}
