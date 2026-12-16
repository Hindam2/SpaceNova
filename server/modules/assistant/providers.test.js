import { describe, expect, test } from 'vitest';
import { fixtureAdapter } from '../../../ai/assistant/adapters/fixture.js';
import { answerQuestion } from '../../../ai/assistant/loop.js';
import {
  chooseProvider,
  costOf,
  forClaude,
  modelFromEnv,
  openAICompatibleModel,
  toChatMessages,
} from '../../../ai/assistant/model.js';

/*
 * The provider layer (ai/assistant/model.js): any OpenAI-compatible server (Gemini, OpenAI,
 * Groq, OpenRouter, Ollama) behind the same step() as Claude. A fake server answers, so no key or
 * network is needed.
 */

const sse = (events) =>
  new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n', {
    headers: { 'Content-Type': 'text/event-stream' },
  });

/** A fake server that answers each request with the next response and keeps what it was sent. */
function fakeServer(responses) {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return responses.shift();
  };
  return { requests, fetchImpl };
}

const gemini = (fetchImpl) =>
  openAICompatibleModel({
    provider: 'gemini',
    label: 'Google Gemini',
    apiKey: 'test-key',
    model: 'gemini-3.8-flash',
    baseUrl: 'https://example.test/v1beta/openai',
    effort: 'low',
    fetchImpl,
  });

describe('choosing a provider from the settings', () => {
  test('Claude by default when its key is set, else the first provider with a key', () => {
    expect(chooseProvider({ ANTHROPIC_API_KEY: 'a', GEMINI_API_KEY: 'g' })).toBe('claude');
    expect(chooseProvider({ GEMINI_API_KEY: 'g' })).toBe('gemini');
    expect(chooseProvider({ OPENROUTER_API_KEY: 'o' })).toBe('openrouter');
    expect(chooseProvider({ ASSISTANT_PROVIDER: 'Ollama' })).toBe('ollama');
    expect(chooseProvider({})).toBeNull();
  });

  test('says what is missing in words', async () => {
    expect((await modelFromEnv({})).reason).toMatch(/No model key is set/);
    expect((await modelFromEnv({ ASSISTANT_PROVIDER: 'gemini' })).reason).toMatch(/GEMINI_API_KEY/);
    expect((await modelFromEnv({ GROQ_API_KEY: 'x' })).reason).toMatch(/ASSISTANT_MODEL/);
    expect(
      (await modelFromEnv({ ASSISTANT_PROVIDER: 'custom', ASSISTANT_MODEL: 'm' })).reason,
    ).toMatch(/ASSISTANT_BASE_URL/);
  });

  test('builds Gemini with its defaults, a local model with no key, and any key in ASSISTANT_API_KEY', async () => {
    const { model } = await modelFromEnv({ GEMINI_API_KEY: 'g' });
    expect(model).toMatchObject({ provider: 'gemini', name: 'gemini-3.8-flash', price: null });
    const local = (await modelFromEnv({ ASSISTANT_PROVIDER: 'ollama', ASSISTANT_MODEL: 'llama' }))
      .model;
    expect(local).toMatchObject({ provider: 'ollama', name: 'llama' });
    const priced = await modelFromEnv({
      ASSISTANT_PROVIDER: 'openai',
      ASSISTANT_API_KEY: 'k',
      ASSISTANT_MODEL: 'some-model',
      ASSISTANT_PRICE_INPUT: '1',
      ASSISTANT_PRICE_OUTPUT: '2',
    });
    expect(priced.model.price).toEqual({ input: 1, output: 2 });
    expect(costOf(priced.model.price, { inputTokens: 1e6, outputTokens: 1e6 })).toBe(3);
    expect(costOf(null, { inputTokens: 5, outputTokens: 5 })).toBe(0);
  });
});

describe('translating the conversation', () => {
  const history = [
    { role: 'user', content: 'Kp now?' },
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: '', signature: 's' },
        { type: 'text', text: 'Checking.' },
        {
          type: 'tool_use',
          id: 'call_1',
          name: 'space_weather',
          input: {},
          providerData: { extra_content: { google: { thought_signature: 'abc' } } },
        },
      ],
    },
    {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'call_1', content: '{"kp":3}' }],
    },
  ];

  test('to Chat Completions: tool calls, their results, and provider fields sent back unchanged', () => {
    const messages = toChatMessages('rules', history);
    expect(messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool']);
    expect(messages[2]).toMatchObject({
      content: 'Checking.',
      tool_calls: [
        {
          id: 'call_1',
          type: 'function',
          function: { name: 'space_weather', arguments: '{}' },
          extra_content: { google: { thought_signature: 'abc' } },
        },
      ],
    });
    expect(messages[3]).toEqual({ role: 'tool', tool_call_id: 'call_1', content: '{"kp":3}' });
  });

  test('to Claude: fields another provider added are left out', () => {
    expect(forClaude(history)[1].content[2]).toEqual({
      type: 'tool_use',
      id: 'call_1',
      name: 'space_weather',
      input: {},
    });
  });
});

