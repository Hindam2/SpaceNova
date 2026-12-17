/** The launch schedule. */

import { queryString, request } from './request.js';

export default {
  list: (query = {}) => request('GET', `/launches${queryString(query)}`),
  next: (count = 4) => request('GET', `/launches/next${queryString({ count })}`),
  get: (launchId) => request('GET', `/launches/${encodeURIComponent(launchId)}`),
};
