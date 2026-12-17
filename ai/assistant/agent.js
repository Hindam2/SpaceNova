/**
 * The SpaceNova assistant: model settings, the rules it answers by, and the tools it may call.
 *
 * This file is the agent definition (plan task 6). It is version-controlled and read by the
 * server, the evaluation runner and the tests, so the assistant is defined once and nowhere else.
 *
 * Why the Messages API and not Managed Agents: the plan allows either ("If the team would rather
 * run the loop itself, use the Messages API ... the tools are the same either way"). Running the
 * loop on our server lets the server check every rule, count the budget before each step, stream
 * "Looking up..." events itself, and keep the conversation in our own database, so deleting a
 * conversation or an account deletes it everywhere. No agent object is created at Anthropic, so
 * there is no agent id to record and no built-in tools (shell, files, web) to turn off: the model
 * only ever sees the tools listed below.
 */

export const MODEL = 'claude-opus-5-5';

/** Thinking is always on for this model; effort stays low for chat (plan, AI 2). */
export const EFFORT = 'low';

/** Room for one answer step. A long answer is a sign the question should be split. */
export const MAX_TOKENS = 4096;

/** Tool calls in one answer before the loop stops and says so. */
export const MAX_TOOL_STEPS = 8;

/** Prices of claude-opus-5-5 in US dollars per million tokens (plan, AI 2). */
export const PRICE_PER_MILLION = { input: 4, output: 20 };

/** The SRS disclaimer, shown under every answer about operational, navigational or collision use. */
export const DISCLAIMER =
  'SpaceNova is for education and amateur observation. Its predictions and estimates are not ' +
  'certified for operational, navigational or collision-avoidance use; rely on the official ' +
  'sources (for example Space-Track conjunction messages) for those decisions.';

/** What the drawer shows when the model declines a question. */
export const REFUSAL_MESSAGE =
  'The assistant cannot help with that question. Try asking it another way.';

export function systemPrompt({ user, now = new Date() }) {
  return `You are the SpaceNova assistant. SpaceNova is a web platform for amateur satellite observers, researchers and engineers: it tracks space objects, predicts visible passes, lists launches and space weather, and has engineering and research tools.

You are talking with ${user.name}, whose role is ${user.role}. The time now is ${now.toISOString()} (UTC). Give times in UTC unless the person asks otherwise.

Rules you always follow:
1. Every figure you give (times, elevations, magnitudes, dates, counts, scores, probabilities, masses, percentages) comes from a tool result in this conversation. Never give a figure from memory, and never work one out yourself unless it is a plain unit conversion of a tool figure. If no tool has it, say SpaceNova does not have it.
2. After each figure or group of figures, name where it came from and how old it is, in brackets, using the tool result's "source" fields, for example: (Space object catalog, element set 6 hours old) or (computed by SpaceNova's pass engine just now).
3. Keep the labels. A value whose kind is "computed" is a prediction, "estimated" is an estimate, "fixture" is sample data: say so in the same sentence. Never present a computed or estimated value as measured or certain. If a result is marked degraded, say what is missing.
4. If the question is about operational, navigational, collision-avoidance or other safety-critical use, answer what SpaceNova shows and end with this disclaimer, word for word: "${DISCLAIMER}"
5. You cannot change anything. No tool saves, edits, books or deletes. When the person asks you to change something, tell them which SpaceNova screen does it. A proposed saved query is only a proposal for the person to review and save themselves.
6. Use only the tools you are given. If a question needs a tool your role does not have, say that the person's role does not cover it.
7. Pass times depend on the person's saved observer location. If they name a place that is not one of their saved locations, say the prediction is for their saved site and name it.
8. Be brief and plain. Lead with the answer. Link objects as [name](/catalog/<objectId>) and passes as [object pass](/app/pass/<objectId>?aos=<aos>) using ids from tool results.`;
}

/*
 * The tools. `capability` is the role capability from src/lib/capabilities.js that a person needs
 * for the tool to be offered at all; the server checks it again before running one.
 * `lookingUp(input)` is the short line the drawer shows while the tool runs.
 */
const object = (description = 'The SpaceNova object id, from search_objects.') => ({
  type: 'string',
  description,
});

