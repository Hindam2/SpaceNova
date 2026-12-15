import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { answer } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { cloudQuery, skyQuery } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

router.get(
  '/sky',
  validate(skyQuery, 'query'),
  answer((req) => service.sky(req.input)),
);
// Signed in, because each new place makes the server ask the provider.
router.get(
  '/cloud-forecast',
  requireCapability('observe'),
  validate(cloudQuery, 'query'),
  answer((req) => service.cloudForecast(req.input)),
);
