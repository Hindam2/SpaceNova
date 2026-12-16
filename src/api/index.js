/**
 * The single import point for every screen.
 *
 * Each module reads the bundled fixtures until VITE_API_<MODULE>=http is set in
 * .env. Then the functions in src/api/http/<module>.js take over: they call the
 * server and return the same { data, meta } envelope, so no screen changes. Such
 * a file may cover part of its module, and the fixtures keep the rest. Writing
 * the file and setting the variable is all it takes; nobody edits this one.
 *
 *   auth         ->  /api/auth/*, /api/me      (session cookies)
 *   catalog      ->  GET  /api/objects, /api/objects/:id, /api/objects/:id/element-sets
 *   tracking     ->  GET  /api/tracking/element-sets
 *   passes       ->  POST /api/passes/predict, GET /api/passes/:id, GET /api/plans/:id/windows
 *   launches     ->  GET  /api/launches
 *   events       ->  GET  /api/sky
 *   spaceWeather ->  GET  /api/space-weather
 *   locations    ->  CRUD /api/locations
 *   plans        ->  CRUD /api/plans
 *   observations ->  CRUD /api/observations
 *   engineering  ->  GET  /api/engineering/*, CRUD /api/stations, /api/vehicles
 *   workspaces   ->  CRUD /api/workspaces/*
 *   admin        ->  /api/admin/*
 *   assistant    ->  /api/assistant/*        (Server-Sent Events)
 */

import { admin as adminFixture } from './admin.js';
import { assistant as assistantFixture } from './assistant.js';
import { auth as authFixture } from './auth.js';
import { catalog as catalogFixture } from './catalog.js';
import { engineering as engineeringFixture } from './engineering.js';
import { events as eventsFixture } from './events.js';
import { launches as launchesFixture } from './launches.js';
import { passes as passesFixture } from './passes.js';
import { spaceWeather as spaceWeatherFixture } from './space-weather.js';
import { tracking as trackingFixture } from './tracking.js';
import {
  locations as locationsFixture,
  observations as observationsFixture,
  plans as plansFixture,
} from './user-data.js';
import { workspaces as workspacesFixture } from './workspaces.js';

/** The modules that call the server. Vite only replaces names written out in full, hence the list. */
export const live = {
  auth: import.meta.env.VITE_API_AUTH === 'http',
  admin: import.meta.env.VITE_API_ADMIN === 'http',
  'admin-data': import.meta.env.VITE_API_ADMIN_DATA === 'http',
  catalog: import.meta.env.VITE_API_CATALOG === 'http',
  tracking: import.meta.env.VITE_API_TRACKING === 'http',
  passes: import.meta.env.VITE_API_PASSES === 'http',
  launches: import.meta.env.VITE_API_LAUNCHES === 'http',
  events: import.meta.env.VITE_API_EVENTS === 'http',
  'space-weather': import.meta.env.VITE_API_SPACE_WEATHER === 'http',
  locations: import.meta.env.VITE_API_LOCATIONS === 'http',
  plans: import.meta.env.VITE_API_PLANS === 'http',
  observations: import.meta.env.VITE_API_OBSERVATIONS === 'http',
  engineering: import.meta.env.VITE_API_ENGINEERING === 'http',
  'engineering-stations': import.meta.env.VITE_API_ENGINEERING_STATIONS === 'http',
  workspaces: import.meta.env.VITE_API_WORKSPACES === 'http',
  assistant: import.meta.env.VITE_API_ASSISTANT === 'http',
};

/**
 * Whether the buttons that sign in as a demonstration account are shown. With
 * real accounts they exist only while developing.
 */
export const demoSignIn = import.meta.env.DEV || !live.auth;

const twins = import.meta.glob('./http/*.js', { eager: true, import: 'default' });

/** The fixture module, with its http version laid over it when that is switched on. */
function pick(name, fixture) {
  if (!live[name]) return fixture;
  const twin = twins[`./http/${name}.js`];
  if (!twin)
    throw new Error(`.env switches "${name}" to http, but src/api/http/${name}.js does not exist.`);
  return { ...fixture, ...twin };
}

export const auth = pick('auth', authFixture);
// Two people own a part of admin and of engineering, so each part has its own switch.
export const admin = pick('admin-data', pick('admin', adminFixture));
export const catalog = pick('catalog', catalogFixture);
export const tracking = pick('tracking', trackingFixture);
export const passes = pick('passes', passesFixture);
export const launches = pick('launches', launchesFixture);
export const events = pick('events', eventsFixture);
export const spaceWeather = pick('space-weather', spaceWeatherFixture);
export const locations = pick('locations', locationsFixture);
export const plans = pick('plans', plansFixture);
export const observations = pick('observations', observationsFixture);
export const engineering = pick('engineering-stations', pick('engineering', engineeringFixture));
export const workspaces = pick('workspaces', workspacesFixture);
export const assistant = pick('assistant', assistantFixture);

export { DEMO_ACCOUNTS } from './auth.js';
export { ApiError, envelope, call } from './client.js';
