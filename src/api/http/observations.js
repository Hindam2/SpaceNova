/** The http version of observations in src/api/user-data.js. Switch it on with VITE_API_OBSERVATIONS=http. */

import { queryString, request } from '../request.js';

export default {
  list: (query = {}) => request('GET', `/observations${queryString(query)}`),
  create: (payload) => request('POST', '/observations', payload),
  remove: (id) => request('DELETE', `/observations/${encodeURIComponent(id)}`),
};
