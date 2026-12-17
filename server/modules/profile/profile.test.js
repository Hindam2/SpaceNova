import mongoose from 'mongoose';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { onUserDeleted } from '../../lib/events.js';
import { sendMail } from '../../lib/mail.js';
import { api, mailedToken, signIn } from '../../test/helpers.js';
import { EmailToken, Session, User } from '../auth/schema.js';

const password = process.env.SEED_PASSWORD;
const as = (id) => ({
  patch: (body) => api.patch('/api/me').set('X-Dev-User', id).send(body),
  changePassword: (body) => api.post('/api/me/password').set('X-Dev-User', id).send(body),
  remove: () => api.delete('/api/me').set('X-Dev-User', id),
});
const login = (email, secret = password) =>
  api.post('/api/auth/login').send({ email, password: secret });

beforeEach(() => sendMail.mockClear());

describe('PATCH /api/me', () => {
  test('saves the details and answers with the account', async () => {
    const patch = { name: 'Layla H.', institution: '', timezone: 'Africa/Cairo' };
    const { body } = await as('layla-haddad').patch(patch).expect(200);
    expect(body.data).toMatchObject({ id: 'layla-haddad', ...patch });
    expect(await User.findById('layla-haddad')).toMatchObject(patch);
  });

  test('refuses a guest, a timezone that does not exist, and every other field', async () => {
    await api.patch('/api/me').send({ name: 'Nobody' }).expect(401);
    const { body } = await as('layla-haddad').patch({ timezone: 'Mars/Olympus' }).expect(422);
    expect(body.error.fields).toEqual({ timezone: 'Choose a timezone from the list.' });
    for (const field of ['role', 'status', 'emailVerified', 'passwordHash', 'id']) {
      await as('layla-haddad')
        .patch({ [field]: 'admin' })
        .expect(400);
    }
    expect((await User.findById('layla-haddad')).role).toBe('user');
  });
});

describe('a change of address', () => {
  test('needs the password, and takes effect when the link sent to the new address is opened', async () => {
    const before = 'rohan.mehta@example.org';
    const after = 'rohan@new.example.org';
    const rohan = as('rohan-mehta');
    const refused = await rohan
      .patch({ email: after, currentPassword: 'wrong-password-1' })
      .expect(422);
    expect(refused.body.error.fields).toHaveProperty('currentPassword');
    await rohan.patch({ email: after }).expect(422);

    const { body } = await rohan.patch({ email: after, currentPassword: password }).expect(200);
    expect(body.data.email).toBe(before);
    const token = await mailedToken(after);
    expect(sendMail).toHaveBeenCalledTimes(1);

    // A reset link that was already on its way to the old address stops working too.
    await api.post('/api/auth/forgot-password').send({ email: before }).expect(200);
    const oldLink = await mailedToken(before);
    await api.post('/api/auth/verify-email').send({ token }).expect(200);

    await login(before).expect(401);
    await login(after).expect(200);
    const reset = {
      token: oldLink,
      password: 'stolen-password-1',
      confirmPassword: 'stolen-password-1',
    };
    await api.post('/api/auth/reset-password').send(reset).expect(400);
  });

  test('refuses an address that has an account, also when somebody takes it before the link is opened', async () => {
    const zara = as('zara-iqbal');
    const taken = { email: 'layla.haddad@example.org', currentPassword: password };
    expect((await zara.patch(taken).expect(422)).body.error.fields).toHaveProperty('email');

    const email = 'wanted@example.org';
    await zara.patch({ email, currentPassword: password }).expect(200);
    const token = await mailedToken(email);
    await User.create({ email, name: 'Faster Person', passwordHash: 'x' });
    await api.post('/api/auth/verify-email').send({ token }).expect(422);
    expect((await User.findById('zara-iqbal')).email).toBe('zara.iqbal@example.org');
  });
});

describe('POST /api/me/password', () => {
  const change = (currentPassword) => ({
    currentPassword,
    password: 'second-password-2',
    confirmPassword: 'second-password-2',
  });

  test('needs the current password', async () => {
    const { body } = await as('layla-haddad')
      .changePassword(change('wrong-password-1'))
      .expect(422);
    expect(body.error.fields).toHaveProperty('currentPassword');
  });

  test('keeps this session and ends the others', async () => {
    const email = 'thabo.molefe@example.org';
    const here = await signIn(email);
    const elsewhere = await signIn(email);
    await api.post('/api/me/password').set('Cookie', here).send(change(password)).expect(200);

    await api.post('/api/auth/refresh').set('Cookie', elsewhere).expect(401);
    await api.post('/api/auth/refresh').set('Cookie', here).expect(200);
    await login(email).expect(401);
    await login(email, 'second-password-2').expect(200);
  });
});

describe('DELETE /api/me', () => {
  test('removes the account, calls every handler and logs the collections nobody cleaned', async () => {
    const email = 'layla.haddad@example.org';
    const cookies = await signIn(email);
    await api.post('/api/auth/forgot-password').send({ email }).expect(200);
    await mailedToken(email);
    // The assistant (P5) keeps conversations; its handler must remove them with the account.
    await mongoose.connection
      .collection('assistantconversations')
      .insertOne({ userId: 'layla-haddad' });
    const first = vi.fn();
    const second = vi.fn();
    onUserDeleted(first);
    onUserDeleted(second);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const response = await api.delete('/api/me').set('Cookie', cookies).expect(200);
    expect(
      response.get('Set-Cookie').every((cookie) => cookie.includes('Expires=Thu, 01 Jan 1970')),
    ).toBe(true);
    for (const handler of [first, second])
      expect(handler).toHaveBeenCalledExactlyOnceWith('layla-haddad');

    const userId = 'layla-haddad';
    expect(await User.findById(userId)).toBeNull();
    expect(await Session.countDocuments({ userId })).toBe(0);
    expect(await EmailToken.countDocuments({ userId })).toBe(0);
    expect(
      await mongoose.connection.collection('assistantconversations').countDocuments({ userId }),
    ).toBe(0);
    // Every track now has a handler, so no collection is left holding the person's records.
    const log = warn.mock.calls.flat().join('\n');
    for (const collection of ['assistantconversations', 'locations', 'plans', 'observations'])
      expect(log).not.toContain(collection);
    warn.mockRestore();
  });

  test('leaves the account when a handler fails, so the person can try again', async () => {
    onUserDeleted((id) => {
      if (id === 'amara-nwosu') throw new Error('the other module is down');
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { body } = await as('amara-nwosu').remove().expect(500);
    expect(body.error.message).toBe('Something went wrong on the server.');
    expect(await User.exists({ _id: 'amara-nwosu' })).not.toBeNull();
    log.mockRestore();
  });

  test('does not remove the last administrator', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await as('elena-vasquez').remove().expect(200);
    const { body } = await as('omar-farouk').remove().expect(409);
    expect(body.error.code).toBe('last_admin');
    vi.restoreAllMocks();
  });
});
