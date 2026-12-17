import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { answer } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { bookingBody, stationBody, stationPatch } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

// One register for every Engineer: any of them books, cancels and configures; owners delete.
router.use(['/stations', '/bookings'], requireCapability('engineering'));

router.get(
  '/stations',
  answer(() => service.listStations()),
);

router.post(
  '/stations',
  validate(stationBody),
  answer((req) => service.createStation(req.user, req.input), { status: 201 }),
);

router.get(
  '/stations/:stationId',
  answer((req) => service.getStation(req.params.stationId)),
);

router.patch(
  '/stations/:stationId',
  validate(stationPatch),
  answer((req) => service.updateStation(req.params.stationId, req.input)),
);

router.delete(
  '/stations/:stationId',
  answer((req) => service.removeStation(req.user.id, req.params.stationId)),
);

router.post(
  '/stations/:stationId/bookings',
  validate(bookingBody),
  answer((req) => service.book(req.user, req.params.stationId, req.input), { status: 201 }),
);

router.delete(
  '/bookings/:bookingId',
  answer((req) => service.cancelBooking(req.params.bookingId)),
);
