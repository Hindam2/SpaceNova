import jwt from 'jsonwebtoken';
import { beforeEach, describe, expect, test } from 'vitest';
import { sendMail } from '../../lib/mail.js';
import { api, cookiesOf, mailedToken, signIn } from '../../test/helpers.js';
import { EmailToken, Session, User } from './schema.js';

const LAYLA = 'layla.haddad@example.org';
const UNVERIFIED = 'mei.tanaka@example.org';
const SUSPENDED = 'ingrid.moen@example.org';
const password = process.env.SEED_PASSWORD;

const newAccount = (email) => ({
  name: 'New Person',
  email,
  password: 'first-password-1',
  confirmPassword: 'first-password-1',
  timezone: 'Africa/Cairo',
  acceptedTerms: true,
});
const register = (body) => api.post('/api/auth/register').send(body);
const login = (email, secret = password) =>
  api.post('/api/auth/login').send({ email, password: secret });
const verify = (token) => api.post('/api/auth/verify-email').send({ token });
const me = (cookies) => api.get('/api/auth/me').set('Cookie', cookies);
const refresh = (cookies) => api.post('/api/auth/refresh').set('Cookie', cookies);
/** An account as sign-up used to leave it, waiting for its address to be confirmed. */
const unconfirm = (email) =>
  User.updateOne({ email }, { status: 'unverified', emailVerified: false });

/** One cookie out of the text cookiesOf returns. */
const only = (cookies, name) => cookies.split('; ').find((cookie) => cookie.startsWith(`${name}=`));
const sessionIdOf = (cookies) =>
  only(cookies, 'sn_refresh').slice('sn_refresh='.length).split('.')[0];

beforeEach(() => sendMail.mockClear());

describe('registration', () => {
  test('creates an Observer who can sign in at once, with no code to confirm', async () => {
    const email = 'new.person@example.org';
    const { body } = await register(newAccount(email)).expect(201);
    expect(body.data.user).toMatchObject({
      email,
      role: 'user',
      timezone: 'Africa/Cairo',
      emailVerified: true,
    });
    expect(JSON.stringify(body)).not.toMatch(/hash/i);

    await login(email, 'first-password-1').expect(200);
    expect(sendMail).not.toHaveBeenCalled();
  });

  test('falls back to UTC when the browser reports a timezone nobody knows', async () => {
    const body = { ...newAccount('etc@example.org'), timezone: 'Etc/Unknown' };
    expect((await register(body).expect(201)).body.data.user.timezone).toBe('UTC');
  });

  test('stores the password as a bcrypt hash with cost 12', async () => {
    await register(newAccount('hashed@example.org')).expect(201);
    const { passwordHash } = await User.findOne({ email: 'hashed@example.org' });
    expect(passwordHash).toMatch(/^\$2b\$12\$/);
  });

  test.each(['researcher', 'engineer'])('lets a new account choose the %s role', async (role) => {
    const email = `${role}@example.org`;
    const { body } = await register({ ...newAccount(email), role }).expect(201);
    expect(body.data.user.role).toBe(role);
    expect((await User.findOne({ email })).role).toBe(role);
  });

  test('never makes an Administrator', async () => {
    const { body } = await register({ ...newAccount('boss@example.org'), role: 'admin' }).expect(
      422,
    );
    expect(body.error.fields.role).toBe('Choose Observer, Researcher or Engineer.');
    expect(await User.exists({ email: 'boss@example.org' })).toBeNull();
  });

  test('refuses an address that already has an account, whatever its capitals', async () => {
    const { body } = await register(newAccount('Layla.Haddad@Example.org')).expect(422);
    expect(body.error.fields).toEqual({ email: 'An account already exists for this address.' });
  });

  test('creates one account when the form is sent twice at the same moment', async () => {
    const body = newAccount('double.click@example.org');
    const answers = await Promise.all([register(body), register(body)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 422]);
  });

  test('answers with one message for each field that breaks a rule', async () => {
    const { body } = await register({
      name: ' ',
      email: 'not an address',
      password: 'onlyletters',
      confirmPassword: 'different',
      acceptedTerms: false,
    }).expect(422);
    expect(body.error).toEqual({
      status: 422,
      code: 'validation',
      message: 'Check the details below.',
      fields: {
        name: 'Enter your full name.',
        email: 'Enter a valid email address.',
        password: 'Mix letters and numbers.',
        confirmPassword: 'The two passwords do not match.',
        acceptedTerms: 'Accept the terms to continue.',
      },
    });
  });
});

