import { randomUUID } from 'node:crypto';
import { answerQuestion, repairHistory } from '../../../ai/assistant/loop.js';
import { costOf, modelFromEnv } from '../../../ai/assistant/model.js';
import { ApiError } from '../../lib/errors.js';
import { onUserDeleted } from '../../lib/events.js';
import { serverAdapter } from './adapter.js';
import { Conversation, Usage } from './schema.js';

/*
 * Cost limits (plan task 9): a token budget per conversation and a daily question limit per
 * person, both set in the server's environment. The third limit, a monthly spend limit, is set
 * in the Anthropic Console and is outside the code.
 */
export const limits = () => ({
  dailyQuestions: Number(process.env.ASSISTANT_DAILY_QUESTIONS ?? 40),
  conversationTokens: Number(process.env.ASSISTANT_CONVERSATION_TOKENS ?? 300_000),
});

/** An answer still marked as running after this long was cut off (the process stopped). */
const STALE_MS = 3 * 60_000;

let model;
let missing = 'The assistant is not set up on this server.';
let adapter = serverAdapter;

/**
 * The model the settings choose (ai/assistant/model.js), created on first use. null when no
 * provider is set up; `missing` then says what to set.
 */
async function currentModel() {
  if (model === undefined) {
    const chosen = await modelFromEnv();
    model = chosen.model;
    if (!model) missing = `The assistant is not set up on this server. ${chosen.reason}`;
    else console.info(`[assistant] answering with ${model.provider} ${model.name}`);
  }
  return model;
}

/** For the tests: answer with a fake model and, if given, other tools. */
export function useModel(fake, tools = serverAdapter) {
  model = fake;
  adapter = tools;
}

const notFound = () => new ApiError('Conversation not found.', { status: 404, code: 'not_found' });
const day = (now) => now.toISOString().slice(0, 10);
const META = { source: 'assistant', sourceLabel: 'SpaceNova assistant', kind: 'user' };

const toSummary = ({ _id, title, status, createdAt, updatedAt, turns }) => ({
  id: _id,
  title,
  status,
  createdAt,
  updatedAt,
  questionCount: turns?.length ?? 0,
});

const toConversation = (doc) => ({ ...toSummary(doc), turns: doc.turns, tokens: doc.tokens });

async function ownConversation(userId, id) {
  const doc = await Conversation.findOne({ _id: id, userId }).lean();
  if (!doc) throw notFound();
  return doc;
}

export async function create(user) {
  const doc = await Conversation.create({
    _id: randomUUID(),
    userId: user.id,
    title: 'New conversation',
  });
  return { data: toConversation(doc.toObject()), meta: META };
}

export async function list(user) {
  const rows = await Conversation.find({ userId: user.id }, { history: 0 })
    .sort({ updatedAt: -1 })
    .limit(50)
    .lean();
  return { data: rows.map(toSummary), meta: META };
}

/** One conversation. A drawer that lost its stream reads this until the status is idle again. */
export async function get(user, id, now = new Date()) {
  const doc = await ownConversation(user.id, id);
  const stale = doc.status === 'answering' && now - new Date(doc.answeringSince) > STALE_MS;
  if (stale) {
    const fixed = await Conversation.findOneAndUpdate(
      { _id: id, status: 'answering' },
      { status: 'idle', history: repairHistory(doc.history), answeringSince: null },
      { returnDocument: 'after', lean: true },
    );
    return { data: toConversation(fixed ?? doc), meta: META };
  }
  return { data: toConversation(doc), meta: META };
}

export async function remove(user, id) {
  const { deletedCount } = await Conversation.deleteOne({ _id: id, userId: user.id });
  if (!deletedCount) throw notFound();
  return { data: { id, deleted: true }, meta: META };
}

/** Today's questions and spend for this person. */
export async function usageToday(user, now = new Date()) {
  const row = await Usage.findOne({ userId: user.id, day: day(now) }).lean();
  const { dailyQuestions } = limits();
  return {
    data: {
      questions: row?.questions ?? 0,
      questionsLeft: Math.max(0, dailyQuestions - (row?.questions ?? 0)),
      dailyQuestions,
    },
    meta: META,
  };
}

