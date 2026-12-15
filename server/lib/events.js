import mongoose from 'mongoose';

const handlers = [];

/** The collections other tracks keep a person's records in, and the field that names the person. */
const PERSONAL = {
  locations: 'userId',
  plans: 'userId',
  observations: 'userId',
  workspaces: 'ownerId',
  notes: 'authorId',
  collaborators: 'userId',
  groundstations: 'ownerId',
  bookings: 'requestedById',
  vehicledesigns: 'ownerId',
  assistantconversations: 'userId',
  assistantusage: 'userId',
};

/** Register an async function that removes your module's records of a deleted account. It may run twice. */
export function onUserDeleted(handler) {
  handlers.push(handler);
}

/** Call every registered handler, then log which collections still hold the person's records. */
export async function emitUserDeleted(userId) {
  for (const handler of handlers) await handler(userId);

  for (const [collection, field] of Object.entries(PERSONAL)) {
    const left = await mongoose.connection
      .collection(collection)
      .countDocuments({ [field]: userId });
    if (left)
      console.warn(`[user-deleted] no handler removed ${left} record(s) from ${collection}`);
  }
}
