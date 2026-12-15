import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { send } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import { bookingBody, stationBody, stationPatch } from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

// One register for every Engineer: any of them books, cancels and configures; owners delete.
router.use(['/stations', '/bookings'], requireCapability('engineering'));

router.get('/stations', async (req, res) => {
  send(res, await service.listStations(), { sourceLabel: 'Ground station register' });
});

router.post('/stations', validate(stationBody), async (req, res) => {
  res.status(201);
  send(res, await service.createStation(req.user, req.input));
});

router.get('/stations/:stationId', async (req, res) => {
  send(res, await service.getStation(req.params.stationId));
});

router.patch('/stations/:stationId', validate(stationPatch), async (req, res) => {
  send(res, await service.updateStation(req.params.stationId, req.input));
});

router.delete('/stations/:stationId', async (req, res) => {
  send(res, await service.removeStation(req.user.id, req.params.stationId));
});

router.post('/stations/:stationId/bookings', validate(bookingBody), async (req, res) => {
  res.status(201);
  send(res, await service.book(req.user, req.params.stationId, req.input));
});

router.delete('/bookings/:bookingId', async (req, res) => {
  send(res, await service.cancelBooking(req.params.bookingId));
});
