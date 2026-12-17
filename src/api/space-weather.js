/** Space weather: the K index and its forecast. */

import { request } from './request.js';

export default {
  summary: () => request('GET', '/space-weather'),
};
