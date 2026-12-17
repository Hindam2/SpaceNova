/**
 * Adapter: one adapter per provider, keyed by the id of its source record. Each has the same three steps:
 *   fetch(get, run)        asks the provider; `get` does the HTTP, so tests can answer from samples
 *   validate(raw)          returns the checked response, or throws InvalidResponse
 *   normalise(value, run)  turns it into records: objects, elementSets, launches, samples, cache
 * `run` holds the source record, retrievedAt and what the run is for (a place, a list of objects).
 */

import celestrak from './celestrak.js';
import launchLibrary from './launch-library.js';
import nasaDonki from './nasa-donki.js';
import noaaSwpc from './noaa-swpc.js';
import openMeteo from './open-meteo.js';
import spaceTrack from './space-track.js';

export const ADAPTERS = {
  'celestrak-gp': celestrak,
  'space-track': spaceTrack,
  'launch-library': launchLibrary,
  'noaa-swpc': noaaSwpc,
  'nasa-donki': nasaDonki,
  'open-meteo': openMeteo,
};
