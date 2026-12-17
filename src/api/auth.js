/** The http version of src/api/auth.js. Switch it on with VITE_API_AUTH=http. */

import { db } from '../../mock/db.js';
import { DEMO_ACCOUNTS } from '../auth.js';
import { ApiError } from '../client.js';
import { request } from '../request.js';

export default {
  current: () => request('GET', '/auth/me'),
  login: (credentials) => request('POST', '/auth/login', credentials),
  logout: () => request('POST', '/auth/logout'),

  /** A real sign-in with a seeded account. Only a development server knows the password (vite.config.js). */
  async loginAs(role) {
    if (!__SEED_PASSWORD__) {
      throw new ApiError('Set SEED_PASSWORD in .env, then restart npm run dev.');
    }
    const { email } = db().users.find(({ id }) => id === DEMO_ACCOUNTS[role]);
    return request('POST', '/auth/login', { email, password: __SEED_PASSWORD__ });
  },

  register: (form) =>
    request('POST', '/auth/register', {
      ...form,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  verifyEmail: (body) => request('POST', '/auth/verify-email', body),
  resendVerification: (body) => request('POST', '/auth/resend-verification', body),
  requestPasswordReset: (body) => request('POST', '/auth/forgot-password', body),
  resetPassword: (body) => request('POST', '/auth/reset-password', body),

  // The server takes the account from the session, so the userId the screens pass is not sent.
  updateProfile: ({ patch }) => request('PATCH', '/me', patch),
  changePassword: (body) => request('POST', '/me/password', body),
  deleteAccount: () => request('DELETE', '/me'),
};
