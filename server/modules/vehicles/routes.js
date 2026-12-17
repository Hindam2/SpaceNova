import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { answer } from '../../lib/envelope.js';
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

router.get('/vehicles/components', answer(service.componentLibrary));

router.get(
  '/vehicles',
  answer((req) => service.listDesigns(req.user.id)),
);

router.post(
  '/vehicles',
  designInput,
  answer((req) => service.createDesign(req.user.id, req.input), { status: 201 }),
);

router.get(
  '/vehicles/:designId',
  answer((req) => service.getDesign(req.user.id, req.params.designId)),
);

router.put(
  '/vehicles/:designId',
  designInput,
  answer((req) => service.updateDesign(req.user.id, req.params.designId, req.input)),
);

router.delete(
  '/vehicles/:designId',
  answer((req) => service.removeDesign(req.user.id, req.params.designId)),
);
