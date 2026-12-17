/**
 * The http version of the diagnostics and decay part of src/api/engineering.js (P5). Switch it on
 * with VITE_API_ENGINEERING=http. Stations, bookings and vehicle designs belong to P3 and have
 * their own switch (VITE_API_ENGINEERING_STATIONS).
 */

import { queryString, request } from '../request.js';

export default {
  diagnostics: (objectId) =>
    request('GET', `/engineering/diagnostics/${encodeURIComponent(objectId)}`),
  decay: (query = {}) => request('GET', `/engineering/decay${queryString(query)}`),
};
