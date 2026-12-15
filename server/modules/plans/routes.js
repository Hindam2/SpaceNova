import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { send } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { planBody, planPatch } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

router.use('/plans', requireCapability('observe'));

router.get('/plans', async (req, res) => {
  send(res, await service.listPlans(req.user.id), { sourceLabel: 'Saved observation plans' });
});

router.get('/plans/:id', async (req, res) => {
  send(res, await service.getPlan(req.user.id, req.params.id));
});

router.post('/plans', validate(planBody), async (req, res) => {
  res.status(201);
  send(res, await service.createPlan(req.user.id, req.input));
});

router.patch('/plans/:id', validate(planPatch), async (req, res) => {
  send(res, await service.updatePlan(req.user.id, req.params.id, req.input));
});

router.delete('/plans/:id', async (req, res) => {
  send(res, await service.removePlan(req.user.id, req.params.id));
});
