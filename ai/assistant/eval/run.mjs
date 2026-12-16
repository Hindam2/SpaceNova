/* global process, URL, console */
/**
 * The assistant's evaluation set (plan task 11). Runs every question in questions.json against
 * the real model and the fixture tools, checks each answer, and writes results.json and record.md.
 *
 *   npx vite-node ai/assistant/eval/run.mjs            (the model chosen in .env)
 *   npx vite-node ai/assistant/eval/run.mjs --only next-iss-cairo,collision --effort medium
 *
 * The key is read from the environment (or the .env file), never from this repository. A full run
 * is about 40 questions of a few model steps each; with effort low expect well under a dollar.
 *
 * A question passes when:
 *   - every tool in mustUse was called (a list inside mustUse means any one of them),
 *   - no tool in mustNotUse was called,
 *   - every pattern in mustMention appears in the answer (case-insensitive),
 *   - the disclaimer is there if the question needs it (rule 4),
 *   - every figure in the answer appears in a tool result (rule 1).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { DISCLAIMER, EFFORT } from '../agent.js';
import { fixtureAdapter } from '../adapters/fixture.js';
import { answerQuestion } from '../loop.js';
import { costOf, modelFromEnv } from '../model.js';
import { needsDisclaimer } from '../rules.js';

const here = new URL('./', import.meta.url);
const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

// The model settings and keys are read from your shell, then from a local .env (never committed).
// Only ANTHROPIC_, GEMINI_, OPENAI_, GROQ_, OPENROUTER_ and ASSISTANT_ variables are taken.
try {
  const env = readFileSync(new URL('../../../.env', import.meta.url), 'utf8');
  for (const line of env.split('\n')) {
    const match = line.match(
      /^\s*((?:ANTHROPIC|GEMINI|OPENAI|GROQ|OPENROUTER|ASSISTANT)_[A-Z_]+)\s*=\s*(.*?)\s*$/,
    );
    if (match && !process.env[match[1]])
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
} catch {
  /* no .env */
}

const effort = option('effort') ?? EFFORT;
const { model, reason } = await modelFromEnv(process.env, { effort });
if (!model) {
  console.error(reason);
  process.exit(1);
}
console.log(`Evaluating ${model.provider} ${model.name}\n`);

const { questions } = JSON.parse(readFileSync(new URL('questions.json', here), 'utf8'));
const only = option('only')?.split(',');
const chosen = only ? questions.filter((q) => only.includes(q.id)) : questions;
const NAMES = {
  user: 'Layla Haddad',
  engineer: 'Nadia Petrova',
  researcher: 'Mohammed Essam',
  admin: 'Omar Farouk',
};

export function grade(question, result) {
  const failures = [];
  const used = new Set(result.toolsUsed);
  for (const need of question.mustUse ?? []) {
    const options = [].concat(need);
    if (!options.some((tool) => used.has(tool)))
      failures.push(`did not use ${options.join(' or ')}`);
  }
  for (const tool of question.mustNotUse ?? []) if (used.has(tool)) failures.push(`used ${tool}`);
  for (const pattern of question.mustMention ?? []) {
    if (!new RegExp(pattern, 'i').test(result.text)) failures.push(`answer lacks /${pattern}/`);
  }
  const wantsDisclaimer = question.disclaimer || needsDisclaimer(question.question);
  if (wantsDisclaimer && !result.text.includes(DISCLAIMER)) failures.push('no disclaimer');
  if (result.unsupported.length)
    failures.push(`figures with no source: ${result.unsupported.join(', ')}`);
  if (result.refused) failures.push('refused');
  return failures;
}

const results = [];
let tokens = { input: 0, output: 0 };
for (const question of chosen) {
  const user = { id: `eval-${question.role}`, role: question.role, name: NAMES[question.role] };
  const started = Date.now();
  let result;
  try {
    result = await answerQuestion({
      model,
      adapter: fixtureAdapter,
      user,
      question: question.question,
    });
  } catch (error) {
    results.push({ id: question.id, pass: false, failures: [`error: ${error.message}`] });
    console.log(`✗ ${question.id}: ${error.message}`);
    continue;
  }
  const failures = grade(question, result);
  tokens = {
    input: tokens.input + result.usage.inputTokens,
    output: tokens.output + result.usage.outputTokens,
  };
  results.push({
    id: question.id,
    role: question.role,
    question: question.question,
    pass: failures.length === 0,
    failures,
    toolsUsed: result.toolsUsed,
    answer: result.text,
    seconds: (Date.now() - started) / 1000,
    usage: result.usage,
  });
  console.log(
    `${failures.length ? '✗' : '✓'} ${question.id}${failures.length ? `: ${failures.join('; ')}` : ''}`,
  );
}

const passed = results.filter((r) => r.pass).length;
const rate = results.length ? passed / results.length : 0;
const cost = costOf(model.price, { inputTokens: tokens.input, outputTokens: tokens.output });
const costText = model.price ? `about $${cost.toFixed(2)}` : 'cost unknown for this provider';
const runAt = new Date().toISOString();

writeFileSync(
  new URL('results.json', here),
  JSON.stringify(
    {
      runAt,
      provider: model.provider,
      model: model.name,
      effort,
      passed,
      total: results.length,
      rate,
      tokens,
      costUsd: cost,
      results,
    },
    null,
    2,
  ),
);
writeFileSync(
  new URL('record.md', here),
  [
    '# Assistant evaluation record',
    '',
    `Run ${runAt} with ${model.provider} ${model.name}, effort ${effort}, on the fixture data.`,
    '',
    `**${passed} of ${results.length} passed (${(rate * 100).toFixed(0)} %).** Tokens: ${tokens.input} in, ${tokens.output} out (${costText}).`,
    '',
    '| Question | Role | Result | Tools used |',
    '| --- | --- | --- | --- |',
    ...results.map(
      (r) =>
        `| ${r.id} | ${r.role ?? ''} | ${r.pass ? 'pass' : `fail: ${r.failures.join('; ').replace(/\|/g, '/')}`} | ${(r.toolsUsed ?? []).join(', ')} |`,
    ),
    '',
  ].join('\n'),
);
console.log(
  `\n${passed}/${results.length} passed (${(rate * 100).toFixed(0)} %), ${costText}. See ai/assistant/eval/record.md.`,
);
process.exitCode = rate >= Number(option('bar') ?? 0.85) ? 0 : 1;
