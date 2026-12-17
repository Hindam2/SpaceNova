# The SpaceNova assistant (P5, AI 2)

"Ask SpaceNova" answers questions in plain language from SpaceNova's own data. It is Claude
(`claude-opus-5-5`, effort `low`) with read-only tools filtered by the person's role.

## Files

| File | What it is |
| --- | --- |
| `agent.js` | The agent definition: model, effort, the system prompt with the rules, and the 16 tools with the role capability each needs. |
| `tools.js` | Runs one tool call: checks the role again, calls the adapter, adds the source and age to the result, cuts long results. |
| `rules.js` | The rules checked on the server: the SRS disclaimer and the "every figure comes from a tool" check. |
| `loop.js` | One answer: the tool loop, streaming events, the budget, refusals, and `repairHistory` for interrupted answers. |
| `model.js` | The only file that talks to a model: Claude through `@anthropic-ai/sdk`, any OpenAI-compatible provider (Gemini, OpenAI, Groq, OpenRouter, Ollama), chosen from `.env`, plus `fakeModel` for tests. |
| `shape.js` | The shapes the tools return, shared by both adapters. |
| `adapters/fixture.js` | The tools over the `src/api` fixture modules: works with no backend. |
| `eval/questions.json`, `eval/run.mjs` | The 40-question evaluation set and its runner. |

The server side is `server/modules/assistant/` (routes, conversations, limits, the live-data
adapter) and the drawer is `src/components/assistant/AssistantDrawer.jsx`, opened from the header.

## Why the Messages API and not Managed Agents

The plan allows either. With our own loop the server checks every rule, stops at the budget before
each step, streams the "Looking up…" lines itself and keeps conversations only in our database,
so deleting a conversation or an account deletes it completely. No agent is created at Anthropic,
so there is no agent id to record and no built-in tools to turn off: the model sees only our tools.

## Rules (plan task 8)

1. Every figure comes from a tool, with its source and age. The prompt asks for it; `rules.js`
   lists any figure in an answer that no tool result contains. The server logs it and stores it on
   the turn (`unsupported`), and the evaluation counts it as a failure.
2. Computed and estimated values keep their labels: every tool result carries `source.kind`
   (`computed`, `estimated`, `provider`, `fixture`, `user`), and the drawer shows it as a chip.
3. Operational, navigational and collision questions get the SRS disclaimer. If the model
   leaves it out, the server adds it.
4. No tool changes data: every adapter method only reads. `propose_saved_query` only checks a
   query and returns it for the person to save.
5. A refusal (`stop_reason: "refusal"`) is shown as one short plain message; the text streamed
   before it is discarded and the refused question is kept out of the model's history.

## Streaming and reconnecting (plan task 9)

`POST /api/assistant/conversations/:id/messages` streams Server-Sent Events: `text`, `tool`
("Looking up passes…"), `source`, `reset`, `done`, `error`. The answer keeps running when the
browser goes away and is stored when it finishes; the drawer then reads
`GET /api/assistant/conversations/:id` until the status is `idle`. A tool call is stored only
together with its result, and an answer cut off by a crash is repaired the next time the
conversation is read, so a pending tool call is never left unanswered.

Limits: `ASSISTANT_DAILY_QUESTIONS` per person per day (default 40), `ASSISTANT_CONVERSATION_TOKENS`
per conversation (default 300,000), 10 questions a minute, and a monthly spend limit that you set
in the Anthropic Console. Token use and cost are logged per person per day in `assistantusage`.

## Setting it up: choosing a model

The plan names Claude (`claude-opus-5-5`, effort low), and that is the default. Any provider that
speaks the OpenAI Chat Completions format works too, through the same tools, rules and limits:

| Provider | Put in your `.env` | Model |
| --- | --- | --- |
| Claude (default) | `ANTHROPIC_API_KEY=...` | `claude-opus-5-5` unless `ASSISTANT_MODEL` says otherwise |
| Google Gemini (free tier in Google AI Studio) | `GEMINI_API_KEY=...` | `gemini-3.8-flash` unless `ASSISTANT_MODEL` says otherwise |
| OpenAI | `OPENAI_API_KEY=...` and `ASSISTANT_MODEL=...` | the one you name |
| Groq | `GROQ_API_KEY=...` and `ASSISTANT_MODEL=...` | the one you name |
| OpenRouter | `OPENROUTER_API_KEY=...` and `ASSISTANT_MODEL=...` | the one you name |
| Ollama (on your computer, no key) | `ASSISTANT_PROVIDER=ollama` and `ASSISTANT_MODEL=...` | the one you pulled |
| Any other compatible server | `ASSISTANT_PROVIDER=custom`, `ASSISTANT_BASE_URL=...`, `ASSISTANT_MODEL=...`, and `ASSISTANT_API_KEY=...` if it needs one | the one you name |

With more than one key set, Claude comes first, then the order of the table; `ASSISTANT_PROVIDER`
picks one explicitly. The server logs which model it uses when the first question arrives. When
nothing is set, the routes answer 503 with a sentence saying what to set, and the drawer shows it.

Rules for keys: put them only in your own `.env` (it is in `.gitignore`), never in the repository
or a chat, and set a spending limit in the provider's console. The model must support tool
calling. Small local models often handle tools poorly; the evaluation shows how well a model does.

All the provider code is in `model.js`: `claudeModel` for Claude and `openAICompatibleModel` for
the rest. Conversations are stored in one shape whichever provider answered, so changing provider
needs no migration; start a new conversation after changing it, so one answer does not mix two
models' tool calls.

Token costs go to the usage log with Claude's built-in prices, or with `ASSISTANT_PRICE_INPUT`
and `ASSISTANT_PRICE_OUTPUT` (dollars per million tokens) for another provider; without them the
cost is logged as 0 and the token counts are still exact.

## Running the evaluation (plan task 11)

```
npx vite-node ai/assistant/eval/run.mjs                    # all 40 questions
npx vite-node ai/assistant/eval/run.mjs --only collision   # some of them
npx vite-node ai/assistant/eval/run.mjs --effort medium    # try another effort
```

It uses whichever model your `.env` chooses, so the record says which one was evaluated. It runs
through `vite-node` (installed with Vitest) because the fixture modules read Vite's
settings. It reads the key from your shell or `.env`, runs every question against the fixture tools, and
writes `eval/record.md` and `eval/results.json`. It exits with an error below the bar (85 % by
default, `--bar 0.9` to change it). Raise the effort only where the record shows a gain.

## Live data

The server uses `server/modules/assistant/adapter.js`, which calls each module's own read
functions directly: P2's catalog, launches, space weather and data sources, P3's plans,
observation log, stations, vehicle designs and workspaces, P4's pass routes and P5's engineering
routes. Each of those functions applies its own access rule, so the assistant can never show a
person more than their screens do. `adapters/fixture.js` has the same methods over the fixture
modules, for the evaluation set and for running without a database.

## Tests

`server/modules/assistant/assistant.test.js` (routes, roles, limits, refusals, reconnecting,
account deletion), `rules.test.js` (rules and tools) and `adapter.test.js` (the live tools
against the seeded database, including that a person cannot read a workspace they are not in). None needs a key: they use `fakeModel`.
