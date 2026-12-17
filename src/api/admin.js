/**
 * The http version of the accounts, settings and audit part of src/api/admin.js.
 * Switch it on with VITE_API_ADMIN=http. The data sources and the catalogue belong in admin-data.js.
 */

import { queryString, request } from '../request.js';

export default {
  users: (query = {}) => request('GET', `/admin/users${queryString(query)}`),
  updateUser: (userId, patch) => request('PATCH', `/admin/users/${userId}`, patch),
  settings: () => request('GET', '/admin/settings'),
  updateSettings: (patch) => request('PATCH', '/admin/settings', patch),
  auditLog: (query = {}) => request('GET', `/admin/audit${queryString(query)}`),
};
