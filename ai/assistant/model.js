/* global process, structuredClone, fetch, TextDecoderStream, setTimeout */
import { EFFORT, MAX_TOKENS, MODEL, PRICE_PER_MILLION } from './agent.js';

/*
 * The one place that talks to a model. Everything else calls `model.step(...)`:
 *
 *   step({ system, tools, messages, onText, signal }) resolves to
 *     { content, stopReason, usage: { inputTokens, outputTokens } }
 *
 * Messages, tools and answers are always in the Messages API shape (content blocks: text,
 * thinking, tool_use, tool_result), whatever the provider. That is the shape stored in the
 * database, so the loop, the rules and the tests never change when the provider does.
 *
 * Providers (plan AI 2 names Claude, so Claude is the default):
 *   claude      Claude through @anthropic-ai/sdk                       ANTHROPIC_API_KEY
 *   gemini      Google Gemini, through its OpenAI-compatible endpoint  GEMINI_API_KEY
 *   openai      OpenAI                                                 OPENAI_API_KEY
 *   groq        Groq                                                   GROQ_API_KEY
 *   openrouter  OpenRouter (many models behind one key)                OPENROUTER_API_KEY
 *   ollama      a model running on this computer, no key               (none)
 *   custom      any other OpenAI-compatible server: ASSISTANT_BASE_URL
 *
 * Settings, all optional (see .env.example):
 *   ASSISTANT_PROVIDER  one of the names above; when empty, the first provider whose key is set
 *   ASSISTANT_MODEL     the model name; each provider has a default except openai, groq,
 *                       openrouter, ollama and custom, which need one
 *   ASSISTANT_API_KEY   a key for whichever provider is chosen, instead of its own variable
 *   ASSISTANT_BASE_URL  the server address, for custom (or to point a preset elsewhere)
 *   ASSISTANT_PRICE_INPUT, ASSISTANT_PRICE_OUTPUT  US dollars per million tokens, for the usage
 *                       log; Claude's prices are built in, others are logged as unknown (0)
 */

