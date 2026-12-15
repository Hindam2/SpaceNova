import { Router } from 'express';
import { answer } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { objectsQuery, suggestQuery, trackingQuery } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

router.get(
  '/objects',
  validate(objectsQuery, 'query'),
  answer((req) => service.listObjects(req.input)),
);
// Before /objects/:id, which would take these names for ids.
router.get(
  '/objects/suggest',
  validate(suggestQuery, 'query'),
  answer((req) => service.suggest(req.input)),
);
router.get(
  '/objects/facets',
  answer(() => service.facets()),
);
router.get(
  '/objects/:id',
  answer((req) => service.getObject(req.params.id)),
);
router.get(
  '/objects/:id/element-sets',
  answer((req) => service.elementSetHistory(req.params.id)),
);
router.get(
  '/tracking/element-sets',
  validate(trackingQuery, 'query'),
  answer((req) => service.trackingElementSets(req.input.objectIds)),
);
