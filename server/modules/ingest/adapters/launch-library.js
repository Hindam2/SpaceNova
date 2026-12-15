/** Launch Library 2: upcoming and recent launches. */

import Joi from 'joi';
import { slug } from '../../../../src/lib/random.js';
import { checkSchema } from '../validation.js';

const text = Joi.string().allow('', null);
const named = Joi.object({ name: Joi.string().required() });

const LAUNCH = Joi.object({
  id: Joi.string().guid().required(),
  name: Joi.string().required(),
  net: Joi.date().iso().required(),
  window_start: Joi.date().iso().allow(null),
  window_end: Joi.date().iso().allow(null),
  last_updated: Joi.date().iso().allow(null),
  probability: Joi.number().min(0).max(100).allow(null),
  webcast_live: Joi.boolean(),
  status: Joi.object({
    id: Joi.number().integer().required(),
    name: Joi.string().required(),
  }).required(),
  launch_service_provider: named.required(),
  rocket: Joi.object({
    configuration: Joi.object({ name: Joi.string().required(), full_name: text }).required(),
  }).required(),
  mission: Joi.object({
    name: text,
    type: text,
    description: text,
    orbit: Joi.object({ name: text, abbrev: text }).allow(null),
  }).allow(null),
  pad: Joi.object({
    name: Joi.string().required(),
    latitude: Joi.number().min(-90).max(90).allow(null),
    longitude: Joi.number().min(-180).max(180).allow(null),
    location: named.required(),
  }).required(),
});

const PAGE = Joi.object({ results: Joi.array().items(LAUNCH).required() }).required();
const SCHEMA = Joi.object({ upcoming: PAGE, previous: PAGE });

/** The provider's status ids, as the keys the screens know. Its own wording is kept as the label. */
const STATUS = {
  1: 'go',
  2: 'tbd',
  3: 'success',
  4: 'failure',
  5: 'hold',
  6: 'go', // in flight
  7: 'partial',
  8: 'tbd', // to be confirmed
  9: 'success', // payload deployed
};
const TONE = {
  go: 'good',
  tbd: 'warn',
  hold: 'warn',
  success: 'good',
  partial: 'warn',
  failure: 'bad',
};

function toLaunch(raw, sourceId) {
  const status = STATUS[raw.status.id] ?? 'tbd';
  const open = raw.window_start ?? raw.net;
  const close = raw.window_end;
  const orbit = raw.mission?.orbit?.abbrev;
  return {
    _id: raw.id,
    name: raw.name,
    payloadName: raw.mission?.name || raw.name.split(' | ').at(-1),
    payloadKind: raw.mission?.type ? slug(raw.mission.type) : null,
    description: raw.mission?.description || null,
    provider: raw.launch_service_provider.name,
    providerCountry: null, // not in the list view of the provider
    vehicle: raw.rocket.configuration.full_name || raw.rocket.configuration.name,
    padName: raw.pad.name,
    padLocation: raw.pad.location.name,
    padLatitude: raw.pad.latitude,
    padLongitude: raw.pad.longitude,
    net: raw.net,
    windowStart: open,
    windowClose: close,
    windowMinutes: close ? Math.round((close - open) / 60000) : null,
    destination: orbit && orbit !== 'N/A' ? orbit : null,
    status,
    statusLabel: raw.status.name,
    statusTone: TONE[status],
    probability: raw.probability ?? null,
    webcast: raw.webcast_live ?? false,
    // Only the detailed view of the provider has these, at a request per launch.
    payloadMassKg: null,
    orbitTargetKm: null,
    reused: null,
    updatedAt: raw.last_updated,
    sourceId,
  };
}

export default {
  async fetch(get, { source }) {
    return {
      upcoming: await get(`${source.endpoint}/launches/upcoming/?limit=50&mode=normal`),
      previous: await get(`${source.endpoint}/launches/previous/?limit=30&mode=normal`),
    };
  },

  validate: (raw) => checkSchema(SCHEMA, raw),

  normalise({ upcoming, previous }, { source }) {
    // A launch that has just flown can be in both lists.
    const launches = new Map(
      [...previous.results, ...upcoming.results].map((raw) => [raw.id, toLaunch(raw, source._id)]),
    );
    return { launches: [...launches.values()] };
  },
};
