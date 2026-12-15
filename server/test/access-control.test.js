import { expect, test } from 'vitest';
import { CAPABILITIES } from '../../src/lib/capabilities.js';
import { as } from './helpers.js';

/*
 * Every P3 route answers each role as SRS 2.6 says (task 13): a guest is asked to sign in, a role
 * without the capability is refused, and a role with it gets past the door. Whose records a
 * person reaches beyond that door is tested in each module.
 */

const ACCOUNTS = {
  guest: null,
  user: 'chen-wei',
  researcher: 'tomas-lindqvist',
  engineer: 'pavel-novak',
  admin: 'elena-vasquez',
};

const PROJECT = '/api/workspaces/none/projects/none';
const ROUTES = [
  ['observe', 'get', '/api/locations'],
  ['observe', 'post', '/api/locations'],
  ['observe', 'patch', '/api/locations/none'],
  ['observe', 'delete', '/api/locations/none'],
  ['observe', 'get', '/api/plans'],
  ['observe', 'get', '/api/plans/none'],
  ['observe', 'post', '/api/plans'],
  ['observe', 'patch', '/api/plans/none'],
  ['observe', 'delete', '/api/plans/none'],
  ['observe', 'get', '/api/observations'],
  ['observe', 'post', '/api/observations'],
  ['observe', 'delete', '/api/observations/none'],
  ['admin', 'get', '/api/admin/observations/export'],
  ['research', 'get', '/api/workspaces'],
  ['research', 'post', '/api/workspaces'],
  ['research', 'get', '/api/workspaces/none'],
  ['research', 'delete', '/api/workspaces/none'],
  ['research', 'post', '/api/workspaces/none/projects'],
  ['research', 'get', PROJECT],
  ['research', 'post', `${PROJECT}/notes`],
  ['research', 'delete', `${PROJECT}/notes/none`],
  ['research', 'post', `${PROJECT}/datasets`],
  ['research', 'post', `${PROJECT}/datasets/upload`],
  ['research', 'get', `${PROJECT}/datasets/none`],
  ['research', 'get', `${PROJECT}/datasets/none/export`],
  ['research', 'post', '/api/workspaces/none/collaborators'],
  ['research', 'patch', '/api/workspaces/none/collaborators/none'],
  ['research', 'delete', '/api/workspaces/none/collaborators/none'],
  ['engineering', 'get', '/api/stations'],
  ['engineering', 'post', '/api/stations'],
  ['engineering', 'get', '/api/stations/none'],
  ['engineering', 'patch', '/api/stations/none'],
  ['engineering', 'delete', '/api/stations/none'],
  ['engineering', 'post', '/api/stations/none/bookings'],
  ['engineering', 'delete', '/api/bookings/none'],
  ['engineering', 'get', '/api/vehicles/components'],
  ['engineering', 'get', '/api/vehicles'],
  ['engineering', 'post', '/api/vehicles'],
  ['engineering', 'get', '/api/vehicles/none'],
  ['engineering', 'put', '/api/vehicles/none'],
  ['engineering', 'delete', '/api/vehicles/none'],
];

// An empty body and ids that do not exist, so a request that gets through changes nothing.
test.each(ROUTES)('%s: %s %s', async (capability, method, path) => {
  for (const [role, id] of Object.entries(ACCOUNTS)) {
    const { status } = await as(id)[method](path, {});
    if (!id) expect(status, role).toBe(401);
    else if (CAPABILITIES[role].includes(capability))
      expect([401, 403], role).not.toContain(status);
    else expect(status, role).toBe(403);
  }
});
