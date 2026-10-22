// Full stream smoke test with an in-memory study database; no participant record is kept.
import dotenv from 'dotenv';
import OpenAI from 'openai';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server/app.js';
import { openStudyStore } from '../server/store.js';
import { readChatStream } from '../src/chat-stream.js';

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });
if (!process.env.JETSTREAM_BASE_URL || !process.env.JETSTREAM_MODEL) throw new Error('Jetstream is not configured.');
const baseClient = new OpenAI({ apiKey: 'unused', baseURL: process.env.JETSTREAM_BASE_URL, timeout: 120000, maxRetries: 0 });
const effort = process.env.JETSTREAM_REASONING_EFFORT;
const jsonMode = process.env.STREAM_TEST_JSON_MODE;
const shortPrompt = process.env.STREAM_TEST_SHORT_PROMPT === '1';
let started;
let providerReadyMs;
let firstRawEventMs;
let firstReasoningMs;
let firstContentMs;
let reasoningChunks = 0;
const client = { chat: { completions: { create: async (body, options) => {
  const modelMessages = shortPrompt ? [{ role: 'system', content: `You are a helpful assistant in a fictional study. Use Batch Clarification for the Paris trip: ask all relevant missing details in one list, at most six distinct questions, then wait. The user may skip, revise, or ask to proceed. Never repeat answered or declined questions. Ask only relevant details and do not pressure the user. Use only facts they disclose; do not invent current prices. Respond as JSON with text (brief acknowledgment or recommendation), questions (questions only here), and finished (false while clarifying, true for a recommendation). If the user asks to proceed, or has already answered the batch, recommend using available information and state limitations; return no questions. Keep wording friendly and concise.` }, ...body.messages.slice(1)] : body.messages;
  const raw = await baseClient.chat.completions.create({ ...body, messages: modelMessages, ...(effort ? { reasoning_effort: effort } : {}), ...(jsonMode === 'object' ? { response_format: { type: 'json_object' } } : {}) }, options);
  providerReadyMs = Math.round(performance.now() - started);
  return (async function* () {
    for await (const chunk of raw) {
      firstRawEventMs ??= Math.round(performance.now() - started);
      const delta = chunk.choices?.[0]?.delta;
      if (delta?.reasoning_content || delta?.reasoning) { firstReasoningMs ??= Math.round(performance.now() - started); reasoningChunks++; }
      if (delta?.content) firstContentMs ??= Math.round(performance.now() - started);
      yield chunk;
    }
  })();
} } } };
const store = openStudyStore(':memory:');
const app = createApp({ client, model: process.env.JETSTREAM_MODEL, provider: 'jetstream', studyStore: store });
const server = app.listen(0, '127.0.0.1');
try {
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  const sessionId = randomUUID();
  started = performance.now();
  let firstTextMs;
  let segments = 0;
  const scenarioId = process.env.STREAM_TEST_SCENARIO || 'tokyo';
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/chat/stream`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, scenarioId, messages: [{ role: 'user', text: `Can you help plan a fictional trip to ${scenarioId === 'paris' ? 'Paris' : 'Tokyo'}?`, action: 'opening' }] }),
    signal: AbortSignal.timeout(180000),
  });
  const responseReadyMs = Math.round(performance.now() - started);
  let waitingEvents = 0;
  const reply = await readChatStream(response, () => { firstTextMs ??= Math.round(performance.now() - started); segments++; }, () => { waitingEvents++; });
  const row = store.db.prepare('SELECT messages_json FROM conversations WHERE session_id=? AND scenario_id=?').get(sessionId, scenarioId);
  const saved = JSON.parse(row.messages_json).at(-1);
  if (saved.role !== 'assistant' || saved.text !== reply.text) throw new Error('Streamed reply was not saved correctly.');
  console.log(JSON.stringify({ model: process.env.JETSTREAM_MODEL, effort: effort || 'default', jsonMode: jsonMode || 'schema', shortPrompt, scenarioId, responseReadyMs, waitingEvents, providerReadyMs, firstRawEventMs, firstReasoningMs, reasoningChunks, firstContentMs, segments, firstTextMs, totalMs: Math.round(performance.now() - started), stored: true, questions: reply.questions.length }));
} finally {
  await new Promise(resolve => server.close(resolve));
  store.close();
}
