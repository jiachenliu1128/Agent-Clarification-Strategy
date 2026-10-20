import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../server/app.js';
import { openStudyStore } from '../../server/store.js';

async function serve(t, options) {
  const server = createApp(options).listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = async (body, headers={}) => {
    const r = await fetch(`${url}/api/chat`, {method:'POST',headers:{'Content-Type':'application/json',...headers},body:typeof body==='string'?body:JSON.stringify(body)});
    return {status:r.status, body:await r.json()};
  };
  post.reflection = async body => {
    const r = await fetch(`${url}/api/reflection`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {status:r.status, body:await r.json()};
  };
  return post;
}
const payload = {scenarioId:'paris',messages:[{role:'user',text:'Help plan a trip.'}]};
const result = (reply) => ({status:'completed',output_text:JSON.stringify(reply)});
const sessionId = '11111111-1111-4111-8111-111111111111';

test('SQLite saves each chat turn and all six ratings, including an early reflection', async t => {
 const store=openStudyStore(':memory:');t.after(()=>store.close());
 const reply={text:'What matters most?',questions:['What is your budget?'],finished:false};
 const post=await serve(t,{store,client:{responses:{create:async()=>result(reply)}}});
 const body={...payload,sessionId};
 assert.equal((await post(body)).status,200);
 const row=store.db.prepare('SELECT strategy, messages_json FROM conversations WHERE session_id = ? AND scenario_id = ?').get(sessionId,'paris');
 assert.equal(row.strategy,'batch');
 assert.deepEqual(JSON.parse(row.messages_json),[...body.messages,{role:'assistant',...reply,finished:undefined}].map(({finished,...m})=>m));
 const ratings=Object.fromEntries(Array.from({length:6},(_,i)=>[i,4]));
 assert.equal((await post.reflection({...body,messages:JSON.parse(row.messages_json),ratings,comment:'Helpful.'})).status,200);
 const survey=store.db.prepare('SELECT ratings_json, comment FROM reflections WHERE session_id = ? AND scenario_id = ?').get(sessionId,'paris');
 assert.deepEqual(JSON.parse(survey.ratings_json),ratings);assert.equal(survey.comment,'Helpful.');
 assert.equal((await post.reflection({...body,ratings:{0:4},comment:'No'})).status,400);
 assert.equal((await post({...body,sessionId:'bad'})).status,400);
 assert.equal(store.db.prepare('SELECT COUNT(*) AS count FROM reflections').get().count,1);
});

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

test('Jetstream sends the same study contract through chat completions', async t => {
 let call;
 const post=await serve(t,{
  provider:'jetstream',model:'gpt-oss-120b',
  client:{chat:{completions:{create:async body=>{call=body;return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({text:'I can help.\\n**Please answer:**',questions:['1. How many days?'],finished:false})}}]};}}}},
 });
 const response=await post(payload);
 assert.equal(response.status,200);
 assert.deepEqual(response.body,{text:'I can help.\nPlease answer:',questions:['How many days?'],finished:false});
 assert.equal(call.model,'gpt-oss-120b');
 assert.match(call.messages[0].content,/Use Batch Clarification/);
 assert.deepEqual(call.messages.slice(1),[{role:'user',content:'Help plan a trip.'}]);
 assert.equal(call.response_format.type,'json_schema');
 assert.equal(call.response_format.json_schema.schema.properties.questions.maxItems,6);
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

test('rejects malformed message fields before calling OpenAI', async t => {
 let calls=0;
 const post=await serve(t,{client:{responses:{create:async()=>{calls++;return result({text:'OK',questions:[],finished:true});}}}});
 const invalid=[
  null, {}, {...payload,messages:[]}, {...payload,messages:Array(81).fill({role:'user',text:'x'})},
  {...payload,messages:[null]}, {...payload,messages:[{role:'user',text:12}]},
  {...payload,messages:[{role:'user',text:'x'.repeat(12001)}]},
  {...payload,messages:[{role:'user',text:'x',refusedQuestion:42}]},
  {...payload,messages:[{role:'user',text:'x',questions:'not-array'}]},
  {...payload,messages:[{role:'user',text:'x',questions:[' ']}]},
  {...payload,messages:[{role:'assistant',text:'Hello'}]},
 ];
 for(const body of invalid)assert.equal((await post(body)).status,400);
 assert.equal(calls,0);
});

test('rejects incomplete, refused, malformed and contradictory model responses', async t => {
 const replies=[{status:'incomplete',output_text:'{}'},{status:'completed',output:[]},{status:'completed',output_text:'bad-json'},result({text:'X',questions:[],finished:'true'}),result({text:'',questions:[],finished:true}),result({text:'X',questions:['Q?'],finished:true}),result({text:'X',questions:[' '],finished:false}),result({text:'X',questions:Array(7).fill('Q?'),finished:false})];
 const post=await serve(t,{client:{responses:{create:async()=>replies.shift()}}});
 for(let i=0;i<8;i++)assert.equal((await post(payload)).status,502);
});

for(const [label,error,status,fragment] of [
 ['quota',{status:429},429,'quota'],['authentication',{status:401},502,'API key'],
 ['timeout',{name:'APIConnectionTimeoutError'},504,'timed out'],['connection',{name:'APIConnectionError'},502,'could not respond'],
])test(`sanitizes ${label} failures`,async t=>{
 const post=await serve(t,{client:{responses:{create:async()=>{throw Object.assign(new Error('private-transcript-secret'),error);}}}});
 const r=await post(payload);assert.equal(r.status,status);assert.ok(r.body.error.includes(fragment));assert.ok(!JSON.stringify(r).includes('private-transcript-secret'));
});

test('successful final response, chosen model, and conversation order are preserved',async t=>{
 let call;
 const reply={text:'A useful plan.',questions:[],finished:true};
 const post=await serve(t,{model:'test-model',client:{responses:{create:async body=>{call=body;return result(reply);}}}});
 const body={...payload,messages:[...payload.messages,{role:'assistant',text:'Clarifying.',questions:['Budget?']},{role:'user',text:'Please proceed.'}]};
 const r=await post(body);assert.equal(r.status,200);assert.deepEqual(r.body,reply);assert.equal(call.model,'test-model');assert.deepEqual(call.input.map(m=>m.role),['user','assistant','user']);assert.equal(call.input[1].content,'Clarifying.\nBudget?');
});

test('health and unknown routes do not expose secrets; dotfiles are not served',async t=>{
 const server=createApp().listen(0,'127.0.0.1');
 await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 const url=`http://127.0.0.1:${server.address().port}`;
 const health=await fetch(`${url}/api/health`);assert.equal(health.headers.get('cache-control'),'no-store');assert.deepEqual(await health.json(),{ok:true,configured:false,model:'gpt-4.1-mini'});
 assert.equal((await fetch(`${url}/api/unknown`)).status,404);
 assert.equal((await fetch(`${url}/.env`)).status,404);
 assert.equal((await fetch(`${url}/server/index.js`)).status,404);
});