export const PROVIDERS = {
  claude: { label: 'Anthropic Claude', keyEnv: 'ANTHROPIC_API_KEY', model: MODEL },
  gemini: {
    label: 'Google Gemini',
    keyEnv: 'GEMINI_API_KEY',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.8-flash',
    // Gemini maps reasoning_effort to its thinking level.
    effort: true,
  },
  openai: { label: 'OpenAI', keyEnv: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1' },
  groq: { label: 'Groq', keyEnv: 'GROQ_API_KEY', baseUrl: 'https://api.groq.com/openai/v1' },
  openrouter: {
    label: 'OpenRouter',
    keyEnv: 'OPENROUTER_API_KEY',
    baseUrl: 'https://openrouter.ai/api/v1',
  },
  ollama: { label: 'Ollama (local)', baseUrl: 'http://localhost:11434/v1', keyless: true },
  custom: { label: 'OpenAI-compatible server', keyless: true },
};

/** Which provider the settings choose: the one named, else the first whose key is set. */
export function chooseProvider(env = process.env) {
  const named = env.ASSISTANT_PROVIDER?.trim().toLowerCase();
  if (named) return PROVIDERS[named] ? named : null;
  return (
    Object.keys(PROVIDERS).find((name) => PROVIDERS[name].keyEnv && env[PROVIDERS[name].keyEnv]) ??
    null
  );
}

/**
 * Singleton: the one model this process answers with, made from the settings the first time it
 * is asked for and reused after that. { model, reason }: `model` is null and `reason` says what is
 * missing, in words for the person setting up the server, when no provider is set up.
 */
let chosenModel;
export function getModel(env = process.env, options = {}) {
  chosenModel ??= modelFromSettings(env, options);
  return chosenModel;
}

async function modelFromSettings(env, { effort = EFFORT } = {}) {
  const named = env.ASSISTANT_PROVIDER?.trim();
  const provider = chooseProvider(env);
  if (!provider) {
    return {
      model: null,
      reason: named
        ? `ASSISTANT_PROVIDER "${named}" is not one of ${Object.keys(PROVIDERS).join(', ')}.`
        : 'No model key is set. Set ANTHROPIC_API_KEY, GEMINI_API_KEY or another provider key in .env.',
    };
  }
  const preset = PROVIDERS[provider];
  const apiKey = env.ASSISTANT_API_KEY || (preset.keyEnv && env[preset.keyEnv]) || '';
  const model = env.ASSISTANT_MODEL?.trim() || preset.model;
  const baseUrl = (env.ASSISTANT_BASE_URL?.trim() || preset.baseUrl || '').replace(/\/+$/, '');
  const price = priceFrom(env) ?? (provider === 'claude' ? PRICE_PER_MILLION : null);

  if (!apiKey && !preset.keyless) {
    return { model: null, reason: `${preset.label} needs a key: set ${preset.keyEnv} in .env.` };
  }
  if (!model) {
    return {
      model: null,
      reason: `${preset.label} needs a model name: set ASSISTANT_MODEL in .env.`,
    };
  }
  if (provider === 'claude') {
    return { model: await claudeAdapter({ apiKey, model, effort, price }) };
  }
  if (!baseUrl) {
    return { model: null, reason: 'Set ASSISTANT_BASE_URL to the server address.' };
  }
  return {
    model: openAIAdapter({
      provider,
      label: preset.label,
      apiKey,
      model,
      baseUrl,
      effort: preset.effort ? effort : null,
      price,
    }),
  };
}

function priceFrom(env) {
  const input = Number(env.ASSISTANT_PRICE_INPUT);
  const output = Number(env.ASSISTANT_PRICE_OUTPUT);
  return env.ASSISTANT_PRICE_INPUT && Number.isFinite(input) && Number.isFinite(output)
    ? { input, output }
    : null;
}

/** The cost of some tokens in US dollars, or 0 when the price is not known. */
export const costOf = (price, { inputTokens, outputTokens }) =>
  price ? (inputTokens * price.input + outputTokens * price.output) / 1e6 : 0;

/* ------------------------------------------------------------------------------------------ */
/* Claude                                                                                      */

/** Only the fields the Messages API accepts; another provider may have left extra ones. */
export function forClaude(messages) {
  return messages.map((message) =>
    typeof message.content === 'string'
      ? message
      : {
          role: message.role,
          content: message.content.map((block) =>
            block.type === 'tool_use'
              ? { type: 'tool_use', id: block.id, name: block.name, input: block.input }
              : block,
          ),
        },
  );
}

/**
 * Adapter: Claude through @anthropic-ai/sdk, behind the same interface as every other model.
 * The key is read on the server only.
 */
export async function claudeAdapter({
  apiKey = process.env.ANTHROPIC_API_KEY,
  model = MODEL,
  effort = EFFORT,
  price = PRICE_PER_MILLION,
} = {}) {
  if (!apiKey) return null;
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey, maxRetries: 2 });

  return {
    name: model,
    provider: 'claude',
    price,
    async step({ system, tools, messages, onText = () => {}, signal }) {
      const stream = client.messages.stream(
        {
          model,
          max_tokens: MAX_TOKENS,
          // Opus 5.5 always thinks; effort sets how much (low for chat, plan AI 2).
          thinking: { type: 'adaptive' },
          output_config: { effort },
          // The system prompt and the tool list are the same on every step: cache them.
          system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
          tools,
          messages: forClaude(messages),
        },
        { signal },
      );
      stream.on('text', (text) => onText(text));
      const message = await stream.finalMessage();
      return {
        content: message.content,
        stopReason: message.stop_reason,
        usage: {
          inputTokens:
            (message.usage.input_tokens ?? 0) +
            (message.usage.cache_creation_input_tokens ?? 0) +
            (message.usage.cache_read_input_tokens ?? 0),
          outputTokens: message.usage.output_tokens ?? 0,
        },
      };
    },
  };
}

