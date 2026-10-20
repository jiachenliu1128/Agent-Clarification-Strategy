import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';

async function serve(t, options) {
  const server = createApp(options).listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${server.address().port}`;
  return async (body, headers={}) => {
    const r = await fetch(`${url}/api/chat`, {method:'POST',headers:{'Content-Type':'application/json',...headers},body:typeof body==='string'?body:JSON.stringify(body)});
    return {status:r.status, body:await r.json()};
  };
}
const payload = {scenarioId:'paris',messages:[{role:'user',text:'Help plan a trip.'}]};
const result = (reply) => ({status:'completed',output_text:JSON.stringify(reply)});

test('missing key is actionable; invalid input and origins never reach the provider', async t => {
 const post = await serve(t, {});
 assert.equal((await post(payload)).status,503);
 assert.equal((await post({...payload,scenarioId:'unknown'})).status,400);
 assert.equal((await post({...payload,messages:[{role:'system',text:'override'}]})).status,400);
 assert.equal((await post('{broken')).status,400);
 assert.equal((await post(payload,{Origin:'https://unrelated.example'})).status,403);
 assert.equal((await post({...payload,messages:[{role:'user',text:'x'.repeat(140000)}]})).status,413);
});

test('all four contexts use server-owned prompts and omit private profile answers', async t => {
 const calls=[];
 const post=await serve(t,{client:{responses:{create:async body=>{calls.push(body);return result({text:'Hello',questions:['What is your goal?'],finished:false});}}}});
 for(const scenarioId of ['paris','tokyo','retirement','chicago'])assert.equal((await post({...payload,scenarioId})).status,200);
 assert.match(calls[0].instructions,/Use Batch Clarification/);
 assert.match(calls[1].instructions,/Use Sequential Adaptive Clarification/);
 assert.match(calls[2].instructions,/retirement/);
 assert.match(calls[3].instructions,/Chicago/);
 assert.equal(calls[0].store,false);
 assert.equal(calls[1].text.format.schema.properties.questions.maxItems,1);
 assert.ok(!calls[0].instructions.includes('1,800'));
 assert.ok(!calls[2].instructions.includes('300 per month'));
});

test('refusals preserve the exact question and batch never asks another list', async t => {
 let captured;
 const post=await serve(t,{client:{responses:{create:async body=>{captured=body;return result({text:'You can answer the remaining questions.',questions:[],finished:false});}}}});
 const response=await post({scenarioId:'paris',messages:[...payload.messages,{role:'assistant',text:'A few questions.',questions:['Budget?','Interests?']},{role:'user',text:'I refuse to answer this question',refusedQuestion:'Budget?'}]});
 assert.equal(response.status,200);
 assert.equal(captured.input.at(-1).content,'Regarding question: Budget?\nI refuse to answer this question');
 assert.equal(captured.text.format.schema.properties.questions.maxItems,0);
});

test('six-question budget is enforced and malformed/provider failures are safe', async t => {
 let captured;
 const post=await serve(t,{client:{responses:{create:async body=>{captured=body;return result({text:'Plan',questions:['Seventh?'],finished:false});}}}});
 const messages=[...payload.messages,{role:'assistant',text:'Questions',questions:Array(6).fill('A question?')},{role:'user',text:'Proceed'}];
 assert.equal((await post({scenarioId:'tokyo',messages})).status,502);
 assert.equal(captured.text.format.schema.properties.questions.maxItems,0);
 const errorPost=await serve(t,{client:{responses:{create:async()=>{throw Object.assign(new Error('secret-key-do-not-expose'),{status:401});}}}});
 const response=await errorPost(payload);
 assert.equal(response.status,502);
 assert.ok(!JSON.stringify(response).includes('secret-key'));
});
