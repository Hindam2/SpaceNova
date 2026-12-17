import { Router } from 'express';
import { answer } from '../../lib/envelope.js';
import { ApiError } from '../../lib/errors.js';
import { authLimiter } from '../../lib/rate-limit.js';
import { validate } from '../../lib/validate.js';
import { emailBody, loginBody, registerBody, resetBody, tokenBody } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

// No expiry on the cookies: a session lasts as long as the browser session (SRS 4.1.7).
const COOKIE = { httpOnly: true, secure: true, sameSite: 'lax' };
const REFRESH_COOKIE = { ...COOKIE, path: '/api/auth' };

function setSession(res, { accessToken, refreshToken }) {
  res.cookie('sn_access', accessToken, COOKIE);
  if (refreshToken) res.cookie('sn_refresh', refreshToken, REFRESH_COOKIE);
}

/** Drop both session cookies. The profile module uses it when an account is deleted. */
export function clearSession(res) {
  res.clearCookie('sn_access', COOKIE);
  res.clearCookie('sn_refresh', REFRESH_COOKIE);
}

/** The refresh cookie as text. cookie-parser turns a value that starts with "j:" into an object. */
const refreshCookie = (req) => String(req.cookies.sn_refresh ?? '');

const sessionEnded = () =>
  new ApiError('Your session has ended. Sign in again.', { status: 401, code: 'unauthenticated' });

router.post(
  '/auth/register',
  authLimiter,
  validate(registerBody),
  answer((req) => service.register(req.input), { status: 201 }),
);

router.post(
  '/auth/verify-email',
  authLimiter,
  validate(tokenBody),
  answer((req) => service.verifyEmail(req.input.token)),
);

router.post(
  '/auth/resend-verification',
  authLimiter,
  validate(emailBody),
  answer((req) => service.resendVerification(req.input.email)),
);

router.post(
  '/auth/forgot-password',
  authLimiter,
  validate(emailBody),
  answer((req) => service.requestPasswordReset(req.input.email)),
);

router.post(
  '/auth/reset-password',
  authLimiter,
  validate(resetBody),
  answer((req) => service.resetPassword(req.input)),
);

router.post(
  '/auth/login',
  authLimiter,
  validate(loginBody),
  answer(async (req, res) => {
    const result = await service.login(req.input, req.get('User-Agent'));
    setSession(res, result.session);
    return result;
  }),
);

router.post(
  '/auth/refresh',
  authLimiter,
  answer(async (req, res) => {
    const result = await service.refresh(refreshCookie(req));
    if (!result) {
      clearSession(res);
      throw sessionEnded();
    }
    setSession(res, result.session);
    return result;
  }),
);

router.post(
  '/auth/logout',
  answer(async (req, res) => {
    const result = await service.logout(refreshCookie(req));
    clearSession(res);
    return result;
  }),
);

/** Who is signed in, or null for a guest. */
router.get(
  '/auth/me',
  answer((req) => {
    if (!req.user && refreshCookie(req)) {
      // The access token is gone but the session may not be: a 401 makes the client refresh and ask again.
      throw new ApiError('Sign in to continue.', { status: 401, code: 'unauthenticated' });
    }
    return service.currentUser(req.user?.id);
  }),
);
