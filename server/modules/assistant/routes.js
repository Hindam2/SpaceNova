import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireCapability } from '../../lib/auth-context.js';
import { answer } from '../../lib/envelope.js';
import { ApiError } from '../../lib/errors.js';
import { validate } from '../../lib/validate.js';
import { askBody } from './schema.js';
import * as service from './service.js';

const router = Router();

/** The provider was rate limited or overloaded (ai/assistant/model.js), Claude's SDK included. */
const isBusy = (error) =>
  error?.busy === true || [429, 500, 502, 503, 504, 529].includes(error?.status);
export default router;

/** Every signed-in role can ask; what each may look up is decided per tool. */
const signedIn = requireCapability('observe');

/** A burst limit on top of the daily one: at most 10 questions a minute for each person. */
const perUser = rateLimit({
  windowMs: 60_000,
  limit: 10,
  keyGenerator: (req) => req.user.id,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res, next) =>
    next(
      new ApiError('Too many questions at once. Wait a minute.', {
        status: 429,
        code: 'rate_limited',
      }),
    ),
});

// Every path is written out, because all routers share /api (server/README.md).
router.post(
  '/assistant/conversations',
  signedIn,
  answer((req) => service.create(req.user)),
);
router.get(
  '/assistant/conversations',
  signedIn,
  answer((req) => service.list(req.user)),
);
router.get(
  '/assistant/usage',
  signedIn,
  answer((req) => service.usageToday(req.user)),
);
router.get(
  '/assistant/conversations/:id',
  signedIn,
  answer((req) => service.get(req.user, req.params.id)),
);
router.delete(
  '/assistant/conversations/:id',
  signedIn,
  answer((req) => service.remove(req.user, req.params.id)),
);

/**
 * Ask a question. The answer streams back as Server-Sent Events:
 *   event: text    { text }              a piece of the answer
 *   event: tool    { name, label }       "Looking up ISS passes…"
 *   event: source  { name, source }      where a tool's figures came from and their age
 *   event: reset   {}                    discard the text so far (the model declined)
 *   event: done    { turn }              the stored turn, with its sources
 *   event: error   { message }
 * If the connection drops, the answer still finishes and is stored; the drawer reads
 * GET /assistant/conversations/:id until its status is idle.
 */
router.post(
  '/assistant/conversations/:id/messages',
  signedIn,
  perUser,
  validate(askBody, 'body'),
  async (req, res) => {
    const started = await service.startAnswer(req.user, req.params.id);

    res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();

    let open = true;
    req.on('close', () => {
      open = false;
    });
    const send = (type, data) => {
      if (open && !res.writableEnded)
        res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const heartbeat = setInterval(() => open && res.write(': still here\n\n'), 15_000);

    try {
      const turn = await service.answer(
        req.user,
        started,
        req.input.question,
        ({ type, ...data }) => send(type, data),
      );
      send('done', { turn });
    } catch (error) {
      console.error('[assistant] answer failed', error);
      send('error', {
        message:
          error instanceof ApiError
            ? error.message
            : isBusy(error)
              ? 'The AI model is busy right now. Wait a minute and ask again.'
              : 'The assistant could not answer. Try again.',
      });
    } finally {
      clearInterval(heartbeat);
      res.end();
    }
  },
);
