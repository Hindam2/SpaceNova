import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { send } from '../../lib/envelope.js';
import * as service from './service.js';

const router = Router();
export default router;

const META = { source: 'datasources', sourceLabel: 'Ingestion health' };

router.get('/admin/sources', requireCapability('admin'), async (req, res) => {
  send(res, await service.dataSources(), META);
});
