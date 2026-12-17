import { ApiError } from '../../lib/errors.js';
import { deleteUserData as assistantData } from '../assistant/service.js';
import { User } from '../auth/schema.js';
import {
  passwordMatches,
  removeAccount,
  requestEmailChange,
  setPassword,
  toPublic,
} from '../auth/service.js';
import { deleteUserData as locationData } from '../locations/service.js';
import { deleteUserData as observationData } from '../observations/service.js';
import { deleteUserData as stationData } from '../stations/service.js';
import { deleteUserData as vehicleData } from '../vehicles/service.js';
import { deleteUserData as workspaceData } from '../workspaces/service.js';

/** Every module that keeps a person's records. Add a module here when it starts keeping some. */
const PERSONAL_DATA = [
  assistantData,
  locationData,
  observationData,
  stationData,
  vehicleData,
  workspaceData,
];

const META = { sourceLabel: 'Your profile' };

async function confirmPassword(user, password) {
  if (await passwordMatches(user, password ?? '')) return;
  throw new ApiError('Check the details below.', {
    status: 422,
    code: 'validation',
    fields: { currentPassword: 'That is not your current password.' },
  });
}

/** Save the details. A new address needs the password, and takes over only once its link is opened. */
export async function updateProfile(userId, { email, currentPassword, ...details }) {
  const user = await User.findById(userId);
  if (email && email !== user.email) {
    await confirmPassword(user, currentPassword);
    await requestEmailChange(user, email);
  }
  user.set(details);
  await user.save();
  return { data: toPublic(user), meta: META };
}

/** Change the password and sign out the account's other sessions. */
export async function changePassword(userId, { currentPassword, password }, sessionId) {
  await confirmPassword(await User.findById(userId), currentPassword);
  await setPassword(userId, password, sessionId);
  return { data: { changed: true }, meta: META };
}

/**
 * Delete the account. The other modules go first: if one of them fails the account
 * is still there, so the person can try again instead of leaving records behind.
 */
export async function deleteAccount({ id, role }) {
  if (role === 'admin' && (await User.countDocuments({ role, status: 'active' })) === 1) {
    throw new ApiError('You are the only administrator. Give another account that role first.', {
      status: 409,
      code: 'last_admin',
    });
  }
  for (const deleteData of PERSONAL_DATA) await deleteData(id);
  await removeAccount(id);
  return { data: { deleted: true }, meta: META };
}
