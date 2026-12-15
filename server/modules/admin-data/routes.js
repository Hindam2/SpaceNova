import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { answer, send } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { catalogueQuery, objectPatch, sourcePatch } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

const META = { source: 'datasources', sourceLabel: 'Ingestion health' };
const RECORD = { source: 'spaceobjects', sourceLabel: 'Catalogue administration' };

router.use('/admin/sources', requireCapability('admin'));
router.use('/admin/catalogue', requireCapability('admin'));

router.get('/admin/sources', async (req, res) => {
  send(res, await service.dataSources(), META);
});

router.patch('/admin/sources/:id', validate(sourcePatch), async (req, res) => {
  send(res, await service.setEnabled(req.user.id, req.params.id, req.input), META);
});

router.post('/admin/sources/:id/run', async (req, res) => {
  send(res, await service.runNow(req.user.id, req.params.id), META);
});

router.post('/admin/sources/:id/purge', async (req, res) => {
  send(res, await service.purgeCache(req.user.id, req.params.id), META);
});

router.get(
  '/admin/catalogue',
  validate(catalogueQuery, 'query'),
  answer((req) => service.catalogue(req.input)),
);

router.patch('/admin/catalogue/:id', validate(objectPatch), async (req, res) => {
  send(res, await service.updateObject(req.user.id, req.params.id, req.input), RECORD);
});
