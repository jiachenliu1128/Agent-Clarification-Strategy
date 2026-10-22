// Manual VM smoke test. Sends one short request to Jetstream without study data.
import 'dotenv/config';
import OpenAI from 'openai';

if (!process.env.JETSTREAM_BASE_URL || !process.env.JETSTREAM_MODEL) {
  throw new Error('Set JETSTREAM_BASE_URL and JETSTREAM_MODEL in .env first.');
}

const client = new OpenAI({
  apiKey: 'unused',
  baseURL: process.env.JETSTREAM_BASE_URL,
  timeout: 120000,
  maxRetries: 0,
});
const started = performance.now();
const effort = process.env.JETSTREAM_REASONING_EFFORT;
const response = await client.chat.completions.create({
  model: process.env.JETSTREAM_MODEL,
  messages: [{ role: 'user', content: 'Reply with JSON only: {"text":"Hello from the stream.","questions":[],"finished":true}' }],
  max_tokens: 100,
  response_format: {
    type: 'json_schema',
    json_schema: {
      name: 'study_reply', strict: true,
      schema: {
        type: 'object', additionalProperties: false,
        properties: { text: { type: 'string' }, questions: { type: 'array', items: { type: 'string' } }, finished: { type: 'boolean' } },
        required: ['text', 'questions', 'finished'],
      },
    },
  },
  stream: true,
  ...(effort ? { reasoning_effort: effort } : {}),
});
const responseReadyMs = Math.round(performance.now() - started);
let chunks = 0;
let events = 0;
let reasoningChunks = 0;
let firstEventMs;
let firstReasoningMs;
let firstMs;
let output = '';
let finishReason;
for await (const chunk of response) {
  firstEventMs ??= Math.round(performance.now() - started);
  events++;
  const reasoning = chunk.choices?.[0]?.delta?.reasoning_content || chunk.choices?.[0]?.delta?.reasoning;
  if (reasoning) {
    firstReasoningMs ??= Math.round(performance.now() - started);
    reasoningChunks++;
  }
  const text = chunk.choices?.[0]?.delta?.content;
  if (text) {
    firstMs ??= Math.round(performance.now() - started);
    chunks++;
    output += text;
  }
  finishReason = chunk.choices?.[0]?.finish_reason || finishReason;
}
const parsed = JSON.parse(output);
if (finishReason !== 'stop' || typeof parsed.text !== 'string' || !Array.isArray(parsed.questions) || typeof parsed.finished !== 'boolean') {
  throw new Error('Jetstream did not return a complete study-shaped stream.');
}
console.log(JSON.stringify({ model: process.env.JETSTREAM_MODEL, effort: effort || 'default', responseReadyMs, firstEventMs, firstReasoningMs, reasoningChunks, events, chunks, firstTextMs: firstMs, totalMs: Math.round(performance.now() - started), finishReason }));
