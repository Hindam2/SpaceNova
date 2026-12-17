import Joi from 'joi';
import mongoose from 'mongoose';

/*
 * P5's two collections (plan section 03): assistantconversations and assistantusage.
 * Both name the person in userId, so server/lib/events.js can check they are emptied when an
 * account is deleted.
 */

const Turn = new mongoose.Schema(
  {
    question: String,
    answer: String,
    sources: [mongoose.Schema.Types.Mixed],
    toolsUsed: [String],
    refused: Boolean,
    stopped: String,
    // Figures in the answer that no tool result supports (rule 1). Kept for review.
    unsupported: [String],
    askedAt: Date,
    answeredAt: Date,
  },
  { _id: false },
);

export const Conversation = mongoose.model(
  'AssistantConversation',
  new mongoose.Schema(
    {
      _id: String,
      userId: { type: String, required: true, index: true },
      title: String,
      // 'answering' while a question is being answered; a reconnecting drawer waits for 'idle'.
      status: { type: String, enum: ['idle', 'answering'], default: 'idle' },
      answeringSince: Date,
      // The conversation as the model sees it (Messages API shape, thinking blocks included).
      history: { type: [mongoose.Schema.Types.Mixed], default: [] },
      // The conversation as the drawer shows it.
      turns: { type: [Turn], default: [] },
      tokens: { input: { type: Number, default: 0 }, output: { type: Number, default: 0 } },
    },
    { timestamps: true, versionKey: false, collection: 'assistantconversations' },
  ),
);

export const Usage = mongoose.model(
  'AssistantUsage',
  (() => {
    const schema = new mongoose.Schema(
      {
        userId: { type: String, required: true },
        day: { type: String, required: true }, // YYYY-MM-DD in UTC
        questions: { type: Number, default: 0 },
        inputTokens: { type: Number, default: 0 },
        outputTokens: { type: Number, default: 0 },
        costUsd: { type: Number, default: 0 },
      },
      { versionKey: false, collection: 'assistantusage' },
    );
    schema.index({ userId: 1, day: 1 }, { unique: true });
    return schema;
  })(),
);

export const askBody = Joi.object({
  question: Joi.string().trim().min(1).max(2000).required(),
});
