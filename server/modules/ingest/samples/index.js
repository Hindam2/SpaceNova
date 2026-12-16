import { readFileSync } from 'node:fs';
import { parseJson } from '../validation.js';

/** The recorded file that answers a request. */
function fileFor(url) {
  const { hostname, pathname, searchParams } = new URL(url);
  if (hostname === 'celestrak.org') return `celestrak/${searchParams.get('GROUP')}.tle`;
  if (hostname.endsWith('thespacedevs.com'))
    return `launch-library/${pathname.split('/').at(-2)}.json`;
  if (hostname === 'services.swpc.noaa.gov') return `noaa-swpc/${pathname.split('/').at(-1)}`;
  if (hostname === 'api.nasa.gov') return 'nasa-donki/cme.json';
  if (hostname === 'api.open-meteo.com') return 'open-meteo/forecast.json';
  if (hostname === 'www.space-track.org') return 'space-track/gp.json';
  throw new Error(`No recorded sample answers ${url}.`);
}

/** A fetch() that answers from the files in this folder, for code that calls the providers itself. */
export function sampleFetch() {
  return async (url) => new Response(readFileSync(new URL(fileFor(url), import.meta.url)));
}

/**
 * A get() for the adapters that answers from the files in this folder and never from the network.
 * `edit` changes a file's text before it is answered: { 'celestrak/stations.tle': (text) => ... }.
 */
export function sampleGet(edit = {}) {
  return async (url, { as = 'json' } = {}) => {
    // Space-Track's login and logout answer with a cookie and no data.
    if (new URL(url).pathname.startsWith('/ajaxauth/')) {
      return as === 'session' ? { text: '', cookie: 'chocolatechip=sample' } : '';
    }
    const file = fileFor(url);
    const text = readFileSync(new URL(file, import.meta.url), 'utf8');
    const answer = edit[file] ? edit[file](text) : text;
    return as === 'text' ? answer : parseJson(answer);
  };
}