/**
 * Everything that must hold before the stream opens, so a refusal is an ordinary JSON error:
 * the conversation is the person's, it is not already answering, the model is configured, and
 * the person has questions left today. Marks the conversation as answering.
 */
export async function startAnswer(user, id, now = new Date()) {
  const doc = await ownConversation(user.id, id);
  const llm = await currentModel();
  if (!llm) {
    throw new ApiError(missing, { status: 503, code: 'assistant_unavailable' });
  }
  const { dailyQuestions, conversationTokens } = limits();
  const usage = await Usage.findOne({ userId: user.id, day: day(now) }).lean();
  if ((usage?.questions ?? 0) >= dailyQuestions) {
    throw new ApiError(
      `You have asked ${dailyQuestions} questions today, the daily limit. Try again tomorrow.`,
      {
        status: 429,
        code: 'daily_limit',
      },
    );
  }
  const used = (doc.tokens?.input ?? 0) + (doc.tokens?.output ?? 0);
  if (used >= conversationTokens) {
    throw new ApiError(
      'This conversation has used its budget. Start a new conversation to keep asking.',
      {
        status: 429,
        code: 'conversation_budget',
      },
    );
  }

  const staleBefore = new Date(now - STALE_MS);
  const claimed = await Conversation.findOneAndUpdate(
    {
      _id: id,
      userId: user.id,
      $or: [{ status: 'idle' }, { answeringSince: { $lt: staleBefore } }],
    },
    { status: 'answering', answeringSince: now },
    { returnDocument: 'after', lean: true },
  );
  if (!claimed) {
    throw new ApiError('The assistant is still answering the last question.', {
      status: 409,
      code: 'busy',
    });
  }
  return { doc: claimed, llm, tokensLeft: conversationTokens - used };
}

/**
 * Answer one question and store it. Runs to the end even when the browser has gone, so the
 * stored conversation is always whole; `onEvent` just stops being heard.
 */
export async function answer(user, { doc, llm, tokensLeft }, question, onEvent, now = new Date()) {
  const history = repairHistory(doc.history ?? []);
  let result;
  try {
    result = await answerQuestion({
      model: llm,
      adapter,
      user,
      history,
      question,
      onEvent,
      budget: { tokensLeft },
      now,
    });
  } catch (error) {
    await Conversation.updateOne(
      { _id: doc._id },
      { status: 'idle', answeringSince: null, history },
    );
    throw error;
  }

  if (result.unsupported.length) {
    console.warn(
      `[assistant] answer in ${doc._id} has figures no tool gave: ${result.unsupported.join(', ')}`,
    );
  }

  const turn = {
    question,
    answer: result.text,
    sources: result.sources,
    toolsUsed: result.toolsUsed,
    refused: result.refused,
    stopped: result.stopped,
    unsupported: result.unsupported,
    askedAt: now,
    answeredAt: new Date(),
  };
  const { inputTokens, outputTokens } = result.usage;
  await Conversation.updateOne(
    { _id: doc._id },
    {
      $set: {
        status: 'idle',
        answeringSince: null,
        history: [...history, ...result.added],
        ...(doc.turns.length === 0 ? { title: question.slice(0, 80) } : {}),
      },
      $push: { turns: turn },
      $inc: { 'tokens.input': inputTokens, 'tokens.output': outputTokens },
    },
  );
  // Token use is logged per person and per day (plan task 9).
  await Usage.updateOne(
    { userId: user.id, day: day(now) },
    {
      $inc: {
        questions: 1,
        inputTokens,
        outputTokens,
        // 0 when the provider's price is not known (set ASSISTANT_PRICE_INPUT and _OUTPUT).
        costUsd: costOf(llm.price, { inputTokens, outputTokens }),
      },
    },
    { upsert: true },
  );
  return turn;
}

// A deleted account takes its conversations and its usage log with it.
onUserDeleted(async (userId) => {
  await Conversation.deleteMany({ userId });
  await Usage.deleteMany({ userId });
});
