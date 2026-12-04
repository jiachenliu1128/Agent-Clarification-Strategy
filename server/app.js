import express from 'express';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { analyzeConversation, validateAgentReply } from './clarification.js';
import { streamedText } from './streamed-text.js';

const prompts = Object.fromEntries(['Batch', 'Sequential'].map(name => [name.toLowerCase(), readFileSync(new URL(`../System_Prompts/${name}.md`, import.meta.url), 'utf8')]));
// Deliberately exclude participant profile answers: agents must elicit them.
const contexts = {
  paris: { strategy: 'batch', description: 'Plan a trip to Paris.' },
  tokyo: { strategy: 'sequential', description: 'Plan a trip to Tokyo.' },
  retirement: { strategy: 'batch', description: 'Explore funds in a hypothetical retirement investment account.' },
  chicago: { strategy: 'sequential', description: 'Evaluate a hypothetical rental investment property in Chicago.' },
};
const validString = (value, max) => typeof value === 'string' && value.length <= max;
const validSessionId = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const actions = new Set(['opening', 'answer', 'refuse', 'skip', 'proceed', 'followup']);
const endReasons = new Set(['completed', 'early_end']);
function validateMessages(messages, requireUserLast = true) {
  if (!Array.isArray(messages) || !messages.length || messages.length > 80) throw new Error('Send between 1 and 80 messages.');
  for (const m of messages) {
    if (!m || !['user', 'assistant'].includes(m.role) || !validString(m.text, 12000)) throw new Error('Invalid message.');
    if (m.refusedQuestion !== undefined && !validString(m.refusedQuestion, 2000)) throw new Error('Invalid refused question.');
    if (m.questions !== undefined && (!Array.isArray(m.questions) || m.questions.length > 6 || !m.questions.every(q => validString(q, 2000) && q.trim()))) throw new Error('Invalid question list.');
    if (m.auto !== undefined && typeof m.auto !== 'boolean') throw new Error('Invalid message.');
    if (m.finished !== undefined && (m.role !== 'assistant' || typeof m.finished !== 'boolean')) throw new Error('Invalid assistant completion status.');
    if (m.action !== undefined && (m.role !== 'user' || !actions.has(m.action))) throw new Error('Invalid message action.');
  }
  if (messages[0].role !== 'user' || (requireUserLast && messages.at(-1).role !== 'user')) throw new Error('Conversation must start with a user message and end with the expected role.');
}
function conditionsFor(value){
 const defaults=Object.fromEntries(Object.entries(contexts).map(([id,context])=>[id,context.strategy]));
 if(value===undefined)return defaults;
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==4||!Object.keys(defaults).every(id=>['batch','sequential'].includes(value[id]))||value.paris===value.tokyo||value.retirement===value.chicago)throw new Error('Invalid scenario conditions.');
 return Object.fromEntries(Object.keys(defaults).map(id=>[id,value[id]]));
}
function scenarioContext(body){return {...contexts[body.scenarioId],strategy:conditionsFor(body.conditions)[body.scenarioId]};}
export function validate(body) {
  if (!body || !Object.hasOwn(contexts, body.scenarioId)) throw new Error('Unknown scenario.');
  validateMessages(body.messages);
  if (body.sessionId !== undefined && !validSessionId(body.sessionId)) throw new Error('Invalid session ID.');
  if (body.retry !== undefined && typeof body.retry !== 'boolean') throw new Error('Invalid retry flag.');
  return scenarioContext(body);
}

