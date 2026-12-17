import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { answer } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { userPatch, usersQuery } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

router.get(
  '/admin/users',
  requireCapability('admin'),
  validate(usersQuery, 'query'),
  answer((req) => service.listUsers(req.input)),
);

router.patch(
  '/admin/users/:id',
  requireCapability('admin'),
  validate(userPatch),
  answer((req) => service.updateUser(req.user.id, req.params.id, req.input)),
);