describe('the confirmation link of an account made before sign-up stopped asking for one', () => {
  const resend = (email) => api.post('/api/auth/resend-verification').send({ email }).expect(200);
  const unconfirmed = async (email) => {
    await register(newAccount(email)).expect(201);
    await unconfirm(email);
    await resend(email);
    return mailedToken(email);
  };

  test('works once', async () => {
    const token = await unconfirmed('once@example.org');
    await verify(token).expect(200);
    const { body } = await verify(token).expect(400);
    expect(body.error.code).toBe('bad_token');
  });

  test('stops working after a day', async () => {
    const email = 'late@example.org';
    const token = await unconfirmed(email);
    const { _id: userId } = await User.findOne({ email });
    const { expiresAt } = await EmailToken.findOne({ userId });
    expect((expiresAt - Date.now()) / 3_600_000).toBeCloseTo(24, 1);

    await EmailToken.updateOne({ userId }, { expiresAt: new Date(Date.now() - 1000) });
    await verify(token).expect(400);
  });

  test('is sent again on request, and the answer does not show who has an account', async () => {
    await unconfirm(UNVERIFIED);
    const answers = [
      await resend(UNVERIFIED),
      await resend(LAYLA),
      await resend('nobody@example.org'),
    ];
    expect(answers.map(({ body }) => body.data)).toEqual(Array(3).fill({ sent: true }));

    await mailedToken(UNVERIFIED);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });
});

describe('sign-in', () => {
  test('sets httpOnly, Secure, SameSite=Lax cookies that end with the browser session', async () => {
    const response = await login(LAYLA).expect(200);
    expect(response.body.data).toMatchObject({ id: 'layla-haddad', roleLabel: 'Observer' });
    const cookies = response.get('Set-Cookie');
    expect(cookies).toHaveLength(2);
    for (const cookie of cookies) {
      expect(cookie).toMatch(/HttpOnly; Secure; SameSite=Lax$/);
      expect(cookie).not.toMatch(/Expires|Max-Age/);
    }
  });

  test('answers an unknown address and a wrong password in the same way', async () => {
    const unknown = await login('nobody@example.org').expect(401);
    const wrong = await login(LAYLA, 'wrong-password-1').expect(401);
    expect(unknown.body.error.code).toBe('invalid_credentials');
    expect(wrong.body).toEqual(unknown.body);
  });

  test('refuses a suspended and an unverified account, each with its own code', async () => {
    await unconfirm(UNVERIFIED);
    expect((await login(SUSPENDED).expect(403)).body.error.code).toBe('suspended');
    expect((await login(UNVERIFIED).expect(403)).body.error.code).toBe('unverified');
    // The state of an account is only told to somebody who knows its password.
    expect((await login(SUSPENDED, 'wrong-password-1').expect(401)).body.error.code).toBe(
      'invalid_credentials',
    );
  });

  // Eleven password checks at bcrypt cost 12 take about six seconds on a slow machine.
  test('allows ten attempts a minute from one address', { timeout: 15_000 }, async () => {
    const attempt = () => login('nobody@example.org', 'x');
    for (let i = 0; i < 10; i += 1) await attempt().expect(401);
    const { body } = await attempt().expect(429);
    expect(body.error.code).toBe('rate_limited');
  });
});

