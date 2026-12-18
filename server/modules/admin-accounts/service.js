import { writeAudit } from '../../lib/audit.js';
import { ApiError } from '../../lib/errors.js';
import { findPage, textFilter } from '../../lib/query.js';
import { User } from '../auth/schema.js';
import { endSessions, toPublic } from '../auth/service.js';

const META = { source: 'users', sourceLabel: 'Account register' };

const toRow = (user) => ({
  ...toPublic(user),
  status: user.status,
  lastSeenAt: user.lastSeenAt ?? null,
});

/** One page of accounts. */
export async function listUsers({ q, role, status, sort, direction, ...page }) {
  const filter = textFilter(q, ['name', 'email', 'institution']);
  if (role.length) filter.role = { $in: role };
  if (status.length) filter.status = { $in: status };
  // The collation sorts names the way a person does, with capitals and small letters together.
  const query = User.find(filter)
    .sort({ [sort]: direction, _id: 1 })
    .collation({ locale: 'en' });
  const found = await findPage(query, page);
  return { data: { ...found, rows: found.rows.map(toRow) }, meta: META };
}

/**
 * Make the team's account an Admin when the server starts: the live site has no Admin to do it.
 * Only the account that existed by then counts, so nobody can sign up with the address later and gain the role.
 * shortcut: a demotion of this account is undone at the next start, remove this once it is an Admin.
 */
export async function promoteTeamAdmin() {
  const user = await User.findOneAndUpdate(
    {
      email: 'admin@gmail.com',
      role: { $ne: 'admin' },
      createdAt: { $lt: new Date('2026-12-18T11:35:23Z') },
    },
    { role: 'admin' },
  );
  if (!user) return;
  await writeAudit({
    actorId: user.id,
    action: 'user.role',
    targetRef: user.id,
    detail: `Role changed from ${user.role} to admin when the server started.`,
  });
}

/** Change a role or suspend and reinstate an account, with an audit entry for each change. */
export async function updateUser(actorId, userId, { role, status }) {
  // This also means an active administrator always remains.
  if (userId === actorId) {
    throw new ApiError('You cannot change your own role or suspend yourself.', {
      status: 409,
      code: 'own_account',
    });
  }
  const user = await User.findById(userId);
  if (!user) throw new ApiError('Account not found.', { status: 404, code: 'not_found' });

  const entries = [];
  if (role && role !== user.role) {
    entries.push({ action: 'user.role', detail: `Role changed from ${user.role} to ${role}.` });
    user.role = role;
  }
  // Reinstating an account whose address was never confirmed does not confirm it.
  const next = status === 'active' && !user.emailVerified ? 'unverified' : status;
  if (next && next !== user.status) {
    entries.push({
      action: next === 'suspended' ? 'user.suspend' : 'user.reinstate',
      detail: `Status changed from ${user.status} to ${next}.`,
    });
    user.status = next;
  }

  await user.save();
  if (user.status === 'suspended') await endSessions(user.id);
  for (const entry of entries) await writeAudit({ actorId, targetRef: user.id, ...entry });
  return { data: toRow(user), meta: META };
}
