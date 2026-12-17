/** Accounts, settings and the audit log (Administrator). Data sources and the catalogue are in admin-data.js. */

import { queryString, request } from './request.js';

export default {
  users: (query = {}) => request('GET', `/admin/users${queryString(query)}`),
  updateUser: (userId, patch) => request('PATCH', `/admin/users/${userId}`, patch),
  settings: () => request('GET', '/admin/settings'),
  updateSettings: (patch) => request('PATCH', '/admin/settings', patch),
  auditLog: (query = {}) => request('GET', `/admin/audit${queryString(query)}`),
};
