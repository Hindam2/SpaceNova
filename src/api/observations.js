/** The signed-in person's observation log. */

import { queryString, request } from './request.js';

export default {
  list: (query = {}) => request('GET', `/observations${queryString(query)}`),
  create: (payload) => request('POST', '/observations', payload),
  remove: (id) => request('DELETE', `/observations/${encodeURIComponent(id)}`),
};
