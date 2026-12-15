/** The http version of plans in src/api/user-data.js. Switch it on with VITE_API_PLANS=http. */

import { request } from '../request.js';

const path = (id) => `/plans/${encodeURIComponent(id)}`;

export default {
  list: () => request('GET', '/plans'),
  get: (id) => request('GET', path(id)),
  create: (payload) => request('POST', '/plans', payload),
  update: (id, patch) => request('PATCH', path(id), patch),
  remove: (id) => request('DELETE', path(id)),
};
