import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { send } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { locationBody, locationPatch } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

// Every signed-in account keeps its own sites (SRS 5.5).
router.use('/locations', requireCapability('observe'));

router.get('/locations', async (req, res) => {
  send(res, await service.listLocations(req.user.id), { sourceLabel: 'Saved observer locations' });
});

router.post('/locations', validate(locationBody), async (req, res) => {
  res.status(201);
  send(res, await service.createLocation(req.user.id, req.input));
});

router.patch('/locations/:id', validate(locationPatch), async (req, res) => {
  send(res, await service.updateLocation(req.user.id, req.params.id, req.input));
});

router.delete('/locations/:id', async (req, res) => {
  send(res, await service.removeLocation(req.user.id, req.params.id));
});
