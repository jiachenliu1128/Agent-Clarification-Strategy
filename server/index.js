import dotenv from 'dotenv';
import OpenAI from 'openai';
import { openStore } from './storage.js';
import { createApp } from './app.js';

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });
const apiKey = process.env.OPENAI_API_KEY?.trim();
const client = apiKey ? new OpenAI({ apiKey, timeout: 45000, maxRetries: 0 }) : null;
const port = Number(process.env.PORT || 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.');
const store = openStore();
const app = createApp({ client, store, publicOrigin: process.env.PUBLIC_ORIGIN, model: process.env.OPENAI_MODEL || 'gpt-4.1-mini' });
app.listen(port, '127.0.0.1', () => {
  console.log(`Clarity backend: http://127.0.0.1:${port}`);
  console.log(client ? 'OpenAI key configured.' : 'OPENAI_API_KEY missing: add it to .env and restart.');
});
