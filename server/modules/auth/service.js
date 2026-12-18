import { createHash, randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { ROLES } from '../../../src/mock/people.js';
import { config } from '../../lib/config.js';
import { ApiError } from '../../lib/errors.js';
import { resetMail, verificationMail } from '../../lib/mail-templates.js';
import { sendMail } from '../../lib/mail.js';
import { EmailToken, Session, User } from './schema.js';

const ACCESS_TOKEN_LIFE = '15m';
const SESSION_DAYS = 7;
const REFRESH_GRACE_SECONDS = 30;
const BCRYPT_COST = 12;

/** What each mailed link opens and how long it works. */
const LINKS = {
  verify: { path: '/verify-email', hours: 24, template: verificationMail },
  reset: { path: '/reset-password', hours: 1, template: resetMail },
};

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const fromNow = (seconds) => new Date(Date.now() + seconds * 1000);
const sessionEnd = () => fromNow(SESSION_DAYS * 86_400);
const newRefreshToken = (sessionId) => `${sessionId}.${randomBytes(32).toString('base64url')}`;
const newAccessToken = (sessionId) =>
  jwt.sign({ sid: sessionId }, config.jwtSecret, { expiresIn: ACCESS_TOKEN_LIFE });

/** The hash a sign-in with an unknown address is compared with, so it takes as long as a real one. */
const unknownUserHash = bcrypt.hash(randomUUID(), BCRYPT_COST);

const emailTaken = () =>
  new ApiError('Check the details below.', {
    status: 422,
    code: 'validation',
    fields: { email: 'An account already exists for this address.' },
  });

/** Let the answer go out first. Waiting for the mail would show, by its timing, that an account exists. */
function inBackground(work) {
  work.catch((error) => console.error('[mail]', error));
}

/* --------------------------------------------------------------- accounts --- */

/** The fields of an account that may leave the server. */
export function toPublic(user) {
  const { _id, name, email, role, institution, timezone, emailVerified, twoFactor, createdAt } =
    user;
  const roleLabel = ROLES[role].label;
  return {
    id: _id,
    name,
    email,
    role,
    roleLabel,
    institution,
    timezone,
    emailVerified,
    twoFactor,
    createdAt,
  };
}

/** The account with this id, as the screens show it. */
export async function publicUser(userId) {
  return toPublic(await User.findById(userId));
}

/** The account, unless it is missing or may not sign in. */
export function findActiveUser(userId) {
  return User.findOne({ _id: userId, status: 'active', emailVerified: true });
}

/** Hash a password for storage. */
export function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_COST);
}

/** Whether this is the account's password. */
export function passwordMatches(user, password) {
  return bcrypt.compare(password, user.passwordHash);
}

async function saveUser(user) {
  try {
    await user.save();
  } catch (error) {
    if (error.code === 11000) throw emailTaken();
    throw error;
  }
}

const META = { sourceLabel: 'SpaceNova accounts' };

/** Who is signed in, or null for a guest. */
export async function currentUser(userId) {
  return { data: userId ? await publicUser(userId) : null, meta: META };
}

/** Create an Observer, Researcher or Engineer who can sign in at once: sign-up asks for no confirmation code. */
export async function register({ name, email, password, timezone, role }) {
  const user = new User({
    name,
    email,
    timezone,
    role,
    passwordHash: await hashPassword(password),
    status: 'active',
    emailVerified: true,
  });
  await saveUser(user);
  return { data: { user: toPublic(user) }, meta: META };
}

/* ------------------------------------------------------------ mailed links --- */

async function mailLink(user, purpose, newEmail) {
  const { path, hours, template } = LINKS[purpose];
  const token = randomBytes(32).toString('base64url');
  await EmailToken.create({
    userId: user.id,
    purpose,
    newEmail,
    tokenHash: sha256(token),
    expiresAt: fromNow(hours * 3600),
  });
  const url = `${config.clientOrigin}${path}?token=${token}`;
  await sendMail({ to: newEmail ?? user.email, ...template({ name: user.name, url, hours }) });
}

async function mailLinkIfFound(filter, purpose) {
  const user = await User.findOne(filter);
  if (user) await mailLink(user, purpose);
}

/** Use up a mailed link. Finding it and marking it used is one database step, so it works only once. */
async function spendLink(token, purpose) {
  const link = await EmailToken.findOneAndUpdate(
    { tokenHash: sha256(token), purpose, usedAt: null, expiresAt: { $gt: new Date() } },
    { usedAt: new Date() },
  );
  const user = link && (await User.findById(link.userId));
  if (!user) {
    throw new ApiError('That link is not valid any more. Ask for a new one.', {
      status: 400,
      code: 'bad_token',
    });
  }
  return { user, newEmail: link.newEmail };
}

/** Cancel the reset links that still wait in an inbox. */
async function cancelResetLinks(userId) {
  await EmailToken.updateMany({ userId, purpose: 'reset', usedAt: null }, { usedAt: new Date() });
}

/** Confirm the address the link was sent to: a new account's, or the one an account is changing to. */
export async function verifyEmail(token) {
  const { user, newEmail } = await spendLink(token, 'verify');
  if (newEmail) user.email = newEmail;
  user.emailVerified = true;
  if (user.status === 'unverified') user.status = 'active';
  await saveUser(user);
  // Whoever reads the old inbox must not be able to set a new password.
  if (newEmail) await cancelResetLinks(user.id);
  return { data: { verified: true }, meta: META };
}