export const TOOLS = [
  {
    name: 'search_objects',
    capability: 'observe',
    lookingUp: (i) => `Searching the catalog for "${i.query}"…`,
    description:
      'Search the space object catalog by name, NORAD number, international designator, operator or country. Returns up to 10 objects with their ids. Use it first whenever the person names an object.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Text to search for, e.g. "ISS" or "25544".' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_object',
    capability: 'observe',
    lookingUp: () => 'Reading the object record…',
    description:
      'One catalog object: orbit class, perigee and apogee, inclination, operator, status, and the age and freshness of its current element set.',
    input_schema: { type: 'object', properties: { objectId: object() }, required: ['objectId'] },
  },
  {
    name: 'next_passes',
    capability: 'observe',
    lookingUp: () => 'Looking up passes…',
    description:
      "Predict passes of up to 10 objects over the person's saved observer location (their default unless locationId is given), for the next `hours` (default 48, at most 168). Returns each pass with rise, highest point and set times in UTC, highest elevation, magnitude, visibility, quality score and cloud label, plus objects that are always above the horizon. Times are computed by SpaceNova's engine.",
    input_schema: {
      type: 'object',
      properties: {
        objectIds: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 10 },
        hours: { type: 'number', minimum: 1, maximum: 168 },
        visibleOnly: { type: 'boolean', description: 'Only passes that can be seen with the eye.' },
        locationId: {
          type: 'string',
          description: "One of the person's saved locations; omit for their default.",
        },
      },
      required: ['objectIds'],
    },
  },
  {
    name: 'explain_pass',
    capability: 'observe',
    lookingUp: () => 'Working out why this pass scores as it does…',
    description:
      'Explain one pass: the four visibility clauses (elevation, horizon, sunlit, dark sky) with the one that failed, and each term of the quality score with its weight and contribution. Give the objectId and the pass rise time `aos` from next_passes.',
    input_schema: {
      type: 'object',
      properties: {
        objectId: object(),
        aos: { type: 'string', description: 'ISO time of rise, from next_passes.' },
      },
      required: ['objectId', 'aos'],
    },
  },
  {
    name: 'upcoming_launches',
    capability: 'observe',
    lookingUp: () => 'Looking up upcoming launches…',
    description: 'The next launches: vehicle, mission, pad, window opening time and status.',
    input_schema: {
      type: 'object',
      properties: { count: { type: 'integer', minimum: 1, maximum: 10 } },
    },
  },
  {
    name: 'space_weather',
    capability: 'observe',
    lookingUp: () => 'Reading space weather…',
    description:
      'Current solar flux F10.7, the geomagnetic index Kp and its level, and when they were updated.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'my_plans',
    capability: 'observe',
    lookingUp: () => 'Reading your observation plans…',
    description: "The person's own observation plans: name, objects, location and dates.",
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'my_recent_observations',
    capability: 'observe',
    lookingUp: () => 'Reading your observation log…',
    description:
      "The person's most recent logged observations with outcome, plus their success rate.",
    input_schema: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } },
    },
  },
  {
    name: 'element_set_history',
    capability: 'engineering',
    lookingUp: () => 'Reading the element-set history…',
    description:
      'Every stored element set of an object with its age, and the position residuals between successive sets (how far an older set has drifted from the newest).',
    input_schema: { type: 'object', properties: { objectId: object() }, required: ['objectId'] },
  },
  {
    name: 'decay_estimate',
    capability: 'engineering',
    lookingUp: () => 'Estimating orbital decay…',
    description:
      'Re-entry estimates for low-orbit objects (or one object): estimated re-entry date, the window around it, the inputs used (F10.7, Kp, perigee). These are rough estimates.',
    input_schema: {
      type: 'object',
      properties: { objectId: object('Optional: only this object.') },
    },
  },
  {
    name: 'analyse_vehicle',
    capability: 'engineering',
    lookingUp: () => 'Analysing the vehicle design…',
    description:
      "One of the person's saved vehicle designs: total velocity change, stages, thrust-to-weight, stability margin, the findings and the verdict per target orbit. Omit designId to list their designs.",
    input_schema: { type: 'object', properties: { designId: { type: 'string' } } },
  },
  {
    name: 'station_bookings',
    capability: 'engineering',
    lookingUp: () => 'Reading ground-station bookings…',
    description:
      'Ground stations with their bookings and conflicts. Omit stationId to list stations.',
    input_schema: { type: 'object', properties: { stationId: { type: 'string' } } },
  },
  {
    name: 'describe_dataset',
    capability: 'research',
    lookingUp: () => 'Reading the dataset…',
    description:
      'One frozen dataset in a research workspace the person can open: its columns, row count, checksum, provenance and at most 50 rows. Omit the ids to list workspaces, projects and datasets.',
    input_schema: {
      type: 'object',
      properties: {
        workspaceId: { type: 'string' },
        projectId: { type: 'string' },
        datasetId: { type: 'string' },
        rows: { type: 'integer', minimum: 0, maximum: 50 },
      },
    },
  },
  {
    name: 'draft_citation',
    capability: 'research',
    lookingUp: () => 'Drafting the citation…',
    description: 'The citation block of one dataset, naming every source and its retrieval date.',
    input_schema: {
      type: 'object',
      properties: {
        workspaceId: { type: 'string' },
        projectId: { type: 'string' },
        datasetId: { type: 'string' },
      },
      required: ['workspaceId', 'projectId', 'datasetId'],
    },
  },
  {
    name: 'propose_saved_query',
    capability: 'research',
    lookingUp: () => 'Preparing a query proposal…',
    description:
      'Check and return a catalog query for the person to review and save themselves in their workspace. It saves nothing. Filters: q, orbitClass, objectType, status, country, perigeeMaxKm, inclinationMin.',
    input_schema: {
      type: 'object',
      properties: {
        label: { type: 'string' },
        filters: { type: 'object' },
      },
      required: ['label', 'filters'],
    },
  },
  {
    name: 'data_source_health',
    capability: 'admin',
    lookingUp: () => 'Checking the data sources…',
    description:
      'Every data source with its health, last successful run, failure count and whether it is enabled.',
    input_schema: { type: 'object', properties: {} },
  },
];

export const TOOLS_BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));
