/** The signed-in person's observer locations. */

import { request } from './request.js';

const path = (id) => `/locations/${encodeURIComponent(id)}`;

export default {
  list: () => request('GET', '/locations'),
  // Like the fixture, a new site starts in the browser's time zone.
  create: (payload) =>
    request('POST', '/locations', {
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...payload,
    }),
  update: (id, patch) => request('PATCH', path(id), patch),
  remove: (id) => request('DELETE', path(id)),
};