describe('the session', () => {
  test('is answered by /auth/me, with null for a guest', async () => {
    expect((await api.get('/api/auth/me').expect(200)).body.data).toBeNull();
    const cookies = await signIn(LAYLA);
    const { body } = await me(only(cookies, 'sn_access')).expect(200);
    expect(body.data).toMatchObject({ id: 'layla-haddad', email: LAYLA, role: 'user' });
  });

  test('asks the client to refresh when only the refresh cookie is left', async () => {
    const cookies = await signIn(LAYLA);
    const { body } = await me(only(cookies, 'sn_refresh')).expect(401);
    expect(body.error.code).toBe('unauthenticated');
  });

  test('does not accept an access token that is expired or signed by somebody else', async () => {
    const sid = sessionIdOf(await signIn(LAYLA));
    const expired = jwt.sign({ sid }, process.env.JWT_SECRET, { expiresIn: -1 });
    const forged = jwt.sign({ sid }, 'a-secret-the-server-does-not-have-at-all');
    for (const token of [expired, forged, 'nonsense']) {
      expect((await me(`sn_access=${token}`).expect(200)).body.data).toBeNull();
    }
  });

  test('gets new tokens with a refresh', async () => {
    const first = await signIn(LAYLA);
    const second = cookiesOf(await refresh(first).expect(200));
    expect(only(second, 'sn_refresh')).not.toBe(only(first, 'sn_refresh'));
    await me(second).expect(200);
    await refresh(second).expect(200);
  });

  test('lets a second tab use the replaced refresh token for a moment', async () => {
    const first = await signIn(LAYLA);
    const second = cookiesOf(await refresh(first).expect(200));
    const late = cookiesOf(await refresh(first).expect(200));
    expect(only(late, 'sn_refresh')).toBeUndefined();
    expect((await me(late).expect(200)).body.data.id).toBe('layla-haddad');
    await refresh(second).expect(200);
  });

  test('ends when an old refresh token comes back later', async () => {
    const first = await signIn(LAYLA);
    const second = cookiesOf(await refresh(first).expect(200));
    await Session.updateOne(
      { _id: sessionIdOf(first) },
      { rotatedAt: new Date(Date.now() - 31_000) },
    );

    const copied = await refresh(first).expect(401);
    expect(
      copied.get('Set-Cookie').every((cookie) => cookie.includes('Expires=Thu, 01 Jan 1970')),
    ).toBe(true);
    await refresh(second).expect(401);
    expect((await me(only(second, 'sn_access')).expect(200)).body.data).toBeNull();
  });

  test('ends after seven days without use', async () => {
    const cookies = await signIn(LAYLA);
    const session = await Session.findById(sessionIdOf(cookies));
    expect((session.expiresAt - Date.now()) / 86_400_000).toBeCloseTo(7, 1);
    await Session.updateOne({ _id: session.id }, { expiresAt: new Date(Date.now() - 1000) });
    await refresh(cookies).expect(401);
  });

  test('ends on the server at sign-out, not only in the browser', async () => {
    const cookies = await signIn(LAYLA);
    await api.post('/api/auth/logout').set('Cookie', cookies).expect(200);
    await refresh(cookies).expect(401);
    expect((await me(only(cookies, 'sn_access')).expect(200)).body.data).toBeNull();
  });

  test('is refused to a guest who sends no token or a broken one', async () => {
    await api.post('/api/auth/refresh').expect(401);
    await refresh('sn_refresh=j:{"a":1}').expect(401);
    await api.post('/api/auth/logout').expect(200);
  });
});

describe('password reset', () => {
  const forgot = (email) => api.post('/api/auth/forgot-password').send({ email });
  const reset = (token, secret = 'second-password-2') =>
    api.post('/api/auth/reset-password').send({ token, password: secret, confirmPassword: secret });

  test('sets a new password once, and signs every session out', async () => {
    const email = 'daniel.okafor@example.org';
    const cookies = await signIn(email);
    await forgot(email).expect(200);
    const token = await mailedToken(email);

    expect((await reset(token, 'short1').expect(422)).body.error.fields).toHaveProperty('password');
    await reset(token).expect(200);
    expect((await reset(token, 'third-password-3').expect(400)).body.error.code).toBe('bad_token');

    await login(email).expect(401);
    await login(email, 'second-password-2').expect(200);
    await refresh(cookies).expect(401);
  });

  test('cancels the other reset links when one is used', async () => {
    const email = 'marco.bellini@example.org';
    await forgot(email).expect(200);
    const first = await mailedToken(email);
    await forgot(email).expect(200);
    await reset(await mailedToken(email, 2)).expect(200);
    await reset(first).expect(400);
  });

  test('answers the same for any address, and mails only the owner of an account', async () => {
    const known = await forgot(LAYLA).expect(200);
    const unknown = await forgot('nobody@example.org').expect(200);
    expect(known.body.data).toEqual(unknown.body.data);
    await mailedToken(LAYLA);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  test('link lasts one hour and cannot confirm an address', async () => {
    const email = 'chen.wei@example.org';
    await forgot(email).expect(200);
    const token = await mailedToken(email);
    await verify(token).expect(400);

    const { expiresAt } = await EmailToken.findOne({ userId: 'chen-wei', purpose: 'reset' });
    expect((expiresAt - Date.now()) / 3_600_000).toBeCloseTo(1, 1);
    await EmailToken.updateOne({ userId: 'chen-wei' }, { expiresAt: new Date(Date.now() - 1000) });
    await reset(token).expect(400);
  });
});
