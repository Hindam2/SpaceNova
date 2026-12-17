/** The http version of src/api/launches.js. Switch it on with VITE_API_LAUNCHES=http. */

import { queryString, request } from '../request.js';

export default {
  list: (query = {}) => request('GET', `/launches${queryString(query)}`),
  next: (count = 4) => request('GET', `/launches/next${queryString({ count })}`),
  get: (launchId) => request('GET', `/launches/${encodeURIComponent(launchId)}`),
};
