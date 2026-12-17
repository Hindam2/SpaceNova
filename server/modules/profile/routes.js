import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { answer } from '../../lib/envelope.js';
import { authLimiter } from '../../lib/rate-limit.js';
import { validate } from '../../lib/validate.js';
import { clearSession } from '../auth/routes.js';
import { changePasswordBody, profileBody } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

// Both routes that check a password are limited like sign-in is.
router.patch(
  '/me',
  requireCapability('observe'),
  authLimiter,
  validate(profileBody),
  answer((req) => service.updateProfile(req.user.id, req.input)),
);

router.post(
  '/me/password',
  requireCapability('observe'),
  authLimiter,
  validate(changePasswordBody),
  answer((req) => service.changePassword(req.user.id, req.input, req.sessionId)),
);

router.delete(
  '/me',
  requireCapability('observe'),
  answer(async (req, res) => {
    const result = await service.deleteAccount(req.user);
    clearSession(res);
    return result;
  }),
);
