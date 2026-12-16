import { describe, expect, test } from 'vitest';
import { api } from '../../test/helpers.js';

/* Element-set diagnostics and decay estimates on the server (P5), against the seeded catalog. */

const ENGINEER = 'nadia-petrova';
const get = (path, user = ENGINEER) => api.get(path).set('X-Dev-User', user);

describe('GET /api/engineering/diagnostics/:objectId', () => {
  test('gives the element-set history with the residual of each older set', async () => {
    const { body } = await get('/api/engineering/diagnostics/25544-iss-zarya').expect(200);
    expect(body.meta).toMatchObject({ source: 'engine', kind: 'computed' });
    const { object, sets, residuals, referenceSetId } = body.data;
    expect(object).toMatchObject({ id: '25544-iss-zarya', name: 'ISS (ZARYA)' });
    expect(sets.length).toBeGreaterThan(1);
    expect(referenceSetId).toBe(sets[0].id);
    expect(residuals).toHaveLength(sets.length - 1);
    expect(residuals[0]).toMatchObject({ elementSetId: sets[1].id, freshness: expect.any(Object) });
    expect(new Date(sets[0].epoch) >= new Date(sets[1].epoch)).toBe(true);
  });

  test('404 for an object that is not in the catalogue', async () => {
    await get('/api/engineering/diagnostics/no-such-object').expect(404);
  });

  test('only an Engineer may read it', async () => {
    await api.get('/api/engineering/diagnostics/25544-iss-zarya').expect(401);
    await get('/api/engineering/diagnostics/25544-iss-zarya', 'layla-haddad').expect(403);
    await get('/api/engineering/diagnostics/25544-iss-zarya', 'omar-farouk').expect(403);
  });
});

describe('GET /api/engineering/decay', () => {
  test('lists the low-orbit objects with their windows and the activity used', async () => {
    const { body } = await get('/api/engineering/decay?pageSize=50').expect(200);
    expect(body.data.rows.length).toBeGreaterThan(0);
    expect(body.data.rows.every((row) => row.orbitClass === 'LEO')).toBe(true);
    expect(body.data.disclaimer).toMatch(/Not suitable for operational re-entry planning/);
    expect(body.data.activity).toMatchObject({ f107: expect.any(Number), kp: expect.any(Number) });
    const perigees = body.data.rows.map((row) => row.perigeeKm);
    expect(perigees).toEqual([...perigees].sort((a, b) => a - b));
  });

  test('filters by status and searches by name', async () => {
    const { body } = await get('/api/engineering/decay?status=stable').expect(200);
    expect(body.data.rows.every((row) => row.status === 'stable')).toBe(true);
    const { body: found } = await get('/api/engineering/decay?q=iss').expect(200);
    expect(found.data.rows.map((row) => row.name)).toContain('ISS (ZARYA)');
  });

  test('refuses an unknown status or sort', async () => {
    await get('/api/engineering/decay?status=falling').expect(422);
    await get('/api/engineering/decay?sort=colour').expect(422);
  });
});