/* ------------------------------------------------------------------------------------------ */
/* OpenAI-compatible servers (Gemini, OpenAI, Groq, OpenRouter, Ollama, ...)                   */

/** The conversation in the Chat Completions shape. Thinking blocks are Claude's and stay out. */
export function toChatMessages(system, messages) {
  const out = [{ role: 'system', content: system }];
  for (const message of messages) {
    const blocks =
      typeof message.content === 'string'
        ? [{ type: 'text', text: message.content }]
        : message.content;
    if (message.role === 'user') {
      for (const block of blocks) {
        if (block.type === 'tool_result') {
          out.push({
            role: 'tool',
            tool_call_id: block.tool_use_id,
            content:
              typeof block.content === 'string' ? block.content : JSON.stringify(block.content),
          });
        } else if (block.type === 'text') {
          out.push({ role: 'user', content: block.text });
        }
      }
      continue;
    }
    const text = blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('');
    const calls = blocks
      .filter((block) => block.type === 'tool_use')
      .map((block) => ({
        // Fields the provider sent with the call (Gemini's thought signature) go back as they came.
        ...(block.providerData ?? {}),
        id: block.id,
        type: 'function',
        function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) },
      }));
    out.push({
      role: 'assistant',
      content: text || null,
      ...(calls.length && { tool_calls: calls }),
    });
  }
  return out;
}

export const toChatTools = (tools) =>
  tools.map(({ name, description, input_schema }) => ({
    type: 'function',
    function: { name, description, parameters: input_schema },
  }));

/** Collects a streamed (or whole) Chat Completions answer into Messages API content blocks. */
export function answerCollector(onText = () => {}) {
  let text = '';
  let finish = null;
  let usage = null;
  const calls = new Map();

  const addCalls = (toolCalls = []) => {
    toolCalls.forEach((call, position) => {
      const key = call.index ?? call.id ?? position;
      const slot = calls.get(key) ?? { id: '', name: '', args: '', extra: {} };
      const { index, id, type, function: fn, ...extra } = call;
      if (id) slot.id = id;
      if (fn?.name) slot.name = slot.name && slot.name !== fn.name ? slot.name + fn.name : fn.name;
      if (fn?.arguments) slot.args += fn.arguments;
      Object.assign(slot.extra, extra);
      calls.set(key, slot);
    });
  };

  return {
    /** One streamed chunk, or a whole non-streamed response. */
    add(chunk) {
      if (chunk.usage) usage = chunk.usage;
      for (const choice of chunk.choices ?? []) {
        const part = choice.delta ?? choice.message ?? {};
        if (typeof part.content === 'string' && part.content) {
          text += part.content;
          onText(part.content);
        }
        addCalls(part.tool_calls);
        if (choice.finish_reason) finish = choice.finish_reason;
      }
    },
    result() {
      const toolUses = [...calls.values()].map((slot, i) => {
        let input;
        try {
          input = slot.args ? JSON.parse(slot.args) : {};
        } catch {
          input = {};
        }
        return {
          type: 'tool_use',
          id: slot.id || `call_${i + 1}`,
          name: slot.name,
          input,
          ...(Object.keys(slot.extra).length && { providerData: slot.extra }),
        };
      });
      const stopReason = toolUses.length
        ? 'tool_use'
        : finish === 'length'
          ? 'max_tokens'
          : finish === 'content_filter'
            ? 'refusal'
            : 'end_turn';
      return {
        content: [...(text ? [{ type: 'text', text }] : []), ...toolUses],
        stopReason,
        usage: {
          inputTokens: usage?.prompt_tokens ?? 0,
          outputTokens: usage?.completion_tokens ?? 0,
        },
      };
    },
  };
}

/** Statuses that mean "try again shortly": rate limited, overloaded or briefly down. */
const RETRY_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** An error that says whether the model was busy, so the drawer can say so in plain words. */
function modelError(message, status) {
  const error = new Error(message);
  error.modelStatus = status;
  error.busy = RETRY_STATUSES.has(status);
  return error;
}