describe('an OpenAI-compatible server', () => {
  test('streams text, joins a tool call sent in pieces, and reports usage', async () => {
    const { requests, fetchImpl } = fakeServer([
      sse([
        { choices: [{ delta: { content: 'Let me ' } }] },
        { choices: [{ delta: { content: 'look.' } }] },
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_9',
                    type: 'function',
                    function: { name: 'search_objects', arguments: '{"que' },
                  },
                ],
              },
            },
          ],
        },
        {
          choices: [
            { delta: { tool_calls: [{ index: 0, function: { arguments: 'ry":"ISS"}' } }] } },
          ],
        },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        { choices: [], usage: { prompt_tokens: 120, completion_tokens: 30 } },
      ]),
    ]);
    const pieces = [];
    const result = await gemini(fetchImpl).step({
      system: 'rules',
      tools: [{ name: 'search_objects', description: 'd', input_schema: { type: 'object' } }],
      messages: [{ role: 'user', content: 'ISS?' }],
      onText: (text) => pieces.push(text),
    });

    expect(pieces).toEqual(['Let me ', 'look.']);
    expect(result).toEqual({
      content: [
        { type: 'text', text: 'Let me look.' },
        { type: 'tool_use', id: 'call_9', name: 'search_objects', input: { query: 'ISS' } },
      ],
      stopReason: 'tool_use',
      usage: { inputTokens: 120, outputTokens: 30 },
    });
    const [{ url, headers, body }] = requests;
    expect(url).toBe('https://example.test/v1beta/openai/chat/completions');
    expect(headers.Authorization).toBe('Bearer test-key');
    expect(body).toMatchObject({
      model: 'gemini-3.8-flash',
      stream: true,
      reasoning_effort: 'low',
    });
    expect(body.tools[0]).toEqual({
      type: 'function',
      function: { name: 'search_objects', description: 'd', parameters: { type: 'object' } },
    });
  });

  test('a server that ignores streaming, a length stop and a content filter', async () => {
    const whole = (message, finish) =>
      new Response(JSON.stringify({ choices: [{ message, finish_reason: finish }] }), {
        headers: { 'Content-Type': 'application/json' },
      });
    const { fetchImpl } = fakeServer([
      whole({ content: 'Done.' }, 'stop'),
      whole({ content: 'Cut' }, 'length'),
      whole({ content: null }, 'content_filter'),
    ]);
    const model = gemini(fetchImpl);
    const step = () =>
      model.step({ system: 's', tools: [], messages: [{ role: 'user', content: 'q' }] });
    expect(await step()).toMatchObject({
      content: [{ type: 'text', text: 'Done.' }],
      stopReason: 'end_turn',
    });
    expect((await step()).stopReason).toBe('max_tokens');
    expect((await step()).stopReason).toBe('refusal');
  });

  test('an error from the server names the provider and its message', async () => {
    const { fetchImpl } = fakeServer([
      new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 400 }),
    ]);
    await expect(
      gemini(fetchImpl).step({
        system: 's',
        tools: [],
        messages: [{ role: 'user', content: 'q' }],
      }),
    ).rejects.toThrow('Google Gemini answered 400: API key not valid');
  });

  test('asks again when the server is busy, and says so when it stays busy', async () => {
    const busy = () =>
      new Response(JSON.stringify({ error: { message: 'high demand' } }), { status: 503 });
    const ok = () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: 'Hi.' }, finish_reason: 'stop' }] }),
        {
          headers: { 'Content-Type': 'application/json' },
        },
      );
    const step = (model) =>
      model.step({ system: 's', tools: [], messages: [{ role: 'user', content: 'q' }] });

    const recovers = fakeServer([busy(), ok()]);
    const model = openAICompatibleModel({
      model: 'm',
      baseUrl: 'https://example.test',
      fetchImpl: recovers.fetchImpl,
      retryDelays: [0, 0],
    });
    expect((await step(model)).content[0].text).toBe('Hi.');
    expect(recovers.requests).toHaveLength(2);

    const stays = fakeServer([busy(), busy(), busy()]);
    const tired = openAICompatibleModel({
      model: 'm',
      baseUrl: 'https://example.test',
      fetchImpl: stays.fetchImpl,
      retryDelays: [0, 0],
    });
    await expect(step(tired)).rejects.toMatchObject({ busy: true, modelStatus: 503 });
    expect(stays.requests).toHaveLength(3);

    // A wrong key is not retried.
    const refused = fakeServer([new Response('{"error":{"message":"bad key"}}', { status: 401 })]);
    const once = openAICompatibleModel({
      model: 'm',
      baseUrl: 'https://example.test',
      fetchImpl: refused.fetchImpl,
      retryDelays: [0, 0],
    });
    await expect(step(once)).rejects.toMatchObject({ busy: false });
    expect(refused.requests).toHaveLength(1);
  });

  test('runs a whole answer through the tool loop', async () => {
    const { requests, fetchImpl } = fakeServer([
      sse([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'c1',
                    type: 'function',
                    function: { name: 'search_objects', arguments: '{"query":"ISS"}' },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        },
      ]),
      sse([{ choices: [{ delta: { content: 'It is ISS (ZARYA).' }, finish_reason: 'stop' }] }]),
    ]);
    const result = await answerQuestion({
      model: gemini(fetchImpl),
      adapter: fixtureAdapter,
      user: { id: 'u', role: 'user', name: 'Layla' },
      question: 'What is the ISS?',
    });
    expect(result.text).toBe('It is ISS (ZARYA).');
    expect(result.toolsUsed).toEqual(['search_objects']);
    // The second request carried the tool's result back as a `tool` message.
    const sent = requests[1].body.messages;
    expect(sent.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c1' });
    expect(JSON.parse(sent.at(-1).content).data.objects[0].name).toBe('ISS (ZARYA)');
  });
});
