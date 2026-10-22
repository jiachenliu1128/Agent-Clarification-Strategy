// Measures Jetstream's first stream event without saving study data or response text.
import 'dotenv/config';
import OpenAI from 'openai';

if (!process.env.JETSTREAM_BASE_URL || !process.env.JETSTREAM_MODEL) {
  throw new Error('JETSTREAM_BASE_URL and JETSTREAM_MODEL are required.');
}

const client = new OpenAI({
  apiKey: 'unused',
  baseURL: process.env.JETSTREAM_BASE_URL,
  timeout: 120000,
  maxRetries: 0,
});
const started = performance.now();
const streaming = !process.argv.includes('--no-stream');
const completion = await client.chat.completions.create({
  model: process.env.JETSTREAM_MODEL,
  messages: [{ role: 'user', content: 'Reply in one short sentence: Hello from the model.' }],
  max_tokens: 100,
  ...(!process.argv.includes('--default-effort') ? { reasoning_effort: 'low' } : {}),
  stream: streaming,
});
const responseReadyMs = Math.round(performance.now() - started);
if (!streaming) {
  console.log(JSON.stringify({ responseReadyMs, totalMs: responseReadyMs, finishReason: completion.choices?.[0]?.finish_reason, contentLength: completion.choices?.[0]?.message?.content?.length ?? 0 }));
  process.exit(0);
}
let firstEventMs;
let firstReasoningMs;
let firstTextMs;
let events = 0;
let textChunks = 0;
let finishReason;
for await (const chunk of completion) {
  const elapsed = Math.round(performance.now() - started);
  firstEventMs ??= elapsed;
  events++;
  const delta = chunk.choices?.[0]?.delta;
  if (delta?.reasoning_content || delta?.reasoning) firstReasoningMs ??= elapsed;
  if (delta?.content) { firstTextMs ??= elapsed; textChunks++; }
  finishReason = chunk.choices?.[0]?.finish_reason || finishReason;
}
console.log(JSON.stringify({ responseReadyMs, firstEventMs, firstReasoningMs, firstTextMs, totalMs: Math.round(performance.now() - started), events, textChunks, finishReason }));
