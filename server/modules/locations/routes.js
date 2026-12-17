import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { answer } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { locationBody, locationPatch } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

// Every signed-in account keeps its own sites (SRS 5.5).
router.use('/locations', requireCapability('observe'));

router.get(
  '/locations',
  answer((req) => service.listLocations(req.user.id)),
);

router.post(
  '/locations',
  validate(locationBody),
  answer((req) => service.createLocation(req.user.id, req.input), { status: 201 }),
);

router.patch(
  '/locations/:id',
  validate(locationPatch),
  answer((req) => service.updateLocation(req.user.id, req.params.id, req.input)),
);

router.delete(
  '/locations/:id',
  answer((req) => service.removeLocation(req.user.id, req.params.id)),
);
