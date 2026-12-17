/** Sign-in, registration and the signed-in person's own account. */

import { ApiError } from './client.js';
import { request } from './request.js';

/** The seeded account each demonstration sign-in button uses. */
export const DEMO_ACCOUNTS = {
  user: 'layla.haddad@example.org',
  researcher: 'mohammed.essam@example.org',
  engineer: 'nadia.petrova@example.org',
  admin: 'omar.farouk@example.org',
};

export default {
  current: () => request('GET', '/auth/me'),
  login: (credentials) => request('POST', '/auth/login', credentials),
  logout: () => request('POST', '/auth/logout'),

  /** A real sign-in with a seeded account. Only a development server knows the password (vite.config.js). */
  async loginAs(role) {
    if (!__SEED_PASSWORD__) {
      throw new ApiError('Set SEED_PASSWORD in .env, then restart npm run dev.');
    }
    return request('POST', '/auth/login', { email: DEMO_ACCOUNTS[role], password: __SEED_PASSWORD__ });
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
