/**
 * The single import point for every screen. Each module calls the SpaceNova server and returns
 * the { data, meta } envelope; the server URLs are in each file.
 */

import adminAccounts from './admin.js';
import adminData from './admin-data.js';
import assistantApi from './assistant.js';
import authApi from './auth.js';
import catalogApi from './catalog.js';
import engineeringApi from './engineering.js';
import eventsApi from './events.js';
import launchesApi from './launches.js';
import locationsApi from './locations.js';
import observationsApi from './observations.js';
import passesApi from './passes.js';
import spaceWeatherApi from './space-weather.js';
import trackingApi from './tracking.js';
import workspacesApi from './workspaces.js';

/** The demonstration sign-in buttons exist only while developing. */
export const demoSignIn = import.meta.env.DEV;

export const admin = { ...adminAccounts, ...adminData };
export const assistant = assistantApi;
export const auth = authApi;
export const catalog = catalogApi;
export const engineering = engineeringApi;
export const events = eventsApi;
export const launches = launchesApi;
export const locations = locationsApi;
export const observations = observationsApi;
export const passes = passesApi;
export const spaceWeather = spaceWeatherApi;
export const tracking = trackingApi;
export const workspaces = workspacesApi;

export { DEMO_ACCOUNTS } from './auth.js';
export { ApiError, envelope } from './client.js';
