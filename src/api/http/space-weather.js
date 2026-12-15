/** The http version of src/api/space-weather.js. Switch it on with VITE_API_SPACE_WEATHER=http. */

import { request } from '../request.js';

export default {
  summary: () => request('GET', '/space-weather'),
};
