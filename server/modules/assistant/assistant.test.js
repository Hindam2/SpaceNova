import { afterEach, describe, expect, test } from 'vitest';
import { fixtureAdapter } from '../../../ai/assistant/adapters/fixture.js';
import { DISCLAIMER, REFUSAL_MESSAGE } from '../../../ai/assistant/agent.js';
import { fakeModel } from '../../../ai/assistant/model.js';
import { emitUserDeleted } from '../../lib/events.js';
import { api } from '../../test/helpers.js';
import { Conversation, Usage } from './schema.js';
import { limits, useModel } from './service.js';

/*
 * The assistant routes (P5, plan tasks 8 and 9), with a scripted model instead of Claude and the
 * fixture tools, so no test needs a key or the network.
 */

const OBSERVER = 'layla-haddad';
const ENGINEER = 'nadia-petrova';
const ADMIN = 'omar-farouk';

const as = (user) => ({
  post: (path) => api.post(path).set('X-Dev-User', user),
  get: (path) => api.get(path).set('X-Dev-User', user),
  delete: (path) => api.delete(path).set('X-Dev-User', user),
});

/** Read the whole Server-Sent Events stream into [{ type, data }]. */
const readStream = (res, done) => {
  let text = '';
  res.setEncoding('utf8');
  res.on('data', (chunk) => {
    text += chunk;
  });
  res.on('end', () => done(null, text));
};
const eventsOf = (text) =>
  text
    .split('\n\n')
    .filter((block) => block.startsWith('event:'))
    .map((block) => {
      const [type, data] = block.split('\n');
      return { type: type.slice(7), data: JSON.parse(data.slice(6)) };
    });

async function ask(user, id, question) {
  const res = await as(user)
    .post(`/api/assistant/conversations/${id}/messages`)
    .send({ question })
    .buffer(true)
    .parse(readStream);
  return {
    status: res.status,
    events: res.status === 200 ? eventsOf(res.body) : [],
    body: res.body,
  };
}

async function newConversation(user = OBSERVER) {
  const { body } = await as(user).post('/api/assistant/conversations').expect(200);
  return body.data.id;
}

afterEach(() => useModel(undefined));

describe('asking a question', () => {
  test('streams the tool step and the answer, and stores the turn with its sources', async () => {
    const model = fakeModel([
      { tool: 'search_objects', input: { query: 'ISS' } },
      (messages) => {
        const result = JSON.parse(messages.at(-1).content[0].content);
        return { text: `The ISS is ${result.data.objects[0].name} (Bundled fixture catalogue).` };
      },
    ]);
    useModel(model, fixtureAdapter);
    const id = await newConversation();

    const { status, events } = await ask(OBSERVER, id, 'What is the ISS?');
    expect(status).toBe(200);
    const types = events.map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['tool', 'source', 'text', 'done']));
    expect(types.indexOf('tool')).toBeLessThan(types.indexOf('text'));
    expect(events.find((e) => e.type === 'tool').data.label).toMatch(
      /Searching the catalog for "ISS"/,
    );
    expect(events.find((e) => e.type === 'source').data.source).toMatchObject({
      kind: 'fixture',
      label: expect.any(String),
    });

    const done = events.at(-1).data.turn;
    expect(done).toMatchObject({
      question: 'What is the ISS?',
      toolsUsed: ['search_objects'],
      refused: false,
    });
    expect(done.answer).toMatch(/ISS \(ZARYA\)/);

    // The second model step received the thinking block back unchanged, with the tool result.
    const second = model.calls[1].messages;
    expect(second.at(-2).content[0]).toMatchObject({ type: 'thinking', signature: 'sig-1' });
    expect(second.at(-1).content[0]).toMatchObject({
      type: 'tool_result',
      tool_use_id: 'toolu_fake_1',
    });

    const { body } = await as(OBSERVER).get(`/api/assistant/conversations/${id}`).expect(200);
    expect(body.data).toMatchObject({
      status: 'idle',
      title: 'What is the ISS?',
      questionCount: 1,
    });
    expect(body.data.turns[0].sources[0]).toMatchObject({ tool: 'search_objects' });
  });

  test('offers each role only its own tools', async () => {
    const offered = async (user) => {
      const model = fakeModel([{ text: 'Hello.' }]);
      useModel(model, fixtureAdapter);
      await ask(user, await newConversation(user), 'Hello');
      return model.calls[0].tools.map((t) => t.name);
    };
    const observer = await offered(OBSERVER);
    expect(observer).toContain('next_passes');
    expect(observer).not.toContain('decay_estimate');
    expect(observer).not.toContain('data_source_health');
    expect(await offered(ENGINEER)).toEqual(
      expect.arrayContaining(['decay_estimate', 'element_set_history']),
    );
    expect(await offered(ADMIN)).toContain('data_source_health');
    expect(await offered('mohammed-essam')).toContain('describe_dataset');
  });

  test('refuses a tool the role does not have even when the model asks for it', async () => {
    const model = fakeModel([
      { tool: 'decay_estimate', input: {} },
      { text: 'Your role does not cover that.' },
    ]);
    useModel(model, fixtureAdapter);
    await ask(OBSERVER, await newConversation(), 'When will the ISS re-enter?');
    const result = model.calls[1].messages.at(-1).content[0];
    expect(result.is_error).toBe(true);
    expect(result.content).toMatch(/role does not cover/);
  });

  test('adds the SRS disclaimer to a collision question when the model left it out', async () => {
    useModel(fakeModel([{ text: 'SpaceNova does not assess conjunctions.' }]), fixtureAdapter);
    const { events } = await ask(
      OBSERVER,
      await newConversation(),
      'Will Starlink 1234 hit the ISS? Collision risk?',
    );
    expect(events.at(-1).data.turn.answer).toContain(DISCLAIMER);
  });

  test('shows a refusal as a short plain message and keeps it out of the model history', async () => {
    useModel(
      fakeModel([{ refusal: true, text: 'Partial text that must go' }, { text: 'Fine.' }]),
      fixtureAdapter,
    );
    const id = await newConversation();
    const { events } = await ask(OBSERVER, id, 'Something the model declines');
    expect(events.map((e) => e.type)).toContain('reset');
    expect(events.at(-1).data.turn).toMatchObject({ answer: REFUSAL_MESSAGE, refused: true });
    const stored = await Conversation.findById(id).lean();
    expect(stored.history).toEqual([]);
    expect(stored.turns).toHaveLength(1);
  });

  test('reports figures that no tool gave', async () => {
    useModel(fakeModel([{ text: 'The ISS weighs 419725 kg.' }]), fixtureAdapter);
    const { events } = await ask(OBSERVER, await newConversation(), 'How heavy is the ISS?');
    expect(events.at(-1).data.turn.unsupported).toEqual(['419725']);
  });
});