/** Mail a new confirmation link if the address belongs to an unverified account. The caller is not told. */
export function resendVerification(email) {
  inBackground(mailLinkIfFound({ email, emailVerified: false }, 'verify'));
  return { data: { sent: true }, meta: META };
}

/** Mail a reset link if the address belongs to an account. The caller is not told. */
export function requestPasswordReset(email) {
  inBackground(mailLinkIfFound({ email }, 'reset'));
  return { data: { sent: true }, meta: META };
}

/** Start a change of address: it takes effect once the link sent to the new address is opened. */
export async function requestEmailChange(user, newEmail) {
  if (await User.exists({ email: newEmail })) throw emailTaken();
  inBackground(mailLink(user, 'verify', newEmail));
}

/** Set a new password with a mailed link, and sign every session out. */
export async function resetPassword({ token, password }) {
  const { user } = await spendLink(token, 'reset');
  await setPassword(user.id, password);
  return { data: { reset: true }, meta: META };
}

/** Store a new password, end the other sessions and cancel the open reset links. */
export async function setPassword(userId, password, keepSessionId) {
  await User.updateOne({ _id: userId }, { passwordHash: await hashPassword(password) });
  await endSessions(userId, keepSessionId);
  await cancelResetLinks(userId);
}

/* ---------------------------------------------------------------- sessions --- */

/** Check the password and start a session. An unknown address and a wrong password get the same answer. */
export async function login({ email, password }, userAgent) {
  const user = await User.findOne({ email });
  const matches = await passwordMatches(user ?? { passwordHash: await unknownUserHash }, password);
  if (!user || !matches) {
    throw new ApiError('Those details do not match an account.', {
      status: 401,
      code: 'invalid_credentials',
    });
  }
  if (user.status === 'suspended') {
    throw new ApiError('This account is suspended. Contact an administrator.', {
      status: 403,
      code: 'suspended',
    });
  }
  if (!user.emailVerified) {
    throw new ApiError('Confirm your email address before signing in.', {
      status: 403,
      code: 'unverified',
    });
  }

  await User.updateOne({ _id: user.id }, { lastSeenAt: new Date() });
  const sessionId = randomUUID();
  const refreshToken = newRefreshToken(sessionId);
  await Session.create({
    _id: sessionId,
    userId: user.id,
    tokenHash: sha256(refreshToken),
    expiresAt: sessionEnd(),
    userAgent,
  });
  // `session` is for the route, which puts the tokens in cookies; it is never sent as data.
  return {
    data: toPublic(user),
    meta: META,
    session: { accessToken: newAccessToken(sessionId), refreshToken },
  };
}

/** The account and session behind an access token, or null when there is none any more. */
export async function readAccessToken(token) {
  let sessionId;
  try {
    ({ sid: sessionId } = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }));
  } catch {
    return null;
  }
  // Checked on every request, so signing out, suspending and changing a role work at once.
  const session = await Session.findOne({ _id: sessionId, revokedAt: null });
  const user = session && (await findActiveUser(session.userId));
  return user && { user, sessionId };
}

/**
 * Swap a refresh token for new tokens (in `session`), or return null when the session is over.
 * Each refresh token works once. An old one coming back means it was copied, so the session ends.
 */
export async function refresh(refreshToken) {
  const [sessionId] = refreshToken.split('.');
  const tokenHash = sha256(refreshToken);
  const now = new Date();
  const live = { _id: sessionId, revokedAt: null, expiresAt: { $gt: now } };

  const nextToken = newRefreshToken(sessionId);
  const rotated = await Session.findOneAndUpdate(
    { ...live, tokenHash },
    {
      tokenHash: sha256(nextToken),
      previousHash: tokenHash,
      rotatedAt: now,
      expiresAt: sessionEnd(),
    },
  );
  // A second tab can send the token the first one replaced a moment ago. It gets only a new access
  // token: the browser already holds, or is about to receive, the new refresh token.
  const session =
    rotated ??
    (await Session.findOne({
      ...live,
      previousHash: tokenHash,
      rotatedAt: { $gt: fromNow(-REFRESH_GRACE_SECONDS) },
    }));

  if (!session) {
    await Session.updateOne(live, { revokedAt: now });
    return null;
  }
  if (!(await findActiveUser(session.userId))) return null;

  await User.updateOne({ _id: session.userId }, { lastSeenAt: now });
  return {
    data: { refreshed: true },
    meta: META,
    session: {
      accessToken: newAccessToken(sessionId),
      refreshToken: rotated ? nextToken : undefined,
    },
  };
}

/** End the session this refresh token belongs to. */
export async function logout(refreshToken) {
  const [sessionId] = refreshToken.split('.');
  const tokenHash = sha256(refreshToken);
  // The previous token counts too, in case another tab refreshed at this very moment.
  await Session.updateOne(
    { _id: sessionId, $or: [{ tokenHash }, { previousHash: tokenHash }] },
    { revokedAt: new Date() },
  );
  return { data: true, meta: META };
}

/** End every session of an account, except the one given. */
export async function endSessions(userId, exceptSessionId = null) {
  await Session.updateMany(
    { userId, revokedAt: null, _id: { $ne: exceptSessionId } },
    { revokedAt: new Date() },
  );
}

/** Remove everything this module stores about an account. */
export async function removeAccount(userId) {
  await Session.deleteMany({ userId });
  await EmailToken.deleteMany({ userId });
  await User.deleteOne({ _id: userId });
}
