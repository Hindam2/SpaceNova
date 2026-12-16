/**
 * The SpaceNova assistant (P5, AI 2). It needs the server: the model key and the tools live
 * there, never in the browser. Without VITE_API_ASSISTANT=http the drawer says so and nothing is
 * sent anywhere. src/api/http/assistant.js is the real version.
 */

import { envelope } from './client.js';

const OFFLINE = 'The assistant runs on the SpaceNova server. Set VITE_API_ASSISTANT=http and start the server to use it.';

export const assistant = {
  available: false,
  unavailableReason: OFFLINE,
  async list() {
    return envelope([], { source: 'assistant', sourceLabel: 'SpaceNova assistant', kind: 'user' });
  },
  async usage() {
    return envelope({ questions: 0, questionsLeft: 0, dailyQuestions: 0 }, { source: 'assistant' });
  },
};
