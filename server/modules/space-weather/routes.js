import { Router } from 'express';
import { answer } from '../../lib/envelope.js';
import * as service from './service.js';

const router = Router();
export default router;

router.get(
  '/space-weather',
  answer(() => service.summary()),
);
