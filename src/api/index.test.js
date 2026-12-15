import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { admin as adminFixture } from './admin.js';

beforeEach(() => {
  // The variables of this machine's own .env must not decide the result.
  for (const name of Object.keys(import.meta.env)) {
    if (name.startsWith('VITE_API_')) vi.stubEnv(name, '');
  }
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

test('every module reads the fixtures until its variable says http', async () => {
  const { admin, live } = await import('./index.js');
  expect(Object.values(live)).not.toContain(true);
  expect(admin.users).toBe(adminFixture.users);
});

test('a twin replaces the functions it has, and the fixtures keep the rest', async () => {
  vi.stubEnv('VITE_API_ADMIN', 'http');
  const { admin, live } = await import('./index.js');
  expect(Object.keys(live).filter((name) => live[name])).toEqual(['admin']);
  expect(admin.users.toString()).toContain('/admin/users');
  expect(admin.dataSources.toString()).toBe(adminFixture.dataSources.toString());
});

test('switching on a module that has no twin yet says which file is missing', async () => {
  vi.stubEnv('VITE_API_PASSES', 'http');
  await expect(import('./index.js')).rejects.toThrow('src/api/http/passes.js');
});
