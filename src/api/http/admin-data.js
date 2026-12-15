/**
 * The http version of the data sources and catalogue part of src/api/admin.js.
 * Switch it on with VITE_API_ADMIN_DATA=http. Accounts, settings and the audit log are in admin.js.
 */

import { queryString, request } from '../request.js';

const source = (sourceId) => `/admin/sources/${encodeURIComponent(sourceId)}`;

export default {
  dataSources: () => request('GET', '/admin/sources'),
  toggleSource: (sourceId, enabled) => request('PATCH', source(sourceId), { enabled }),
  runIngest: (sourceId) => request('POST', `${source(sourceId)}/run`),
  purgeCache: (sourceId) => request('POST', `${source(sourceId)}/purge`),
  catalogue: (query = {}) => request('GET', `/admin/catalogue${queryString(query)}`),
  updateObject: (objectId, patch) =>
    request('PATCH', `/admin/catalogue/${encodeURIComponent(objectId)}`, patch),
};