/**
 * Adapter: any server that speaks the OpenAI Chat Completions API (Gemini, OpenAI, Groq…), with
 * streaming and tools, behind the same interface as Claude.
 */
export function openAIAdapter({
  provider = 'custom',
  label = 'OpenAI-compatible server',
  apiKey = '',
  model,
  baseUrl,
  effort = null,
  price = null,
  fetchImpl = fetch,
  retryDelays = [1000, 3000],
}) {
  return {
    name: model,
    provider,
    price,
    async step({ system, tools, messages, onText = () => {}, signal }) {
      const request = {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey && { Authorization: `Bearer ${apiKey}` }),
        },
        body: JSON.stringify({
          model,
          messages: toChatMessages(system, messages),
          ...(tools.length && { tools: toChatTools(tools), tool_choice: 'auto' }),
          max_tokens: MAX_TOKENS,
          stream: true,
          stream_options: { include_usage: true },
          ...(effort && { reasoning_effort: effort }),
        }),
        signal,
      };
      // A busy or rate-limited server is asked again after a pause, as the Claude SDK does.
      let response;
      for (let attempt = 0; ; attempt += 1) {
        response = await fetchImpl(`${baseUrl}/chat/completions`, request);
        if (response.ok || !RETRY_STATUSES.has(response.status) || attempt >= retryDelays.length)
          break;
        await response.body?.cancel?.().catch(() => {});
        await sleep(retryDelays[attempt]);
      }
      if (!response.ok) {
        const body = await response.text().catch(() => '');
        const detail = body.match(/"message"\s*:\s*"([^"]+)"/)?.[1] ?? body.slice(0, 200);
        throw modelError(`${label} answered ${response.status}: ${detail}`, response.status);
      }

      const collector = answerCollector(onText);
      // A server that ignores `stream` answers with one JSON document.
      if (!(response.headers.get('content-type') ?? '').includes('text/event-stream')) {
        collector.add(await response.json());
        return collector.result();
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          const data = line.trim().startsWith('data:') ? line.trim().slice(5).trim() : null;
          if (!data || data === '[DONE]') continue;
          try {
            collector.add(JSON.parse(data));
          } catch {
            /* a keep-alive or a partial line */
          }
        }
      }
      return collector.result();
    },
  };
}

/* ------------------------------------------------------------------------------------------ */

/**
 * A model for tests and for running without a key: it plays back a script. Each entry is either
 *   { tool: name, input }            a tool call
 *   { text }                         a final answer
 *   { refusal: true, text? }         a refusal (with the partial text it streamed first)
 *   (messages) => entry              to answer from what the loop sent
 * The calls it received are kept in `calls` so a test can check what the loop sent.
 */
export function fakeModel(script) {
  const queue = [...script];
  const calls = [];
  let ids = 0;
  return {
    name: 'fake',
    provider: 'fake',
    price: PRICE_PER_MILLION,
    calls,
    async step({ system, tools, messages, onText = () => {} }) {
      calls.push({ system, tools, messages: structuredClone(messages) });
      let entry = queue.shift() ?? { text: 'No more scripted answers.' };
      if (typeof entry === 'function') entry = entry(messages);
      const usage = { inputTokens: 1000, outputTokens: 100 };

      if (entry.tool) {
        ids += 1;
        return {
          content: [
            { type: 'thinking', thinking: '', signature: `sig-${ids}` },
            {
              type: 'tool_use',
              id: `toolu_fake_${ids}`,
              name: entry.tool,
              input: entry.input ?? {},
            },
          ],
          stopReason: 'tool_use',
          usage,
        };
      }
      if (entry.text) onText(entry.text);
      return {
        content: entry.text ? [{ type: 'text', text: entry.text }] : [],
        stopReason: entry.refusal ? 'refusal' : (entry.stopReason ?? 'end_turn'),
        usage,
      };
    },
  };
}
