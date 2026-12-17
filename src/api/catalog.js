/** The http version of src/api/catalog.js. Switch it on with VITE_API_CATALOG=http. */

import { envelope } from '../client.js';
import { queryString, request } from '../request.js';

const path = (objectId) => `/objects/${encodeURIComponent(objectId)}`;

export default {
  list: (query = {}) => request('GET', `/objects${queryString(query)}`),
  get: (objectId) => request('GET', path(objectId)),
  suggest: (q, limit = 12) => request('GET', `/objects/suggest${queryString({ q, limit })}`),
  facets: () => request('GET', '/objects/facets'),
  elementSets: (objectId) => request('GET', `${path(objectId)}/element-sets`),

  /** The short records of a selection, in its order. Ids the catalog no longer has are dropped. */
  async byIds(objectIds = []) {
    if (!objectIds.length) return envelope([], { source: 'spaceobjects' });
    const { data, meta } = await request(
      'GET',
      `/objects${queryString({ objectIds, pageSize: 100 })}`,
    );
    const found = new Map(data.rows.map((object) => [object.id, object]));
    const rows = objectIds
      .filter((id) => found.has(id))
      .map((id) => {
        const { name, noradId, categoryLabel, orbitClass } = found.get(id);
        return { id, name, noradId, categoryLabel, orbitClass };
      });
    return { data: rows, meta };
  },
};
