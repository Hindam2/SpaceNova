import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { answer } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { auditQuery } from './schema.js';
import { listAudit } from './service.js';

const router = Router();
export default router;

/** Read only: the log has no route that changes or removes an entry. */
router.get(
  '/admin/audit',
  requireCapability('admin'),
  validate(auditQuery, 'query'),
  answer((req) => listAudit(req.input)),
);
