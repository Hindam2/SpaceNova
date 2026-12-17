/** Ground stations, bookings and vehicle designs (Engineer). */

import { request } from './request.js';

const station = (id) => `/stations/${encodeURIComponent(id)}`;
const design = (id) => `/vehicles/${encodeURIComponent(id)}`;

export default {
  stations: {
    list: () => request('GET', '/stations'),
    get: (id) => request('GET', station(id)),
    update: (id, patch) => request('PATCH', station(id), patch),
    // The server records who asked from the session.
    book: ({ stationId, requestedBy, ...booking }) =>
      request('POST', `${station(stationId)}/bookings`, booking),
    cancelBooking: (id) => request('DELETE', `/bookings/${encodeURIComponent(id)}`),
  },
  vehicles: {
    components: () => request('GET', '/vehicles/components'),
    list: () => request('GET', '/vehicles'),
    get: (id) => request('GET', design(id)),
    save: ({ id, ...body }) =>
      id ? request('PUT', design(id), body) : request('POST', '/vehicles', body),
    remove: (id) => request('DELETE', design(id)),
  },
};
