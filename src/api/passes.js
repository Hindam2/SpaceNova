/**
 * The http version of src/api/passes.js. Switch it on with VITE_API_PASSES=http. The cloud
 * forecast chart stays on events/sky (P2), so cloudForecast is not here.
 */

import { queryString, request } from '../request.js';

export default {
  predict: (query) => request('POST', '/passes/predict', query),
  detail: ({ objectId, aos, locationId }) =>
    request('GET', `/passes/${encodeURIComponent(objectId)}${queryString({ aos, locationId })}`),
  plan: (planId) => request('GET', `/plans/${encodeURIComponent(planId)}/windows`),
  successChance: ({ locationId, passes }) =>
    request('POST', '/ai/pass-success', { locationId, passes }),
};
