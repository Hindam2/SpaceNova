import { expect, test } from 'vitest';
import { config } from '../../lib/config.js';
import { sendMail } from '../../lib/mail.js';
import { as } from '../../test/helpers.js';
import { User } from '../auth/schema.js';

/* Collaborators (SRS 5.7): invited by email with read or edit access. */

const owner = as('mohammed-essam');
const clara = as('clara-wolff'); // a researcher in no workspace yet
const PPA = '/api/workspaces/pass-prediction-accuracy';
const PEOPLE = `${PPA}/collaborators`;
const person = async (id) =>
  (await owner.get(PPA).expect(200)).body.data.collaborators.find(({ userId }) => userId === id);

test('an invited researcher sees the workspace with the access given', async () => {
  const { body } = await owner
    .post(PEOPLE, { email: ' Clara.Wolff@example.org ', access: 'read' })
    .expect(201);
  expect(body.data).toEqual({
    userId: expect.stringMatching(/^invite-/),
    name: 'clara.wolff',
    email: 'clara.wolff@example.org',
    access: 'read',
    invitedAt: expect.any(String),
    acceptedAt: null,
  });
  const [mail] = sendMail.mock.lastCall;
  expect(mail).toMatchObject({
    to: 'clara.wolff@example.org',
    subject: 'Mohammed Essam invited you to a SpaceNova workspace',
  });
  expect(mail.text).toContain('"Pass Prediction Accuracy" with read access');
  expect(mail.text).toContain(`${config.clientOrigin}/app/research/pass-prediction-accuracy`);

  // Opening her workspaces takes the invitation up.
  const { body: list } = await clara.get('/api/workspaces').expect(200);
  expect(list.data.map(({ id, access }) => [id, access])).toEqual([
    ['pass-prediction-accuracy', 'read'],
  ]);
  expect(await person(body.data.userId)).toBeUndefined();
  expect(await person('clara-wolff')).toMatchObject({
    name: 'Clara Wolff',
    email: 'clara.wolff@example.org',
    access: 'read',
    invitedAt: body.data.invitedAt,
    acceptedAt: expect.any(String),
  });

  const project = { name: 'Her own', description: '' };
  await clara.post(`${PPA}/projects`, project).expect(403);
  const { body: changed } = await owner
    .patch(`${PEOPLE}/clara-wolff`, { access: 'edit' })
    .expect(200);
  expect(changed.data).toMatchObject({ userId: 'clara-wolff', access: 'edit' });
  await clara.post(`${PPA}/projects`, project).expect(201);

  await owner.delete(`${PEOPLE}/clara-wolff`).expect(200);
  await clara.get(PPA).expect(404);
});

test('an invitation to an address with no account waits for a researcher with that address', async () => {
  const email = 'nora.quist@example.org';
  const { body } = await owner.post(PEOPLE, { email, access: 'edit' }).expect(201);
  const { body: list } = await owner.get('/api/workspaces').expect(200);
  const { body: opened } = await owner.get(PPA).expect(200);
  expect(list.data[0].collaboratorCount).toBe(opened.data.collaborators.length);
  expect(await person(body.data.userId)).toEqual(body.data);

  // She registers, which makes an Observer, so the research area stays closed to her.
  await User.create({
    _id: 'nora-quist',
    email,
    name: 'Nora Quist',
    passwordHash: 'not used',
    status: 'active',
    emailVerified: true,
  });
  const nora = as('nora-quist');
  await nora.get('/api/workspaces').expect(403);
  expect(await person(body.data.userId)).toEqual(body.data);

  // Once an admin makes her a Researcher, her first visit takes the invitation up.
  await User.updateOne({ _id: 'nora-quist' }, { role: 'researcher' });
  const { body: hers } = await nora.get('/api/workspaces').expect(200);
  expect(hers.data.map(({ id, access }) => [id, access])).toEqual([
    ['pass-prediction-accuracy', 'edit'],
  ]);
  expect(await person('nora-quist')).toMatchObject({ name: 'Nora Quist', access: 'edit' });

  // A waiting invitation can be changed and withdrawn by its id.
  const { body: other } = await owner.post(PEOPLE, { email: 'someone@example.org' }).expect(201);
  expect(other.data.access).toBe('read');
  await owner.patch(`${PEOPLE}/${other.data.userId}`, { access: 'edit' }).expect(200);
  expect(await person(other.data.userId)).toMatchObject({ access: 'edit', acceptedAt: null });
  await owner.delete(`${PEOPLE}/${other.data.userId}`).expect(200);
  expect(await person(other.data.userId)).toBeUndefined();
});

test('only the owner manages people, and each address is invited once', async () => {
  const editor = as('hana-suzuki'); // edit access to this workspace
  await editor.post(PEOPLE, { email: 'friend@example.org' }).expect(403);
  await editor.patch(`${PEOPLE}/amara-nwosu`, { access: 'read' }).expect(403);
  await editor.delete(`${PEOPLE}/amara-nwosu`).expect(403);
  await as('freya-nilsen').post(PEOPLE, { email: 'friend@example.org' }).expect(404);
  await owner.delete(`${PEOPLE}/nobody`).expect(404);

  const { body: bad } = await owner.post(PEOPLE, { email: 'not an address' }).expect(422);
  expect(bad.error.fields).toEqual({ email: 'Enter a valid email address.' });
  const { body: access } = await owner
    .post(PEOPLE, { email: 'friend@example.org', access: 'admin' })
    .expect(422);
  expect(access.error.fields).toEqual({ access: 'Choose read or edit access.' });

  for (const [email, message] of [
    ['mohammed.essam@example.org', 'You own this workspace.'],
    ['hana.suzuki@example.org', 'That person is already a collaborator.'],
  ]) {
    const { body } = await owner.post(PEOPLE, { email }).expect(409);
    expect(body.error.message).toBe(message);
  }
  await owner.post(PEOPLE, { email: 'friend@example.org' }).expect(201);
  await owner.post(PEOPLE, { email: 'FRIEND@example.org' }).expect(409);

  // If the mail cannot be sent, no invitation is left waiting.
  sendMail.mockRejectedValueOnce(new Error('The mail server is down.'));
  await owner.post(PEOPLE, { email: 'unlucky@example.org' }).expect(500);
  const { body } = await owner.get(PPA).expect(200);
  expect(body.data.collaborators.map(({ email }) => email)).not.toContain('unlucky@example.org');
});
