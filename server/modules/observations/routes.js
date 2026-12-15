import { Router } from 'express';
import { writeAudit } from '../../lib/audit.js';
import { requireCapability } from '../../lib/auth-context.js';
import { send } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { entryBody, logQuery } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

router.use('/observations', requireCapability('observe'));

router.get('/observations', validate(logQuery, 'query'), async (req, res) => {
  send(res, await service.listLog(req.user.id, req.input), { sourceLabel: 'Observation log' });
});

router.post('/observations', validate(entryBody), async (req, res) => {
  res.status(201);
  send(res, await service.createEntry(req.user.id, req.input));
});

router.delete('/observations/:id', async (req, res) => {
  send(res, await service.removeEntry(req.user.id, req.params.id));
});

/** For the success model (P4). An administrative action, so it is in the audit log (SRS 4.12.5). */
router.get('/admin/observations/export', requireCapability('admin'), async (req, res) => {
  const { count, text } = await service.anonymisedLog();
  await writeAudit({
    actorId: req.user.id,
    action: 'observations.export',
    targetRef: 'observations',
    detail: `Exported ${count} log entries for the success model, without ids or names, sites to whole degrees.`,
  });
  res.attachment('observations-anonymised.csv').send(text);
});
