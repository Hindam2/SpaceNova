/**
 * The assistant on the server, switched on with VITE_API_ASSISTANT=http.
 *
 *   POST   /api/assistant/conversations
 *   GET    /api/assistant/conversations, /api/assistant/conversations/:id, /api/assistant/usage
 *   POST   /api/assistant/conversations/:id/messages   (Server-Sent Events)
 *   DELETE /api/assistant/conversations/:id
 */

import { ApiError } from '../client.js';
import { request } from '../request.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Split a Server-Sent Events text into complete events, returning the unfinished rest. */
export function parseEvents(buffer) {
  const blocks = buffer.split('\n\n');
  const rest = blocks.pop();
  const events = [];
  for (const block of blocks) {
    let type = 'message';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event: ')) type = line.slice(7);
      else if (line.startsWith('data: ')) data += line.slice(6);
    }
    if (data) events.push({ type, data: JSON.parse(data) });
  }
  return { events, rest };
}

async function openStream(id, question) {
  const post = () =>
    fetch(`/api/assistant/conversations/${id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ question }),
    });
  let response = await post();
  if (response.status === 401) {
    await request('POST', '/auth/refresh');
    response = await post();
  }
  if (!response.ok) {
    const answer = await response.json().catch(() => null);
    const { message, ...details } = answer?.error ?? {
      message: 'The assistant is not answering.',
      status: response.status,
    };
    throw new ApiError(message, details);
  }
  return response;
}

export default {
  available: true,
  unavailableReason: null,

  create: () => request('POST', '/assistant/conversations'),
  list: () => request('GET', '/assistant/conversations'),
  get: (id) => request('GET', `/assistant/conversations/${id}`),
  remove: (id) => request('DELETE', `/assistant/conversations/${id}`),
  usage: () => request('GET', '/assistant/usage'),

  /**
   * Ask a question; `onEvent({ type, ...data })` hears the text, the "Looking up…" lines and the
   * sources as they come. Resolves to the stored turn. If the connection drops, the server still
   * finishes the answer, so this waits for it and returns it from the stored conversation.
   */
  async ask(id, question, onEvent) {
    const response = await openStream(id, question);
    try {
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const { events, rest } = parseEvents(buffer + value);
        buffer = rest;
        for (const { type, data } of events) {
          if (type === 'done') return data.turn;
          if (type === 'error')
            throw new ApiError(data.message, { status: 502, code: 'assistant_failed' });
          onEvent({ type, ...data });
        }
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
    }
    // The stream ended without its last event: read the stored conversation until it is finished.
    onEvent({ type: 'tool', label: 'Connection dropped. Waiting for the answer…' });
    for (let attempt = 0; attempt < 60; attempt += 1) {
      await sleep(2000);
      const { data } = await request('GET', `/assistant/conversations/${id}`).catch(() => ({
        data: null,
      }));
      if (data && data.status === 'idle') {
        const turn = data.turns.at(-1);
        if (turn?.question === question) return turn;
        throw new ApiError('The answer was interrupted. Ask again.', {
          status: 502,
          code: 'interrupted',
        });
      }
    }
    throw new ApiError('The answer is taking too long. Open the conversation again later.', {
      status: 504,
      code: 'timeout',
    });
  },
};
