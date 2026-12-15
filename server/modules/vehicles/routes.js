import { Router } from 'express';
import { DELTA_V_TARGETS } from '../../../src/engine/vehicle.js';
import { COMPONENT_KINDS, COMPONENTS } from '../../../src/mock/vehicles.js';
import { requireCapability } from '../../lib/auth-context.js';
import { send } from '../../lib/envelope.js';
import { check } from '../../lib/validate.js';
import { designBody } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

router.use('/vehicles', requireCapability('engineering'));

/** The builder shows only the message of an error, so the first rule broken is the message. */
function designInput(req, res, next) {
  try {
    req.input = check(designBody, req.body ?? {});
  } catch (error) {
    if (error.fields) error.message = Object.values(error.fields)[0];
    throw error;
  }
  next();
}

router.get('/vehicles/components', (req, res) => {
  send(
    res,
    { components: COMPONENTS, kinds: COMPONENT_KINDS, targets: DELTA_V_TARGETS },
    {
      source: 'fixture-vehicles',
      sourceLabel: 'Component library, published specifications',
      kind: 'fixture',
      note: 'Each component carries the document its figures come from.',
    },
  );
});

router.get('/vehicles', async (req, res) => {
  send(res, await service.listDesigns(req.user.id), { sourceLabel: 'Saved vehicle designs' });
});

router.post('/vehicles', designInput, async (req, res) => {
  res.status(201);
  send(res, await service.createDesign(req.user.id, req.input));
});

router.get('/vehicles/:designId', async (req, res) => {
  send(res, await service.getDesign(req.user.id, req.params.designId), {
    source: 'engine',
    sourceLabel: 'Computed by the staging analysis',
    kind: 'computed',
  });
});

router.put('/vehicles/:designId', designInput, async (req, res) => {
  send(res, await service.updateDesign(req.user.id, req.params.designId, req.input));
});

router.delete('/vehicles/:designId', async (req, res) => {
  send(res, await service.removeDesign(req.user.id, req.params.designId));
});