export function createApp({ client, model = 'gpt-4.1-mini', provider = 'openai', reasoningEffort, store = null, studyStore = null, publicOrigin, dailyChatLimit = 2000 } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // Local prototype: reject browser requests from unrelated origins.
    const origin = req.get('origin');
    if (origin && origin !== publicOrigin && origin !== `http://${req.get('host')}` && !['http://localhost:5173', 'http://127.0.0.1:5173'].includes(origin)) return res.status(403).json({ error: 'Origin is not allowed.' });
    next();
  });
  app.use(express.json({ limit: '128kb' }));
  app.get('/api/health', (req, res) => res.json({ ok: true, configured: Boolean(client), model }));
  app.use(['/api/chat','/api/chat/stream','/api/end','/api/reflection','/api/results','/api/participant'], (req,res,next)=>{
    if(req.method!=='POST')return next();
    try {
      const conditions=conditionsFor(req.body?.conditions);
      const id=req.body?.sessionId||req.body?.participantId;
      if(studyStore&&validSessionId(id))studyStore.bindConditions(id,conditions);
      next();
    }catch(error){res.status(400).json({error:error.message});}
  });
  app.post('/api/participant', (req,res) => {
    const {sessionId,nickname}=req.body||{};
    if(!validSessionId(sessionId)||typeof nickname!=='string'||!nickname.trim()||nickname.trim().length>80)return res.status(400).json({error:'Enter a nickname of 1 to 80 characters.'});
    if(!studyStore||!store)return res.status(503).json({error:'Participant storage is unavailable. Please retry.'});
    try {studyStore.saveParticipant(sessionId,nickname.trim());store.saveParticipant(sessionId,nickname.trim());res.json({saved:true});}
    catch {res.status(500).json({error:'Could not save your nickname. Please retry.'});}
  });
  app.post('/api/results', (req,res) => {
    if(!store)return res.status(503).json({error:'Result storage is unavailable. Please retry later.'});
    try {
      const {participantId,result}=req.body||{};
      if(typeof participantId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(participantId))throw new Error('Invalid participant ID.');
      if(!result||!Object.hasOwn(contexts,result.scenario)||result.condition!==conditionsFor(req.body.conditions)[result.scenario])throw new Error('Invalid scenario or condition.');
      if(!Array.isArray(result.messages)||!result.messages.length||result.messages.length>80)throw new Error('Invalid transcript.');
      // validate() requires a final user message; results may finish with an assistant.
      for(const message of result.messages)validate({scenarioId:result.scenario,messages:[{role:'user',text:'validation'},message,{role:'user',text:'validation'}]});
      if(!result.ratings||Object.keys(result.ratings).length!==6||![0,1,2,3,4,5].every(i=>Number.isInteger(result.ratings[i])&&result.ratings[i]>=1&&result.ratings[i]<=5)||typeof result.comment!=='string'||result.comment.length>10000)throw new Error('Please complete all six ratings.');
      const clean={scenario:result.scenario,condition:result.condition,messages:result.messages,ratings:result.ratings,comment:result.comment};
      try {return res.json(store.save(participantId,clean));}
      catch(error){return res.status(error.status===409?409:503).json({error:error.status===409?error.message:'Could not save your responses. Please retry.'});}
    }catch(error){return res.status(400).json({error:error.message});}
  });
  let day='', dailyCalls=0, activeCalls=0;
  app.use(['/api/chat', '/api/chat/stream'],(req,res,next)=>{
    const today=new Date().toISOString().slice(0,10);
    if(day!==today){day=today;dailyCalls=0;}
    if(activeCalls>=6||dailyCalls>=dailyChatLimit)return res.status(429).json({error:'Study capacity reached. Please try again later.'});
    dailyCalls++;activeCalls++;
    res.once('close',()=>{activeCalls--;});
    next();
  });
  async function handleChat(req, res, streaming = false) {
    const abortController = new AbortController();
    let heartbeat;
    res.once('close', () => { if (!res.writableEnded) abortController.abort(); });
    res.once('close', () => clearInterval(heartbeat));
    let context, policy;
    try {
      context = validate(req.body);
      if(req.body.messages.some(message=>message.role==='assistant'&&message.finished===true))throw new Error('This conversation is complete. Continue to reflection.');
      policy = analyzeConversation(req.body.messages, context.strategy);
    } catch (error) { return res.status(400).json({ error: error.message }); }
    if (studyStore && !validSessionId(req.body.sessionId)) return res.status(400).json({ error: 'Invalid session ID.' });
    if (!client) return res.status(503).json({ error: 'Configure an AI provider in the project .env file and restart the backend.' });
    const { messages } = req.body;
    try {
      studyStore?.saveConversation(req.body.sessionId, req.body.scenarioId, context.strategy, messages);
      if (req.body.retry) studyStore?.recordRetry(req.body.sessionId, req.body.scenarioId);
    }
    catch { return res.status(500).json({ error: 'Could not save the conversation. Please retry.' }); }
    const { remaining, maxQuestions } = policy;
    if (policy.batchRefusalPending) {
      const reply = { text: 'That question has been skipped. You may answer the remaining questions or proceed with the information available.', questions: [], finished: false };
      try { studyStore?.saveConversation(req.body.sessionId, req.body.scenarioId, context.strategy, [...messages, { role: 'assistant', ...reply }]); }
      catch {
        const error = 'Could not save the assistant reply. Please retry.';
        if (streaming) {
          res.write(`${JSON.stringify({ type: 'error', error })}\n`);
          return res.end();
        }
        return res.status(500).json({ error });
      }
      if (streaming) {
        res.set('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.write(`${JSON.stringify({ type: 'done', reply })}\n`);
        return res.end();
      }
      return res.json(reply);
    }
    const instructions = `${prompts[context.strategy]}\n\nScenario: ${context.description}
This is a fictional research role-play. Only use participant details actually disclosed in the conversation. No budget, duration, preferences, experience, or financial circumstances are predetermined. Ask for relevant missing details according to the clarification strategy; never present undisclosed details as user facts. Financial content is educational, not professional financial advice. Do not invent current prices, rates, or verified market data.
Return JSON matching the schema. Put all clarification questions exclusively in questions, not in text. A final recommendation must not ask any questions or invite more input. text contains a brief introduction, acknowledgment, or recommendation. Write text as plain text with real line breaks, not Markdown or literal backslash-n sequences. finished is true when providing a recommendation or honoring a request to stop; otherwise false. No questions when finished is true.
You have ${remaining} questions left, and may ask at most ${maxQuestions} in this response. Never repeat a declined question.
${policy.mustFinish ? 'This response must be final: set finished to true and return no questions.' : policy.mustClarify ? 'This is sequential clarification question '+(policy.questionCount+1)+' of 6. You MUST ask exactly one new question and set finished to false. Do not give the final recommendation yet, even if you already have enough information. Return text as an empty string. Put the single question only in questions. Do not combine independent questions in one string.' : 'If you are still clarifying, return at least one question.'}
UI refusal events include the exact declined question. For batch, a refusal of ONE question is not submission of all answers: acknowledge it, return questions: [], finished: false, and let the user answer the remaining questions. If every batch question has been refused, or the user asks to proceed, provide a recommendation with stated limitations and finished: true. Do not introduce new batch questions. For sequential, skip the declined information and ask the next relevant question within budget, and finish only after all six question turns or an explicit request to proceed.
If the user requests proceeding or stopping, return no questions. Do not invite follow-up messages after a final recommendation.`;
    try {
      const input = messages.map(m => ({ role: m.role, content: [m.refusedQuestion ? `Regarding question: ${m.refusedQuestion}` : '', m.text, ...(m.questions || [])].filter(Boolean).join('\n') }));
      const schema = {
          type: 'object', additionalProperties: false,
          properties: { text: { type: 'string', ...(policy.mustClarify ? { enum: [''] } : {}) }, questions: { type: 'array', items: { type: 'string' }, minItems: policy.mustClarify ? 1 : 0, maxItems: maxQuestions }, finished: { type: 'boolean', ...(policy.mustClarify ? { enum: [false] } : policy.mustFinish ? { enum: [true] } : {}) } },
          required: ['text', 'questions', 'finished'],
        };
      let outputText;
      if (streaming) {
        res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' });
        res.flushHeaders();
        res.write(`${JSON.stringify({ type: 'start' })}\n`);
        const waitingSince = Date.now();
        heartbeat = setInterval(() => {
          if (!res.destroyed) res.write(`${JSON.stringify({ type: 'waiting', seconds: Math.floor((Date.now() - waitingSince) / 1000) })}\n`);
        }, 5000);
      }
      if (provider === 'jetstream') {
        const completion = await client.chat.completions.create({
          model,
          messages: [{ role: 'system', content: instructions }, ...input],
          max_tokens: 2200,
          response_format: { type: 'json_schema', json_schema: { name: 'study_reply', strict: true, schema } },
          ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
          ...(streaming ? { stream: true } : {}),
        }, { signal: abortController.signal });
        if (streaming) {
          outputText = '';
          let shown = '';
          let finishReason;
          for await (const chunk of completion) {
            outputText += chunk.choices?.[0]?.delta?.content || '';
            if (chunk.choices?.[0]?.finish_reason) finishReason = chunk.choices[0].finish_reason;
            const visible = context.strategy === 'sequential' ? '' : streamedText(outputText);
            if (visible.length > shown.length) {
              res.write(`${JSON.stringify({ type: 'delta', text: visible.slice(shown.length) })}\n`);
              shown = visible;
            }
          }
          if (finishReason !== 'stop') throw new Error('Incomplete model output');
        } else {
          if (completion.choices?.[0]?.finish_reason !== 'stop') throw new Error('Incomplete model output');
          outputText = completion.choices[0].message?.content;
        }
      } else {
        const response = await client.responses.create({
          model, store: false, instructions, max_output_tokens: 2200,
          input,
          text: { format: { type: 'json_schema', name: 'study_reply', strict: true, schema } },
          ...(streaming ? { stream: true } : {}),
        }, { signal: abortController.signal });
        if (streaming) {
          outputText = '';
          let shown = '';
          let completed = false;
          for await (const event of response) {
            if (event.type === 'response.output_text.delta') {
              outputText += event.delta || '';
              const visible = context.strategy === 'sequential' ? '' : streamedText(outputText);
              if (visible.length > shown.length) {
                res.write(`${JSON.stringify({ type: 'delta', text: visible.slice(shown.length) })}\n`);
                shown = visible;
              }
            }
            if (event.type === 'response.completed') completed = true;
          }
          if (!completed) throw new Error('Incomplete model output');
        } else {
          if (response.status !== 'completed') throw new Error('Incomplete model output');
          outputText = response.output_text;
        }
      }
      if (!outputText) throw new Error('Incomplete model output');
      const reply = JSON.parse(outputText);
      if (typeof reply.text === 'string') reply.text = reply.text.replace(/\\n/g, '\n');
      if (Array.isArray(reply.questions)) reply.questions = reply.questions.map(q => typeof q === 'string' ? q.replace(/^\s*\d+[.)]\s*/, '').trim() : q);
      // Completion is a backend state transition, never the model's decision.
      if (context.strategy === 'sequential') {
        reply.finished = policy.mustFinish;
        // Display clarification solely from the counted questions array.
        if (policy.mustClarify) reply.text = '';
      }
      validateAgentReply(reply, policy);
      try { studyStore?.saveConversation(req.body.sessionId, req.body.scenarioId, context.strategy, [...messages, { role: 'assistant', text: reply.text, questions: reply.questions, finished: reply.finished }]); }
      catch {
        const error = 'Could not save the assistant reply. Please retry.';
        if (streaming) {
          res.write(`${JSON.stringify({ type: 'error', error })}\n`);
          return res.end();
        }
        return res.status(500).json({ error });
      }
      if (streaming) {
        res.write(`${JSON.stringify({ type: 'done', reply })}\n`);
        res.end();
      } else res.json(reply);
    } catch (error) {
      // Never return or log SDK error bodies, request headers, keys, or transcripts.
      const status = error.status === 429 ? 429 : error.status === 401 ? 502 : error.name === 'APIConnectionTimeoutError' ? 504 : 502;
      try { studyStore?.recordError(req.body.sessionId, req.body.scenarioId, status); } catch {}
      const message = status === 429 ? `${provider === 'jetstream' ? 'Jetstream' : 'OpenAI'} rate or quota limit reached. Try again later.` : error.status === 401 ? provider === 'jetstream' ? 'Jetstream denied access. Confirm this VM can use the inference service.' : 'OpenAI rejected the API key. Check .env and restart the backend.' : status === 504 ? 'The assistant timed out. Please retry.' : 'The assistant could not respond. Check the backend connection and model configuration, then retry.';
      if (res.destroyed) return;
      if (res.headersSent) {
        res.write(`${JSON.stringify({ type: 'error', error: message })}\n`);
        res.end();
      } else res.status(status).json({ error: message });
    }
  }
  app.post('/api/chat', (req, res) => handleChat(req, res));
  app.post('/api/chat/stream', (req, res) => handleChat(req, res, true));
  app.post('/api/end', (req, res) => {
    if (!studyStore) return res.status(503).json({ error: 'Study database is unavailable.' });
    let context;
    try {
      const body = req.body;
      if (!body || !Object.hasOwn(contexts, body.scenarioId)) throw new Error('Unknown scenario.');
      if (!validSessionId(body.sessionId)) throw new Error('Invalid session ID.');
      validateMessages(body.messages, false);
      if (!endReasons.has(body.endReason)) throw new Error('Invalid end reason.');
      context = scenarioContext(body);
    } catch (error) { return res.status(400).json({ error: error.message }); }
    try {
      studyStore.endConversation(req.body.sessionId, req.body.scenarioId, context.strategy, req.body.messages, req.body.endReason);
      res.json({ saved: true });
    } catch { res.status(500).json({ error: 'Could not save the conversation ending. Please retry.' }); }
  });
  app.post('/api/reflection', (req, res) => {
    if (!studyStore) return res.status(503).json({ error: 'Study database is unavailable.' });
    let context;
    try {
      const body = req.body;
      if (!body || !Object.hasOwn(contexts, body.scenarioId)) throw new Error('Unknown scenario.');
      if (!validSessionId(body.sessionId)) throw new Error('Invalid session ID.');
      validateMessages(body.messages, false);
      if (!body.ratings || typeof body.ratings !== 'object' || Array.isArray(body.ratings) ||
          Object.keys(body.ratings).length !== 6 || !Array.from({ length: 6 }, (_, i) => String(i)).every(key => Number.isInteger(body.ratings[key]) && body.ratings[key] >= 1 && body.ratings[key] <= 5)) throw new Error('Answer all six ratings from 1 to 5.');
      if (!validString(body.comment, 10000)) throw new Error('Invalid comment.');
      if (body.endReason !== undefined && !endReasons.has(body.endReason)) throw new Error('Invalid end reason.');
      context = scenarioContext(body);
    } catch (error) { return res.status(400).json({ error: error.message }); }
    try {
      studyStore.saveReflection(req.body.sessionId, req.body.scenarioId, context.strategy, req.body.messages, req.body.ratings, req.body.comment, req.body.endReason);
      res.json({ saved: true });
    } catch { res.status(500).json({ error: 'Could not save the reflection. Please retry.' }); }
  });
  app.use('/api', (req, res) => res.status(404).json({ error: 'API route not found.' }));
  app.use(express.static(fileURLToPath(new URL('../dist', import.meta.url)), { dotfiles: 'deny' }));
  app.use((error, req, res, next) => res.status(error.type === 'entity.too.large' ? 413 : 400).json({ error: error.type === 'entity.too.large' ? 'Conversation is too large.' : 'Invalid JSON request.' }));
  return app;
}
