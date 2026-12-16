import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireCapability } from '../../lib/auth-context.js';
import { answer } from '../../lib/envelope.js';
import { ApiError } from '../../lib/errors.js';
import { validate } from '../../lib/validate.js';
import { detailQuery, predictBody, successBody } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

/** Predictions are heavy: at most 60 a minute for each person (SRS 6.2). */
const perUser = rateLimit({
  windowMs: 60_000,
  limit: 60,
  keyGenerator: (req) => req.user.id,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res, next) =>
    next(
      new ApiError('Too many predictions. Wait a minute and try again.', {
        status: 429,
        code: 'rate_limited',
      }),
    ),
});

// Every path is written out, because all routers share /api (server/README.md).
const observer = [requireCapability('observe'), perUser];

router.post(
  '/passes/predict',
  ...observer,
  validate(predictBody, 'body'),
  answer((req) => service.predict(req.user, req.input)),
);

router.get(
  '/passes/:objectId',
  ...observer,
  validate(detailQuery, 'query'),
  answer((req) => service.detail(req.user, req.params.objectId, req.input)),
);

router.get(
  '/plans/:id/windows',
  ...observer,
  answer((req) => service.windows(req.user, req.params.id)),
);

router.post(
  '/ai/pass-success',
  ...observer,
  validate(successBody, 'body'),
  answer((req) => service.successChance(req.user, req.input)),
);
