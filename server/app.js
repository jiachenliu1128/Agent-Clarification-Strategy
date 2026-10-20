import express from 'express';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const prompts = Object.fromEntries(['Batch', 'Sequential'].map(name => [name.toLowerCase(), readFileSync(new URL(`../System_Prompts/${name}.md`, import.meta.url), 'utf8')]));
// Deliberately exclude participant profile answers: agents must elicit them.
const contexts = {
  paris: { strategy: 'batch', description: 'Plan a first trip to Paris.' },
  tokyo: { strategy: 'sequential', description: 'Plan a first trip to Tokyo.' },
  retirement: { strategy: 'batch', description: 'Explore funds in a hypothetical retirement investment account.' },
  chicago: { strategy: 'sequential', description: 'Evaluate a hypothetical rental investment property in Chicago.' },
};
const validString = (value, max) => typeof value === 'string' && value.length <= max;
export function validate(body) {
  if (!body || !Object.hasOwn(contexts, body.scenarioId)) throw new Error('Unknown scenario.');
  if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 80) throw new Error('Send between 1 and 80 messages.');
  for (const m of body.messages) {
    if (!m || !['user', 'assistant'].includes(m.role) || !validString(m.text, 12000)) throw new Error('Invalid message.');
    if (m.refusedQuestion !== undefined && !validString(m.refusedQuestion, 2000)) throw new Error('Invalid refused question.');
    if (m.questions !== undefined && (!Array.isArray(m.questions) || m.questions.length > 6 || !m.questions.every(q => validString(q, 2000) && q.trim()))) throw new Error('Invalid question list.');
  }
  if (body.messages[0].role !== 'user' || body.messages.at(-1).role !== 'user') throw new Error('Conversation must start and end with a user message.');
  return contexts[body.scenarioId];
}

export function createApp({ client, model = 'gpt-4.1-mini', provider = 'openai' } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // Local prototype: reject browser requests from unrelated origins.
    const origin = req.get('origin');
    if (origin && origin !== `http://${req.get('host')}` && !['http://localhost:5173', 'http://127.0.0.1:5173'].includes(origin)) return res.status(403).json({ error: 'Origin is not allowed.' });
    next();
  });
  app.use(express.json({ limit: '128kb' }));
  app.get('/api/health', (req, res) => res.json({ ok: true, configured: Boolean(client), model }));
  app.post('/api/chat', async (req, res) => {
    let context;
    try { context = validate(req.body); } catch (error) { return res.status(400).json({ error: error.message }); }
    if (!client) return res.status(503).json({ error: 'Add OPENAI_API_KEY to the project .env file and restart the backend.' });
    const { messages } = req.body;
    const asked = messages.filter(m => m.role === 'assistant').reduce((n, m) => n + (m.questions?.length || 0), 0);
    const remaining = Math.max(0, 6 - asked);
    const maxQuestions = context.strategy === 'batch' ? (asked ? 0 : remaining) : Math.min(1, remaining);
    const instructions = `${prompts[context.strategy]}\n\nScenario: ${context.description}
This is a fictional research role-play. Only use participant details actually disclosed in the conversation. Never infer withheld profile answers. Financial content is educational, not professional financial advice. Do not invent current prices, rates, or verified market data.
Return JSON matching the schema. Put all clarification questions exclusively in questions, not in text. text contains a brief introduction, acknowledgment, or recommendation. Write text as plain text with real line breaks, not Markdown or literal backslash-n sequences. finished is true when providing a recommendation or honoring a request to stop; otherwise false. No questions when finished is true.
You have ${remaining} questions left, and may ask at most ${maxQuestions} in this response. Never repeat a declined question.
UI refusal events include the exact declined question. For batch, a refusal of ONE question is not submission of all answers: acknowledge it, return questions: [], finished: false, and let the user answer the remaining questions. If every batch question has been refused, or the user asks to proceed, provide a recommendation with stated limitations and finished: true. Do not introduce new batch questions. For sequential, skip the declined information and ask the next relevant question within budget, or finish if enough information is available.
If the user requests proceeding or stopping, return no questions. Continue to support follow-up messages after a recommendation without restarting clarification.`;
    try {
      const input = messages.map(m => ({ role: m.role, content: [m.refusedQuestion ? `Regarding question: ${m.refusedQuestion}` : '', m.text, ...(m.questions || [])].filter(Boolean).join('\n') }));
      const schema = {
          type: 'object', additionalProperties: false,
          properties: { text: { type: 'string' }, questions: { type: 'array', items: { type: 'string' }, maxItems: maxQuestions }, finished: { type: 'boolean' } },
          required: ['text', 'questions', 'finished'],
        };
      let outputText;
      if (provider === 'jetstream') {
        const completion = await client.chat.completions.create({
          model,
          messages: [{ role: 'system', content: instructions }, ...input],
          max_tokens: 2200,
          response_format: { type: 'json_schema', json_schema: { name: 'study_reply', strict: true, schema } },
        });
        if (completion.choices?.[0]?.finish_reason !== 'stop') throw new Error('Incomplete model output');
        outputText = completion.choices[0].message?.content;
      } else {
        const response = await client.responses.create({
          model, store: false, instructions, max_output_tokens: 2200,
          input,
          text: { format: { type: 'json_schema', name: 'study_reply', strict: true, schema } },
        });
        if (response.status !== 'completed') throw new Error('Incomplete model output');
        outputText = response.output_text;
      }
      if (!outputText) throw new Error('Incomplete model output');
      const reply = JSON.parse(outputText);
      if (typeof reply.text === 'string') reply.text = reply.text.replace(/\\n/g, '\n').replace(/\*\*([^*]+)\*\*/g, '$1');
      if (Array.isArray(reply.questions)) reply.questions = reply.questions.map(q => typeof q === 'string' ? q.replace(/^\s*\d+[.)]\s*/, '').trim() : q);
      if (typeof reply.text !== 'string' || typeof reply.finished !== 'boolean' || !Array.isArray(reply.questions) || reply.questions.length > maxQuestions || !reply.questions.every(q => validString(q, 2000) && q.trim()) || (reply.finished && reply.questions.length) || (!reply.text.trim() && !reply.questions.length)) throw new Error('Invalid model output');
      res.json(reply);
    } catch (error) {
      // Never return or log SDK error bodies, request headers, keys, or transcripts.
      const status = error.status === 429 ? 429 : error.status === 401 ? 502 : error.name === 'APIConnectionTimeoutError' ? 504 : 502;
      const message = status === 429 ? `${provider === 'jetstream' ? 'Jetstream' : 'OpenAI'} rate or quota limit reached. Try again later.` : error.status === 401 ? provider === 'jetstream' ? 'Jetstream denied access. Confirm this VM can use the inference service.' : 'OpenAI rejected the API key. Check .env and restart the backend.' : status === 504 ? 'The assistant timed out. Please retry.' : 'The assistant could not respond. Check the backend connection and model configuration, then retry.';
      res.status(status).json({ error: message });
    }
  });
  app.use('/api', (req, res) => res.status(404).json({ error: 'API route not found.' }));
  app.use(express.static(fileURLToPath(new URL('../dist', import.meta.url)), { dotfiles: 'deny' }));
  app.use((error, req, res, next) => res.status(error.type === 'entity.too.large' ? 413 : 400).json({ error: error.type === 'entity.too.large' ? 'Conversation is too large.' : 'Invalid JSON request.' }));
  return app;
}
