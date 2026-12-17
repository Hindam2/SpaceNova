import { randomUUID } from 'node:crypto';
import { slug } from '../../../src/lib/random.js';
import { ApiError } from '../../lib/errors.js';
import { getSettings } from '../../lib/settings.js';
import { User } from '../auth/schema.js';
import { SpaceObject } from '../catalog/schema.js';
import { Booking, GroundStation } from './schema.js';

const MINUTE = 60_000;
const notFound = (what) => new ApiError(`${what} not found.`, { status: 404, code: 'not_found' });

async function namesOf(Model, ids) {
  const found = await Model.find({ _id: { $in: [...new Set(ids)] } }, { name: 1 }).lean();
  return new Map(found.map(({ _id, name }) => [_id, name]));
}

/** A stored station in the shape of src/api/engineering.js. */
const toStation = ({ _id, place, location, altitude, ...station }, owners) => ({
  id: _id,
  ...station,
  location: place ?? '',
  latitude: location.coordinates[1],
  longitude: location.coordinates[0],
  altitudeM: altitude,
  ownerName: owners.get(station.ownerId) ?? null,
});

/**
 * Rule A.9 at a station: two bookings conflict when one starts before the other ends plus the
 * station's turnaround gap, and both are marked, so the Engineer can cancel either. A pass that
 * never rises to the station's minimum elevation is not tasked, so it takes no part.
 */
function markConflicts(station, bookings) {
  const gap = station.turnaroundMinutes * MINUTE;
  const tasked = bookings.filter((booking) => booking.maxElevationDeg >= station.minElevationDeg);
  return bookings.map((booking) => {
    if (!tasked.includes(booking)) return { ...booking, status: 'below-minimum' };
    const clash = tasked.some(
      (other) =>
        other !== booking && booking.aos - other.los < gap && other.aos - booking.los < gap,
    );
    return clash ? { ...booking, status: 'conflict' } : booking;
  });
}

/** Each station's bookings in time order, marked, in the fixture's shape. */
async function bookingsAt(stations) {
  const bookings = await Booking.find({ stationId: { $in: stations.map(({ _id }) => _id) } })
    .sort({ aos: 1, _id: 1 })
    .lean();
  const objects = await namesOf(
    SpaceObject,
    bookings.map(({ objectId }) => objectId),
  );
  return new Map(
    stations.map((station) => [
      station._id,
      markConflicts(
        station,
        bookings.filter(({ stationId }) => stationId === station._id),
      ).map(({ _id, aos, los, requestedById, ...booking }) => ({
        id: _id,
        ...booking,
        stationName: station.name,
        objectName: objects.get(booking.objectId) ?? null,
        startsAt: aos,
        endsAt: los,
      })),
    ]),
  );
}

const META = { sourceLabel: 'Ground station register' };

export async function listStations() {
  const stations = await GroundStation.find().sort({ name: 1 }).lean();
  const [bookings, owners] = await Promise.all([
    bookingsAt(stations),
    namesOf(
      User,
      stations.map(({ ownerId }) => ownerId),
    ),
  ]);
  return {
    data: stations.map((station) => {
      const list = bookings.get(station._id);
      return {
        ...toStation(station, owners),
        bookingCount: list.length,
        conflictCount: list.filter(({ status }) => status === 'conflict').length,
      };
    }),
    meta: META,
  };
}

async function findStation(id) {
  const station = await GroundStation.findById(id).lean();
  if (!station) throw notFound('Station');
  return station;
}

/** A station with its bookings, as the routes and the other functions here use it. */
async function stationRecord(id) {
  const station = await findStation(id);
  const [bookings, owners] = await Promise.all([
    bookingsAt([station]),
    namesOf(User, [station.ownerId]),
  ]);
  return { station: toStation(station, owners), bookings: bookings.get(id) };
}

export async function getStation(id) {
  return { data: await stationRecord(id), meta: META };
}

export async function createStation(user, input) {
  const { latitude, longitude, altitudeM, ...station } = input;
  const settings = await getSettings();
  const { _id } = await GroundStation.create({
    ...station,
    _id: `${slug(input.name) || 'station'}-${randomUUID().slice(0, 8)}`,
    ownerId: user.id,
    location: { type: 'Point', coordinates: [longitude, latitude] },
    altitude: altitudeM,
    minElevationDeg: input.minElevationDeg ?? settings.minElevationDeg,
    turnaroundMinutes: input.turnaroundMinutes ?? settings.turnaroundMinutes,
    horizonMask: input.horizonMask ?? Array(36).fill(0),
    health: 'unknown',
    healthNote: 'No health report has come from this station yet.',
    lastCalibratedAt: null,
    utilisation: 0,
  });
  return { data: (await stationRecord(_id)).station, meta: META };
}

/** Change the configuration. The conflicts follow, since they are worked out on every read. */
export async function updateStation(id, patch) {
  const { matchedCount } = await GroundStation.updateOne({ _id: id }, { $set: patch });
  if (!matchedCount) throw notFound('Station');
  return { data: (await stationRecord(id)).station, meta: META };
}

export async function removeStation(userId, id) {
  const station = await findStation(id);
  if (station.ownerId !== userId) {
    throw new ApiError('Only the owner of a station can delete it.', {
      status: 403,
      code: 'forbidden',
    });
  }
  await Booking.deleteMany({ stationId: id });
  await GroundStation.deleteOne({ _id: id });
  return { data: { removed: true }, meta: META };
}

export async function book(user, stationId, input) {
  const station = await findStation(stationId);
  const object = await SpaceObject.findById(input.objectId, { noradId: 1 }).lean();
  const fields = {};
  if (!object) fields.objectId = 'Choose an object from the catalogue.';
  if (input.band && !station.bands.includes(input.band)) {
    fields.band = `This station receives ${station.bands.join(', ')}.`;
  }
  if (Object.keys(fields).length) {
    throw new ApiError('Check the details below.', { status: 422, code: 'validation', fields });
  }

  const id = `bk-${randomUUID().slice(0, 8)}`;
  await Booking.create({
    _id: id,
    stationId,
    objectId: input.objectId,
    noradId: object.noradId,
    aos: input.startsAt,
    los: new Date(input.startsAt.getTime() + input.durationMinutes * MINUTE),
    durationMinutes: input.durationMinutes,
    maxElevationDeg: input.maxElevationDeg ?? station.minElevationDeg + 10,
    band: input.band ?? station.bands[0],
    purpose: input.purpose,
    status: 'tentative',
    requestedBy: user.name,
    requestedById: user.id,
    createdAt: new Date(),
  });
  return {
    data: (await stationRecord(stationId)).bookings.find((booking) => booking.id === id),
    meta: META,
  };
}

export async function cancelBooking(id) {
  const { deletedCount } = await Booking.deleteOne({ _id: id });
  if (!deletedCount) throw notFound('Booking');
  return { data: { cancelled: true }, meta: META };
}

/** Delete this person's records in this module. Account deletion calls it (profile/service.js). */
export async function deleteUserData(userId) {
  const owned = await GroundStation.find({ ownerId: userId }, { _id: 1 }).lean();
  await Booking.deleteMany({
    $or: [{ stationId: { $in: owned.map(({ _id }) => _id) } }, { requestedById: userId }],
  });
  await GroundStation.deleteMany({ ownerId: userId });
}
