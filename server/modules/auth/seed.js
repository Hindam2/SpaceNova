import { hashPassword } from './service.js';

/** The team's shared administrator login, seeded next to the demo accounts. */
const SHARED_ADMIN = { email: 'admin@gmail.com', password: 'Admin123' };

export default {
  /** Every demo account gets the password in SEED_PASSWORD; the shared admin keeps its own. */
  users: async ({ users }) => {
    const passwordHash = await hashPassword(process.env.SEED_PASSWORD);
    const demo = users.map((user) => ({
      _id: user.id,
      email: user.email,
      name: user.name,
      institution: user.institution,
      timezone: user.timezone,
      passwordHash,
      role: user.role,
      status: user.status,
      emailVerified: user.emailVerified,
      // The server has no second factor, so no account may claim to use one.
      twoFactor: false,
      createdAt: user.createdAt,
      lastSeenAt: user.lastSeenAt,
    }));
    const sharedAdmin = {
      _id: 'admin',
      email: SHARED_ADMIN.email,
      name: 'Admin',
      passwordHash: await hashPassword(SHARED_ADMIN.password),
      role: 'admin',
      status: 'active',
      emailVerified: true,
      twoFactor: false,
      createdAt: new Date(),
    };
    return [...demo, sharedAdmin];
  },
};
