import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { answer } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { catalogueQuery, objectPatch, sourcePatch } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

router.use('/admin/sources', requireCapability('admin'));
router.use('/admin/catalogue', requireCapability('admin'));

router.get(
  '/admin/sources',
  answer(() => service.dataSources()),
);

router.patch(
  '/admin/sources/:id',
  validate(sourcePatch),
  answer((req) => service.setEnabled(req.user.id, req.params.id, req.input)),
);

router.post(
  '/admin/sources/:id/run',
  answer((req) => service.runNow(req.user.id, req.params.id)),
);

router.post(
  '/admin/sources/:id/purge',
  answer((req) => service.purgeCache(req.user.id, req.params.id)),
);

router.get(
  '/admin/catalogue',
  validate(catalogueQuery, 'query'),
  answer((req) => service.catalogue(req.input)),
);

router.patch(
  '/admin/catalogue/:id',
  validate(objectPatch),
  answer((req) => service.updateObject(req.user.id, req.params.id, req.input)),
);
