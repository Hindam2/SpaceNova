import request from 'supertest';
import { beforeEach, expect, vi } from 'vitest';
import { createApp } from '../app.js';
import { sendMail } from '../lib/mail.js';

export const app = await createApp();

// Each test is its own visitor, so one test's sign-in attempts do not use up another's ten a minute.
app.set('trust proxy', 1);
let visitor = 0;
beforeEach(() => {
  visitor += 1;
});

const call = (method) => (path) =>
  request(app)[method](path).set('X-Forwarded-For', `203.0.113.${visitor}`);

/** api.get('/api/...').set('X-Dev-User', 'layla-haddad').expect(200) */
export const api = {
  get: call('get'),
  post: call('post'),
  patch: call('patch'),
  put: call('put'),
  delete: call('delete'),
};

/** The api as a seeded account, through the development header: as('layla-haddad'). as(null) is a guest. */
export function as(user) {
  const signed = (test) => (user ? test.set('X-Dev-User', user) : test);
  return {
    get: (path) => signed(api.get(path)),
    post: (path, body) => signed(api.post(path)).send(body),
    patch: (path, body) => signed(api.patch(path)).send(body),
    put: (path, body) => signed(api.put(path)).send(body),
    delete: (path) => signed(api.delete(path)),
  };
}

/** The cookies a response set, ready for .set('Cookie', ...). Supertest itself drops Secure cookies over http. */
export function cookiesOf(response) {
  return response
    .get('Set-Cookie')
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
}

/** Sign in and return the cookies. Every seeded account has the password in SEED_PASSWORD. */
export async function signIn(email, password = process.env.SEED_PASSWORD) {
  return cookiesOf(await api.post('/api/auth/login').send({ email, password }).expect(200));
}

/** The token in the newest link mailed to this address, once this many messages have arrived there. */
export async function mailedToken(to, messages = 1) {
  const received = () => sendMail.mock.calls.map(([mail]) => mail).filter((mail) => mail.to === to);
  await vi.waitFor(() => expect(received()).toHaveLength(messages));
  return received()
    .at(-1)
    .text.match(/token=(\S+)/)[1];
}