describe('limits and ownership', () => {
  test('logs token use per person and day, and stops at the daily limit', async () => {
    useModel(fakeModel(Array.from({ length: 50 }, () => ({ text: 'Ok.' }))), fixtureAdapter);
    const user = 'marco-bellini';
    const id = await newConversation(user);
    await ask(user, id, 'One');
    const row = await Usage.findOne({ userId: user }).lean();
    expect(row).toMatchObject({ questions: 1, inputTokens: 1000, outputTokens: 100 });
    expect(row.costUsd).toBeCloseTo((1000 * 4 + 100 * 20) / 1e6, 9);

    await Usage.updateOne({ userId: user }, { $set: { questions: limits().dailyQuestions } });
    const { status, body } = await ask(user, id, 'Two');
    expect(status).toBe(429);
    expect(JSON.parse(body).error.code).toBe('daily_limit');
  });

  test('a busy conversation refuses a second question; a stale one is repaired on reading', async () => {
    useModel(fakeModel([{ text: 'Ok.' }]), fixtureAdapter);
    const id = await newConversation();
    const pendingCall = { type: 'tool_use', id: 'toolu_lost', name: 'space_weather', input: {} };
    await Conversation.updateOne(
      { _id: id },
      {
        $set: {
          status: 'answering',
          answeringSince: new Date(),
          history: [
            { role: 'user', content: 'Kp?' },
            { role: 'assistant', content: [pendingCall] },
          ],
        },
      },
    );
    expect((await ask(OBSERVER, id, 'Again')).status).toBe(409);

    await Conversation.updateOne(
      { _id: id },
      { $set: { answeringSince: new Date(Date.now() - 10 * 60_000) } },
    );
    const { body } = await as(OBSERVER).get(`/api/assistant/conversations/${id}`).expect(200);
    expect(body.data.status).toBe('idle');
    const { history } = await Conversation.findById(id).lean();
    // The tool call that never got its result is answered, so the next request is valid.
    expect(history[2].content[0]).toMatchObject({
      type: 'tool_result',
      tool_use_id: 'toolu_lost',
      is_error: true,
    });
  });

  test('a busy model is reported in plain words', async () => {
    const busyModel = {
      name: 'busy',
      provider: 'test',
      price: null,
      step: async () => {
        throw Object.assign(new Error('Google Gemini answered 503: high demand'), { busy: true });
      },
    };
    useModel(busyModel, fixtureAdapter);
    const id = await newConversation();
    const { events } = await ask(OBSERVER, id, 'Hello');
    expect(events.at(-1)).toMatchObject({
      type: 'error',
      data: { message: expect.stringMatching(/busy right now/) },
    });
    // The conversation is free again for the next question.
    const { body } = await as(OBSERVER).get(`/api/assistant/conversations/${id}`).expect(200);
    expect(body.data.status).toBe('idle');
  });

  test('503 when no model is configured', async () => {
    useModel(null);
    const { status } = await ask(OBSERVER, await newConversation(), 'Hello');
    expect(status).toBe(503);
  });

  test('a person sees, and deletes, only their own conversations', async () => {
    const id = await newConversation(OBSERVER);
    await as(ENGINEER).get(`/api/assistant/conversations/${id}`).expect(404);
    await as(ENGINEER).delete(`/api/assistant/conversations/${id}`).expect(404);
    const { body } = await as(OBSERVER).get('/api/assistant/conversations').expect(200);
    expect(body.data.map((c) => c.id)).toContain(id);
    await as(OBSERVER).delete(`/api/assistant/conversations/${id}`).expect(200);
    await as(OBSERVER).get(`/api/assistant/conversations/${id}`).expect(404);
  });

  test('guests cannot ask', async () => {
    await api.post('/api/assistant/conversations').expect(401);
  });

  test('a deleted account takes its conversations and usage with it', async () => {
    useModel(fakeModel([{ text: 'Ok.' }]), fixtureAdapter);
    const user = 'yusuf-demir';
    await ask(user, await newConversation(user), 'Hi');
    expect(await Conversation.countDocuments({ userId: user })).toBe(1);
    await emitUserDeleted(user);
    expect(await Conversation.countDocuments({ userId: user })).toBe(0);
    expect(await Usage.countDocuments({ userId: user })).toBe(0);
  });
});
