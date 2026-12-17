import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { answer } from '../../lib/envelope.js';
import { readSettings, updateSettings } from './service.js';

const router = Router();
export default router;

/** The thresholds in force. Everybody may read them, because every prediction names the ones it used. */
router.get('/settings', answer(readSettings));

router.get('/admin/settings', requireCapability('admin'), answer(readSettings));

router.patch(
  '/admin/settings',
  requireCapability('admin'),
  answer((req) => updateSettings(req.user.id, req.body ?? {})),
);
