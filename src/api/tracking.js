/**
 * Live tracking. The server sends element sets; the browser computes the positions from them
 * (src/hooks/useTracking.js), so the tracker never polls the server at frame rate.
 */

import { envelope } from './client.js';
import { queryString, request } from './request.js';

/** The objects the tracker shows until the person picks their own: bright, low and recognisable. */
const DEFAULT_SELECTION = [
  '25544-iss-zarya',
  '48274-css-tianhe',
  '25994-terra',
  '27424-aqua',
  '28376-aura',
  '49260-landsat-9',
  '39084-landsat-8',
  '40697-sentinel-2a',
];

export default {
  defaultSelection: async () => envelope(DEFAULT_SELECTION, { source: 'spacenova' }),
  elementSets: (objectIds = []) =>
    request('GET', `/tracking/element-sets${queryString({ objectIds })}`),
};
