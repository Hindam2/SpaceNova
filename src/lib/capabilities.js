/**
 * Capabilities per role, mirroring the privilege table in SRS section 2.6.
 * The screens and the API both read this one map.
 */
export const CAPABILITIES = {
  guest: ['public'],
  user: ['public', 'observe'],
  researcher: ['public', 'observe', 'research'],
  engineer: ['public', 'observe', 'engineering'],
  // An administrator runs the platform; they do not get another role's private
  // work. SRS section 2.6 gives every account exactly one role, and the Admin
  // privilege list names account, catalogue, source and threshold management,
  // never research workspaces or engineering tools.
  admin: ['public', 'observe', 'admin'],
};
