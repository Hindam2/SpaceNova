import { expect, test } from 'vitest';
import { api } from '../../test/helpers.js';

/* In a file of its own, so the other tests' predictions do not count against the allowance. */

const predict = (user) =>
  api
    .post('/api/passes/predict')
    .set('X-Dev-User', user)
    .send({ objectIds: ['no-such-object'], hours: 1 });

test('answers 60 predictions a minute for one person, then refuses (SRS 6.2)', async () => {
  for (let i = 0; i < 60; i += 1) await predict('layla-haddad').expect(200);
  const { body } = await predict('layla-haddad').expect(429);
  expect(body.error.code).toBe('rate_limited');
  // Another person has an allowance of their own: this one gets past the limit to the missing location.
  await predict('mohammed-essam').expect(422);
});
