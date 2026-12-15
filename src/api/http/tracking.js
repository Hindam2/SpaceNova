/**
 * The http version of the element-set part of src/api/tracking.js. Switch it on with
 * VITE_API_TRACKING=http. The default selection keeps the fixture's hand-picked ids, which the
 * server's catalog has too, and the saved locations belong to the locations module.
 */

import { queryString, request } from '../request.js';

export default {
  elementSets: (objectIds = []) =>
    request('GET', `/tracking/element-sets${queryString({ objectIds })}`),
};
