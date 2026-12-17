import { MAX_TOOL_STEPS, REFUSAL_MESSAGE, TOOLS_BY_NAME, systemPrompt } from './agent.js';
import { unsupportedFigures, withDisclaimer } from './rules.js';
import { runTool, toolsFor } from './tools.js';

/*
 * One answer: the model thinks, calls tools, reads their results and writes the answer.
 *
 * `history` is the model-facing conversation so far (Messages API shape). The function never
 * edits it in place: it returns the messages this answer adds, so the caller stores them only
 * once the answer has finished. A tool_use block is always stored together with its
 * tool_result, so a stored conversation never holds a tool call nobody answered.
 *
 * Events sent to `onEvent` (the server relays them as Server-Sent Events):
 *   { type: 'text', text }                       a piece of the answer as it arrives
 *   { type: 'tool', name, label }                "Looking up ISS passes…" while a tool runs
 *   { type: 'source', name, source }             where a tool's figures came from, and their age
 *   { type: 'reset' }                            throw away the text shown so far (refusal)
 */
export async function answerQuestion({
  model,
  adapter,
  user,
  history = [],
  question,
  onEvent = () => {},
  budget = { tokensLeft: Infinity },
  now = new Date(),
  signal,
}) {
  const system = systemPrompt({ user, now });
  const tools = toolsFor(user.role);
  const added = [{ role: 'user', content: question }];
  const usage = { inputTokens: 0, outputTokens: 0, steps: 0 };
  const sources = [];
  const toolTexts = [];
  const toolsUsed = [];

  const finish = (text, extra = {}) => {
    const answer = withDisclaimer(text, question);
    if (answer !== text) onEvent({ type: 'text', text: answer.slice(text.length) });
    return {
      text: answer,
      added: extra.refused
        ? []
        : [...added, { role: 'assistant', content: [{ type: 'text', text: answer }] }],
      usage,
      sources,
      toolsUsed,
      unsupported: extra.refused ? [] : unsupportedFigures(answer, toolTexts),
      refused: false,
      stopped: null,
      ...extra,
    };
  };

  for (let step = 0; ; step += 1) {
    if (usage.inputTokens + usage.outputTokens >= budget.tokensLeft) {
      return finish(
        'This conversation has used its budget. Start a new conversation to keep asking.',
        {
          stopped: 'budget',
        },
      );
    }

    const result = await model.step({
      system,
      tools,
      messages: [...history, ...added],
      onText: (text) => onEvent({ type: 'text', text }),
      signal,
    });
    usage.inputTokens += result.usage.inputTokens;
    usage.outputTokens += result.usage.outputTokens;
    usage.steps += 1;

    if (result.stopReason === 'refusal') {
      // A refusal can arrive after some text has streamed: that text is incomplete, discard it.
      // The refused question is not kept in the model's history, so the next one starts clean.
      onEvent({ type: 'reset' });
      onEvent({ type: 'text', text: REFUSAL_MESSAGE });
      return finish(REFUSAL_MESSAGE, { refused: true });
    }

    const calls = result.content.filter((block) => block.type === 'tool_use');
    if (result.stopReason !== 'tool_use' || calls.length === 0) {
      const text = result.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('');
      // Keep the assistant message as received, so later turns see the same thinking.
      const answer = withDisclaimer(text || 'The assistant did not write an answer.', question);
      if (answer !== text && text) onEvent({ type: 'text', text: answer.slice(text.length) });
      const stored =
        answer === text
          ? result.content
          : [...result.content, { type: 'text', text: answer.slice(text.length) }];
      return {
        text: answer,
        added: [...added, { role: 'assistant', content: stored }],
        usage,
        sources,
        toolsUsed,
        unsupported: unsupportedFigures(answer, toolTexts),
        refused: false,
        stopped: result.stopReason === 'max_tokens' ? 'max_tokens' : null,
      };
    }

    if (step >= MAX_TOOL_STEPS) {
      return finish(
        'That question needed more look-ups than one answer allows. Try asking about one thing at a time.',
        {
          stopped: 'steps',
        },
      );
    }

    const results = [];
    for (const call of calls) {
      const tool = TOOLS_BY_NAME.get(call.name);
      onEvent({
        type: 'tool',
        name: call.name,
        label: tool ? tool.lookingUp(call.input ?? {}) : 'Looking up…',
      });
      const ran = await runTool(call.name, call.input, { user, adapter, now });
      toolsUsed.push(call.name);
      toolTexts.push(ran.content);
      if (ran.source) {
        sources.push({ tool: call.name, ...ran.source });
        onEvent({ type: 'source', name: call.name, source: ran.source });
      }
      results.push({
        type: 'tool_result',
        tool_use_id: call.id,
        content: ran.content,
        ...(ran.isError ? { is_error: true } : {}),
      });
    }
    added.push({ role: 'assistant', content: result.content }, { role: 'user', content: results });
  }
}

/**
 * Make a stored history safe to send: if the last assistant message asks for tools whose results
 * never arrived (the process stopped mid-answer), answer them as interrupted. Used when a
 * conversation is reopened, so a pending tool call is never left unanswered (plan task 9).
 */
export function repairHistory(history) {
  const messages = [...history];
  const last = messages.at(-1);
  if (last?.role === 'assistant' && Array.isArray(last.content)) {
    const pending = last.content.filter((block) => block.type === 'tool_use');
    if (pending.length) {
      messages.push({
        role: 'user',
        content: pending.map((call) => ({
          type: 'tool_result',
          tool_use_id: call.id,
          content: JSON.stringify({ error: 'The look-up was interrupted.' }),
          is_error: true,
        })),
      });
      messages.push({
        role: 'assistant',
        content: [{ type: 'text', text: 'That answer was interrupted.' }],
      });
    }
  }
  // A question with no answer after it (the process stopped before answering) is dropped.
  if (messages.at(-1)?.role === 'user' && typeof messages.at(-1).content === 'string')
    messages.pop();
  return messages;
}
