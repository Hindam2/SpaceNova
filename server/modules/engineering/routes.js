import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { answer } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { decayQuery } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

// Every path is written out, because all routers share /api (server/README.md).
router.get(
  '/engineering/diagnostics/:objectId',
  requireCapability('engineering'),
  answer((req) => service.diagnostics(req.params.objectId)),
);

router.get(
  '/engineering/decay',
  requireCapability('engineering'),
  validate(decayQuery, 'query'),
  answer((req) => service.decay(req.input)),
);
