import { describe, expect, test } from 'vitest';
import { AuditEntry } from '../../lib/audit.js';
import { api, signIn } from '../../test/helpers.js';
import { User } from '../auth/schema.js';
import { promoteTeamAdmin } from './service.js';

const ADMIN = 'omar-farouk';
const list = (query = {}) => api.get('/api/admin/users').query(query).set('X-Dev-User', ADMIN);
const change = (id, body) =>
  api.patch(`/api/admin/users/${id}`).set('X-Dev-User', ADMIN).send(body);
const audited = (targetRef, detail) => AuditEntry.findOne({ actorId: ADMIN, targetRef, detail });
/** Mei Tanaka as an account made before sign-up stopped asking for a confirmation. */
const unconfirmMei = () =>
  User.updateOne({ _id: 'mei-tanaka' }, { status: 'unverified', emailVerified: false });

describe('GET /api/admin/users', () => {
  test('is for an Admin only', async () => {
    await api.get('/api/admin/users').expect(401);
    await api.get('/api/admin/users').set('X-Dev-User', 'layla-haddad').expect(403);
  });

  test('pages and sorts the accounts, and never sends a password hash', async () => {
    const { body } = await list({ page: 2, pageSize: 10, sort: 'email' }).expect(200);
    expect(body.data).toMatchObject({ page: 2, pages: 3, total: 25, from: 11, to: 20 });
    const emails = body.data.rows.map(({ email }) => email);
    expect(emails).toEqual([...emails].sort());
    expect(body.data.rows[0]).toMatchObject({
      status: expect.any(String),
      lastSeenAt: expect.any(String),
    });
    expect(JSON.stringify(body)).not.toContain('passwordHash');
  });

  test('searches the name, address and institution, and filters by role and status', async () => {
    const ids = async (query) => (await list(query).expect(200)).body.data.rows.map(({ id }) => id);
    await unconfirmMei();
    expect(await ids({ q: 'LAYLA' })).toEqual(['layla-haddad']);
    expect(await ids({ role: 'admin' })).toEqual(['admin', 'elena-vasquez', 'omar-farouk']);
    expect(await ids({ status: ['suspended', 'unverified'] })).toEqual([
      'ingrid-moen',
      'mei-tanaka',
    ]);
    expect(await ids({ role: 'user', status: 'unverified' })).toEqual(['mei-tanaka']);
    // Characters with a meaning in a search pattern are only text.
    expect(await ids({ q: '.*' })).toEqual([]);
    expect(await ids({ q: '(' })).toEqual([]);
  });

  test('refuses an unknown sort field', async () => {
    await list({ sort: 'passwordHash' }).expect(422);
    await list({ q: { $ne: '' } }).expect(400);
  });
});

describe('PATCH /api/admin/users/:id', () => {
  test('changes a role, which counts from the next request, and writes it to the audit log', async () => {
    const cookies = await signIn('clara.wolff@example.org');
    await api.get('/api/admin/users').set('Cookie', cookies).expect(403);
    const { body } = await change('clara-wolff', { role: 'admin' }).expect(200);
    expect(body.data).toMatchObject({ role: 'admin', roleLabel: 'Administrator' });
    await api.get('/api/admin/users').set('Cookie', cookies).expect(200);

    const entry = await audited('clara-wolff', 'Role changed from researcher to admin.');
    expect(entry.action).toBe('user.role');
  });

  test('suspends an account, ends its sessions at once, and reinstates it', async () => {
    const email = 'yusuf.demir@example.org';
    const cookies = await signIn(email);
    await change('yusuf-demir', { status: 'suspended' }).expect(200);
    await api.patch('/api/me').set('Cookie', cookies).send({ name: 'Still here' }).expect(401);
    await api.post('/api/auth/refresh').set('Cookie', cookies).expect(401);

    await change('yusuf-demir', { status: 'active' }).expect(200);
    await api.post('/api/auth/refresh').set('Cookie', cookies).expect(401);
    await signIn(email);
    expect((await audited('yusuf-demir', 'Status changed from active to suspended.')).action).toBe(
      'user.suspend',
    );
    expect((await audited('yusuf-demir', 'Status changed from suspended to active.')).action).toBe(
      'user.reinstate',
    );
  });

  test('does not confirm an address by reinstating the account', async () => {
    await unconfirmMei();
    await change('mei-tanaka', { status: 'suspended' }).expect(200);
    const { body } = await change('mei-tanaka', { status: 'active' }).expect(200);
    expect(body.data).toMatchObject({ status: 'unverified', emailVerified: false });
  });

  test('writes nothing to the log when nothing changes', async () => {
    const before = await AuditEntry.countDocuments();
    await change('pavel-novak', { role: 'engineer', status: 'active' }).expect(200);
    expect(await AuditEntry.countDocuments()).toBe(before);
  });

  test('refuses the own account, an unknown one, and other values', async () => {
    expect((await change(ADMIN, { role: 'user' }).expect(409)).body.error.code).toBe('own_account');
    await change('nobody', { role: 'user' }).expect(404);
    await change('pavel-novak', { role: 'owner' }).expect(422);
    await change('pavel-novak', { status: 'unverified' }).expect(422);
    await change('pavel-novak', { email: 'other@example.org' }).expect(400);
    expect(await User.findById('pavel-novak')).toMatchObject({
      role: 'engineer',
      status: 'active',
    });
  });
});

describe('promoteTeamAdmin', () => {
  const role = async () => (await User.findById('admin')).role;

  test('makes the existing team account an Admin once, with an audit entry', async () => {
    await User.updateOne({ _id: 'admin' }, { role: 'user', createdAt: new Date('2026-12-18') });
    await promoteTeamAdmin();
    await promoteTeamAdmin();
    expect(await role()).toBe('admin');
    expect(await AuditEntry.countDocuments({ targetRef: 'admin', action: 'user.role' })).toBe(1);
  });

  test('leaves an account made later with the same address alone', async () => {
    await User.updateOne({ _id: 'admin' }, { role: 'user', createdAt: new Date('2026-12-19') });
    await promoteTeamAdmin();
    expect(await role()).toBe('user');
  });
});
