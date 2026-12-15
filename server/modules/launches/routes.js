import { Router } from 'express';
import { answer } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { launchesQuery, nextQuery } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

router.get(
  '/launches',
  validate(launchesQuery, 'query'),
  answer((req) => service.listLaunches(req.input)),
);
// Before /launches/:id, which would take "next" for an id.
router.get(
  '/launches/next',
  validate(nextQuery, 'query'),
  answer((req) => service.nextLaunches(req.input)),
);
router.get(
  '/launches/:id',
  answer((req) => service.getLaunch(req.params.id)),
);
