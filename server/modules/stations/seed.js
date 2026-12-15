/**
 * The fixture stores the conflict it was built with. Here a conflict is worked out each time the
 * bookings are read, so the seeded pair is stored as booked, and each booking keeps the account
 * that asked for it.
 */
export default {
  bookings: ({ bookings, users }) =>
    bookings.map(({ id, stationName, objectName, startsAt, endsAt, status, ...booking }) => ({
      _id: id,
      ...booking,
      aos: startsAt,
      los: endsAt,
      status: status === 'conflict' ? 'booked' : status,
      requestedById: users.find(({ name }) => name === booking.requestedBy)?.id ?? null,
    })),
};
