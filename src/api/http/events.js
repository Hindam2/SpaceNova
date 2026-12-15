/** The http version of src/api/events.js. Switch it on with VITE_API_EVENTS=http. */

import { queryString, request } from '../request.js';

export default {
  /** The server needs only the place, so the location's own record never leaves the browser. */
  async skyNow(location) {
    const { latitude: lat, longitude: lon, altitudeM: alt } = location;
    const { data, meta } = await request('GET', `/sky${queryString({ lat, lon, alt })}`);
    return { data: { ...data, location }, meta };
  },
};
