/**
 * The providers, as data (SRS B.3 and 5.10). The seed stores these records and an Admin switches
 * each one on or off. `ttlMinutes` is the least time between two runs that the provider's terms
 * allow; Platform settings can only make it longer (see intervalMinutes).
 */
export const SOURCES = [
  {
    _id: 'celestrak-gp',
    name: 'Celestrak GP',
    kind: 'element-sets',
    endpoint: 'https://celestrak.org/NORAD/elements/gp.php',
    licence: 'Free to use with credit to CelesTrak. Ask no more often than the data changes.',
    ttlMinutes: 360,
    rateLimitPerHour: 100,
    enabled: true,
  },
  {
    _id: 'space-track',
    name: 'Space-Track',
    kind: 'element-sets',
    endpoint: 'https://www.space-track.org',
    licence: 'Account and user agreement required. Redistribution is restricted.',
    ttlMinutes: 720,
    rateLimitPerHour: 300,
    // Off until the team has an account and has checked what the user agreement lets us show.
    enabled: false,
  },
  {
    _id: 'launch-library',
    name: 'Launch Library 2',
    kind: 'launches',
    endpoint: 'https://ll.thespacedevs.com/2.3.0',
    licence: 'Free tier with credit to The Space Devs.',
    ttlMinutes: 60,
    rateLimitPerHour: 15,
    enabled: true,
  },
  {
    _id: 'noaa-swpc',
    name: 'NOAA SWPC',
    kind: 'space-weather',
    endpoint: 'https://services.swpc.noaa.gov',
    licence: 'United States public domain.',
    ttlMinutes: 15,
    rateLimitPerHour: 120,
    enabled: true,
  },
  {
    _id: 'nasa-donki',
    name: 'NASA DONKI',
    kind: 'space-weather',
    endpoint: 'https://api.nasa.gov/DONKI',
    licence: 'United States public domain. Needs an API key, or DEMO_KEY with low limits.',
    // DEMO_KEY allows 50 requests a day.
    ttlMinutes: 120,
    rateLimitPerHour: 30,
    enabled: true,
  },
  {
    _id: 'open-meteo',
    name: 'Open-Meteo',
    kind: 'weather',
    endpoint: 'https://api.open-meteo.com/v1/forecast',
    licence: 'CC BY 4.0. Free for non-commercial use.',
    ttlMinutes: 60,
    rateLimitPerHour: 400,
    enabled: true,
    onDemand: true,
  },
];

/** The Platform settings key of each kind of data whose time to live an Admin can change. */
const SETTING = {
  'element-sets': 'elementSets',
  launches: 'launches',
  'space-weather': 'spaceWeather',
};

/** How long a source's data stays fresh, and so how often it is asked: never more often than its terms allow. */
export function intervalMinutes(source, settings) {
  return Math.max(source.ttlMinutes, settings.cacheTtlMinutes[SETTING[source.kind]] ?? 0);
}
