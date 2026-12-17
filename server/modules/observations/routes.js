import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { answer, download } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { entryBody, logQuery } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

router.use('/observations', requireCapability('observe'));

router.get(
  '/observations',
  validate(logQuery, 'query'),
  answer((req) => service.listLog(req.user.id, req.input)),
);

router.post(
  '/observations',
  validate(entryBody),
  answer((req) => service.createEntry(req.user.id, req.input), { status: 201 }),
);

router.delete(
  '/observations/:id',
  answer((req) => service.removeEntry(req.user.id, req.params.id)),
);

/** For the success model (P4). */
router.get(
  '/admin/observations/export',
  requireCapability('admin'),
  download((req) => service.anonymisedLog(req.user.id)),
);
