/**
 * Pass prediction, computed on the server. The cloud
 * forecast chart stays on events/sky (P2), so cloudForecast is not here.
 */

import { queryString, request } from './request.js';

export default {
  predict: (query) => request('POST', '/passes/predict', query),
  detail: ({ objectId, aos, locationId }) =>
    request('GET', `/passes/${encodeURIComponent(objectId)}${queryString({ aos, locationId })}`),
  successChance: ({ locationId, passes }) =>
    request('POST', '/ai/pass-success', { locationId, passes }),
};
