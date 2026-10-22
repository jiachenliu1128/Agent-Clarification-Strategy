import dotenv from 'dotenv';
import OpenAI from 'openai';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore, databasePath as resultsDatabasePath } from './storage.js';
import { createApp } from './app.js';
import { openStudyStore } from './store.js';

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });
const apiKey = process.env.OPENAI_API_KEY?.trim();
const jetstreamBaseURL = process.env.JETSTREAM_BASE_URL?.trim();
const jetstreamModel = process.env.JETSTREAM_MODEL?.trim();
const reasoningEffort = process.env.JETSTREAM_REASONING_EFFORT?.trim();
if (Boolean(jetstreamBaseURL) !== Boolean(jetstreamModel)) throw new Error('Set both JETSTREAM_BASE_URL and JETSTREAM_MODEL.');
if (reasoningEffort && !['low', 'medium', 'high'].includes(reasoningEffort)) throw new Error('JETSTREAM_REASONING_EFFORT must be low, medium, or high.');
const provider = jetstreamBaseURL ? 'jetstream' : 'openai';
const client = jetstreamBaseURL
  ? new OpenAI({ apiKey: 'unused', baseURL: jetstreamBaseURL, timeout: 120000, maxRetries: 0 })
  : apiKey ? new OpenAI({ apiKey, timeout: 120000, maxRetries: 0 }) : null;
const port = Number(process.env.PORT || 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.');
const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const databasePath = resolve(projectRoot, process.env.DATABASE_PATH || 'data/clarity.sqlite');
const store = openStore();
const studyStore = openStudyStore(databasePath);
const app = createApp({ client, model: jetstreamModel || process.env.OPENAI_MODEL || 'gpt-4.1-mini', provider, reasoningEffort, store, studyStore, publicOrigin: process.env.PUBLIC_ORIGIN });
app.listen(port, '127.0.0.1', () => {
  console.log(`Clarity backend: http://127.0.0.1:${port}`);
  console.log(`Submitted results database: ${resultsDatabasePath}`);
  console.log(`Conversation database: ${databasePath}`);
  console.log(jetstreamBaseURL ? 'Jetstream configured.' : client ? 'OpenAI key configured.' : 'OPENAI_API_KEY missing: add it to .env and restart.');
});
