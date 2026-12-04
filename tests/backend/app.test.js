import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../../server/app.js';
import { openStudyStore } from '../../server/store.js';
import { openStore } from '../../server/storage.js';

async function serve(t, options) {
  const server = createApp(options).listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = async (body, headers={}) => {
    const r = await fetch(`${url}/api/chat`, {method:'POST',headers:{'Content-Type':'application/json',...headers},body:typeof body==='string'?body:JSON.stringify(body)});
    return {status:r.status, body:await r.json()};
  };
  post.stream = async body => {
    const r = await fetch(`${url}/api/chat/stream`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {status:r.status, events:(await r.text()).trim().split('\n').map(line=>JSON.parse(line))};
  };
  post.reflection = async body => {
    const r = await fetch(`${url}/api/reflection`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {status:r.status, body:await r.json()};
  };
  post.end = async body => {
    const r = await fetch(`${url}/api/end`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {status:r.status, body:await r.json()};
  };
  post.results = async body => {
    const r = await fetch(`${url}/api/results`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {status:r.status, body:await r.json()};
  };
  return post;
}
const payload = {scenarioId:'paris',messages:[{role:'user',text:'Help plan a trip.'}]};
const result = (reply) => ({status:'completed',output_text:JSON.stringify(reply)});
const sessionId = '11111111-1111-4111-8111-111111111111';

test('existing SQLite records survive the added branch columns', t => {
 const path=join(tmpdir(),`clarity-migration-${randomUUID()}.sqlite`);
 const old=new DatabaseSync(path);
 old.exec(`CREATE TABLE conversations (session_id TEXT NOT NULL, scenario_id TEXT NOT NULL, strategy TEXT NOT NULL, messages_json TEXT NOT NULL, started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (session_id, scenario_id));
 CREATE TABLE reflections (session_id TEXT NOT NULL, scenario_id TEXT NOT NULL, ratings_json TEXT NOT NULL, comment TEXT NOT NULL, submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (session_id, scenario_id), FOREIGN KEY (session_id, scenario_id) REFERENCES conversations(session_id, scenario_id));`);
 old.prepare('INSERT INTO conversations (session_id,scenario_id,strategy,messages_json) VALUES (?,?,?,?)').run(sessionId,'paris','batch','[{"role":"user","text":"old chat"}]');
 old.prepare('INSERT INTO reflections (session_id,scenario_id,ratings_json,comment) VALUES (?,?,?,?)').run(sessionId,'paris','{"0":4}','old survey');
 old.close();
 const store=openStudyStore(path);
 t.after(()=>{store.close();unlinkSync(path);});
 const row=store.db.prepare('SELECT messages_json,end_reason,retry_count,error_count FROM conversations WHERE session_id=? AND scenario_id=?').get(sessionId,'paris');
 assert.equal(JSON.parse(row.messages_json)[0].text,'old chat');
 assert.deepEqual([row.end_reason,row.retry_count,row.error_count],[null,0,0]);
 assert.equal(store.db.prepare('SELECT comment FROM reflections WHERE session_id=? AND scenario_id=?').get(sessionId,'paris').comment,'old survey');
});

test('SQLite saves each chat turn and all six ratings, including an early reflection', async t => {
 const store=openStudyStore(':memory:');t.after(()=>store.close());
 const reply={text:'What matters most?',questions:['What is your budget?'],finished:false};
 const post=await serve(t,{studyStore:store,client:{responses:{create:async()=>result(reply)}}});
 const body={...payload,sessionId};
 assert.equal((await post(body)).status,200);
 const row=store.db.prepare('SELECT strategy, messages_json FROM conversations WHERE session_id = ? AND scenario_id = ?').get(sessionId,'paris');
 assert.equal(row.strategy,'batch');
 assert.deepEqual(JSON.parse(row.messages_json),[...body.messages,{role:'assistant',...reply}]);
 const ratings=Object.fromEntries(Array.from({length:6},(_,i)=>[i,4]));
 assert.equal((await post.reflection({...body,messages:JSON.parse(row.messages_json),ratings,comment:'Helpful.'})).status,200);
 const survey=store.db.prepare('SELECT ratings_json, comment FROM reflections WHERE session_id = ? AND scenario_id = ?').get(sessionId,'paris');
 assert.deepEqual(JSON.parse(survey.ratings_json),ratings);assert.equal(survey.comment,'Helpful.');
 assert.equal((await post.reflection({...body,ratings:{0:4},comment:'No'})).status,400);
 assert.equal((await post({...body,sessionId:'bad'})).status,400);
 assert.equal(store.db.prepare('SELECT COUNT(*) AS count FROM reflections').get().count,1);
});

test('one participant flow saves both incremental conversation data and submitted results', async t => {
 const studyStore=openStudyStore(':memory:');t.after(()=>studyStore.close());
 const store=openStore(':memory:');t.after(()=>store.close());
 const post=await serve(t,{studyStore,store,client:{responses:{create:async()=>result({text:'A plan.',questions:[],finished:true})}}});
 const messages=[{role:'user',text:'Help plan a trip.',action:'opening',auto:true}];
 const chat=await post({sessionId,scenarioId:'paris',messages});
 assert.equal(chat.status,200);
 const finalMessages=[...messages,{role:'assistant',text:chat.body.text,questions:chat.body.questions,finished:chat.body.finished}];
 assert.equal((await post.end({sessionId,scenarioId:'paris',messages:finalMessages,endReason:'completed'})).status,200);
 const ratings=Object.fromEntries(Array.from({length:6},(_,i)=>[i,4]));
 assert.equal((await post.reflection({sessionId,scenarioId:'paris',messages:finalMessages,ratings,comment:'Useful.',endReason:'completed'})).status,200);
 assert.deepEqual(await post.results({participantId:sessionId,result:{scenario:'paris',condition:'batch',messages:finalMessages,ratings,comment:'Useful.'}}),{status:200,body:{saved:true,completedScenarios:1}});
 const conversation=studyStore.db.prepare('SELECT messages_json,end_reason FROM conversations WHERE session_id=? AND scenario_id=?').get(sessionId,'paris');
 assert.equal(JSON.parse(conversation.messages_json).length,2);
 assert.equal(conversation.end_reason,'completed');
 assert.equal(studyStore.db.prepare('SELECT COUNT(*) AS n FROM reflections').get().n,1);
 assert.equal(store.export()[0].participant_id,sessionId);
});

test('all four scenarios and nonstandard actions are stored with their study branches', async t => {
 const store=openStudyStore(':memory:');t.after(()=>store.close());
 const post=await serve(t,{studyStore:store,client:{responses:{create:async body=>result(body.text.format.schema.properties.finished.enum?.[0]===false?{text:'Next question.',questions:['What matters most?'],finished:false}:{text:'Plan or acknowledgment.',questions:[],finished:true})}}});
 const actions={
  paris:['opening','refuse'],tokyo:['opening','skip'],retirement:['opening','proceed'],chicago:['opening','answer','followup'],
 };
 for(const [scenarioId,kinds] of Object.entries(actions)){
  const messages=kinds.flatMap((action,i)=>[
   ...(action==='refuse'?[{role:'assistant',text:'Please answer.',questions:['What is your budget?'],finished:false}]:[]),
   {role:'user',text:action,action,...(action==='refuse'?{refusedQuestion:'What is your budget?'}:{}),...(i?{}:{auto:true})},
  ]);
  const body={sessionId,scenarioId,messages};
  const reply=await post(body);
  assert.equal(reply.status,200);
  const completedMessages=[...messages,{role:'assistant',text:reply.body.text,questions:reply.body.questions}];
  const endReason=scenarioId==='paris'?'early_end':'completed';
  assert.deepEqual(await post.end({...body,messages:completedMessages,endReason}),{status:200,body:{saved:true}});
  const row=store.db.prepare('SELECT strategy, messages_json, end_reason FROM conversations WHERE session_id=? AND scenario_id=?').get(sessionId,scenarioId);
  assert.equal(row.strategy,['paris','retirement'].includes(scenarioId)?'batch':'sequential');
  assert.deepEqual(JSON.parse(row.messages_json).filter(m=>m.role==='user').map(m=>m.action),kinds);
  assert.equal(JSON.parse(row.messages_json).length,messages.length+1);
  assert.equal(row.end_reason,endReason);
 }
 assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n,4);
 assert.equal((await post.end({sessionId,scenarioId:'paris',messages:[{role:'user',text:'x'}],endReason:'invalid'})).status,400);
});

test('provider errors and retries are counted without duplicating the transcript',async t=>{
 const store=openStudyStore(':memory:');t.after(()=>store.close());
 let calls=0;
 const post=await serve(t,{studyStore:store,client:{responses:{create:async()=>{
  if(++calls===1)throw Object.assign(new Error('private provider detail'),{status:429});
  return result({text:'Ready.',questions:[],finished:true});
 }}}});
 const body={...payload,sessionId,messages:[{role:'user',text:'Help plan a trip.',action:'opening'}]};
 assert.equal((await post(body)).status,429);
 assert.equal((await post({...body,retry:true})).status,200);
 const row=store.db.prepare('SELECT messages_json,retry_count,error_count,last_error_status FROM conversations WHERE session_id=? AND scenario_id=?').get(sessionId,'paris');
 assert.equal(JSON.parse(row.messages_json).length,2);
 assert.deepEqual([row.retry_count,row.error_count,row.last_error_status],[1,1,429]);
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
 assert.deepEqual(response.body,{text:'I can help.\n**Please answer:**',questions:['How many days?'],finished:false});
 assert.equal(call.model,'gpt-oss-120b');
 assert.match(call.messages[0].content,/Use Batch Clarification/);
 assert.deepEqual(call.messages.slice(1),[{role:'user',content:'Help plan a trip.'}]);
 assert.equal(call.response_format.type,'json_schema');
 assert.equal(call.response_format.json_schema.schema.properties.questions.maxItems,6);
});

test('streamed Jetstream text arrives before the validated reply and only the final reply is saved', async t => {
 const store=openStudyStore(':memory:');t.after(()=>store.close());
 const reply={text:'A plan with a new\nline.',questions:[],finished:true};
 const raw=JSON.stringify(reply);
 let call;
 const client={chat:{completions:{create:async body=>{
  call=body;
  return (async function*(){
   for(const part of [raw.slice(0,14),raw.slice(14,25),raw.slice(25)])yield {choices:[{delta:{content:part},finish_reason:null}]};
   yield {choices:[{delta:{},finish_reason:'stop'}]};
  })();
 }}}};
 const post=await serve(t,{studyStore:store,client,provider:'jetstream',reasoningEffort:'low'});
 const response=await post.stream({...payload,sessionId});
 assert.equal(response.status,200);
 assert.equal(call.stream,true);
 assert.equal(call.reasoning_effort,'low');
 assert.equal(response.events[0].type,'start');
 assert.equal(response.events.at(-1).type,'done');
 assert.equal(response.events.filter(event=>event.type==='delta').map(event=>event.text).join(''),reply.text);
 assert.deepEqual(response.events.at(-1).reply,reply);
 const row=store.db.prepare('SELECT messages_json FROM conversations WHERE session_id=? AND scenario_id=?').get(sessionId,'paris');
 assert.deepEqual(JSON.parse(row.messages_json).at(-1),{role:'assistant',...reply});
});

test('broken streamed output sends a retryable error and never saves an assistant turn', async t => {
 const store=openStudyStore(':memory:');t.after(()=>store.close());
 const client={chat:{completions:{create:async()=> (async function*(){yield {choices:[{delta:{content:'{"text":"Partial'},finish_reason:'length'}]};})()}}};
 const post=await serve(t,{studyStore:store,client,provider:'jetstream'});
 const response=await post.stream({...payload,sessionId});
 assert.equal(response.events.at(-1).type,'error');
 assert.equal(response.events.some(event=>event.type==='done'),false);
 const row=store.db.prepare('SELECT messages_json,error_count FROM conversations WHERE session_id=? AND scenario_id=?').get(sessionId,'paris');
 assert.equal(JSON.parse(row.messages_json).length,1);
 assert.equal(row.error_count,1);
});

test('refusals preserve the exact question and batch never asks another list', async t => {
 let calls=0;
 const store=openStudyStore(':memory:');t.after(()=>store.close());
 const post=await serve(t,{studyStore:store,client:{responses:{create:async()=>{calls++;return result({text:'A plan with stated limits.',questions:[],finished:true});}}}});
 const questions=Array.from({length:6},(_,i)=>`Question ${i+1}?`);
 const opening=[...payload.messages,{role:'assistant',text:'A few questions.',questions,finished:false}];
 const response=await post({sessionId,scenarioId:'paris',messages:[...opening,{role:'user',text:'I refuse to answer this question',action:'refuse',refusedQuestion:questions[0]}]});
 assert.equal(response.status,200);
 assert.deepEqual(response.body.questions,[]);
 assert.equal(response.body.finished,false);
 assert.equal(calls,0);
 assert.equal(JSON.parse(store.db.prepare('SELECT messages_json FROM conversations WHERE session_id=? AND scenario_id=?').get(sessionId,'paris').messages_json).at(-1).text,response.body.text);
 const rest=questions.slice(1).map(question=>({role:'user',text:'I refuse to answer this question',action:'refuse',refusedQuestion:question}));
 const final=await post({sessionId,scenarioId:'paris',messages:[...opening,{role:'user',text:'I refuse to answer this question',action:'refuse',refusedQuestion:questions[0]},{role:'assistant',...response.body},...rest]});
 assert.equal(final.status,200);
 assert.equal(final.body.finished,true);
 assert.equal(calls,1);
});

test('six-question budget is enforced and malformed/provider failures are safe', async t => {
 let captured;
 const post=await serve(t,{client:{responses:{create:async body=>{captured=body;return result({text:'Plan',questions:['Seventh?'],finished:false});}}}});
 const messages=[...payload.messages];
 for(let i=1;i<=6;i++)messages.push({role:'assistant',text:'Question',questions:[`Question ${i}?`],finished:false},{role:'user',text:`Answer ${i}`,action:'answer'});
 assert.equal((await post({scenarioId:'tokyo',messages})).status,502);
 assert.equal(captured.text.format.schema.properties.questions.maxItems,0);
 const errorPost=await serve(t,{client:{responses:{create:async()=>{throw Object.assign(new Error('secret-key-do-not-expose'),{status:401});}}}});
 const response=await errorPost(payload);
 assert.equal(response.status,502);
 assert.ok(!JSON.stringify(response).includes('secret-key'));
});

test('invalid clarification history is rejected before the model is called', async t => {
 let calls=0;
 const post=await serve(t,{client:{responses:{create:async()=>{calls++;return result({text:'Plan.',questions:[],finished:true});}}}});
 const user={role:'user',text:'Continue.',action:'answer'};
 const invalid=[
  {scenarioId:'tokyo',messages:[...payload.messages,{role:'assistant',text:'Questions',questions:['Budget?','Duration?']},user]},
  {scenarioId:'paris',messages:[...payload.messages,{role:'assistant',text:'Questions',questions:['Budget?']},user,{role:'assistant',text:'More',questions:['Duration?']},user]},
  {scenarioId:'paris',messages:[...payload.messages,{role:'assistant',text:'Questions',questions:['Budget?',' Budget ? ']},user]},
  {scenarioId:'paris',messages:[...payload.messages,{role:'user',text:'Refuse',action:'refuse',refusedQuestion:'Unknown?'}]},
  {scenarioId:'paris',messages:[...payload.messages,{role:'assistant',text:'Questions',questions:Array.from({length:6},(_,i)=>`Question ${i}?`)},user,{role:'assistant',text:'More',questions:['Seventh?']},user]},
 ];
 for(const body of invalid)assert.equal((await post(body)).status,400);
 assert.equal(calls,0);
});

test('new textual repeats and unfinished final turns are rejected', async t => {
 const replies=[
  {text:'Please answer.',questions:[' 1. BUDGET ? '],finished:false},
  {text:'Please answer.',questions:['Budget?',' budget ?'],finished:false},
  {text:'I will continue.',questions:[],finished:false},
  {text:'Another question.',questions:['Duration?'],finished:false},
 ];
 const post=await serve(t,{client:{responses:{create:async()=>result(replies.shift())}}});
 const prior=[...payload.messages,{role:'assistant',text:'Questions',questions:['Budget?'],finished:false},{role:'user',text:'Please answer.',action:'answer'}];
 assert.equal((await post({scenarioId:'tokyo',messages:prior})).status,502);
 assert.equal((await post(payload)).status,502);
 assert.equal((await post(payload)).status,502);
 assert.equal((await post({scenarioId:'tokyo',messages:[...prior.slice(0,-1),{role:'user',text:'Please proceed.',action:'proceed'}]})).status,502);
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

test('nickname is validated and stored under the same participant ID in both databases', async t => {
 const studyStore=openStudyStore(':memory:');const store=openStore(':memory:');
 t.after(()=>{studyStore.close();store.close();});
 const server=createApp({studyStore,store}).listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 const post=nickname=>fetch(`http://127.0.0.1:${server.address().port}/api/participant`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId,nickname})});
 assert.equal((await post('   ')).status,400);
 assert.equal((await post('x'.repeat(81))).status,400);
 assert.equal((await post('  Traveler  ')).status,200);
 assert.equal((await post('Traveler')).status,200);
 assert.deepEqual(studyStore.db.prepare('SELECT participant_id,nickname FROM participants').all().map(row=>({...row})),[{participant_id:sessionId,nickname:'Traveler'}]);
 store.save(sessionId,{scenario:'paris',condition:'batch'});
 assert.equal(store.export()[0].nickname,'Traveler');
});

test('randomized conditions control prompts and remain fixed for a participant',async t=>{
 const studyStore=openStudyStore(':memory:');t.after(()=>studyStore.close());
 const calls=[];
 const post=await serve(t,{studyStore,client:{responses:{create:async body=>{calls.push(body);return result({text:'Tell me more.',questions:['Your goal?'],finished:false});}}}});
 const conditions={paris:'sequential',tokyo:'batch',retirement:'sequential',chicago:'batch'};
 for(const scenarioId of Object.keys(conditions)){
  const response=await post({sessionId,scenarioId,conditions,messages:payload.messages});
  assert.equal(response.status,200);
  assert.equal(calls.at(-1).text.format.schema.properties.questions.maxItems,conditions[scenarioId]==='sequential'?1:6);
 }
 assert.equal((await post({sessionId,...payload,conditions:{...conditions,paris:'batch',tokyo:'sequential'}})).status,400);
 assert.equal((await post({...payload,conditions:{...conditions,tokyo:'sequential'}})).status,400);
 assert.deepEqual(JSON.parse(studyStore.db.prepare('SELECT conditions_json FROM participants WHERE participant_id=?').get(sessionId).conditions_json),conditions);
 assert.deepEqual(studyStore.db.prepare('SELECT scenario_id,strategy FROM conversations WHERE session_id=?').all(sessionId).map(row=>({...row})).sort((a,b)=>a.scenario_id.localeCompare(b.scenario_id)),Object.entries(conditions).map(([scenario_id,strategy])=>({scenario_id,strategy})).sort((a,b)=>a.scenario_id.localeCompare(b.scenario_id)));
});

test('completed conversations reject follow-ups without calling the model',async t=>{
 let calls=0;
 const post=await serve(t,{client:{responses:{create:async()=>{calls++;return result({text:'No more.',questions:[],finished:true});}}}});
 const body={...payload,messages:[...payload.messages,{role:'assistant',text:'Final recommendation.',questions:[],finished:true},{role:'user',text:'One more question.',action:'followup'}]};
 assert.equal((await post(body)).status,400);
 const stream=await post.stream(body);assert.equal(stream.status,400);
 assert.equal(calls,0);
});

test('sequential counts refused and answered questions equally and cannot display a seventh question',async t=>{
 let call=0;
 const post=await serve(t,{client:{responses:{create:async body=>{
  call++;
  if(call<=6){
   assert.equal(body.text.format.schema.properties.questions.minItems,1);
   assert.deepEqual(body.text.format.schema.properties.text.enum,['']);
   return result({text:'An uncounted question? Another question?',questions:[`Detail ${call}?`],finished:true});
  }
  return result({text:'The final recommendation.',questions:[],finished:false});
 }}}});
 const messages=[{role:'user',text:'Tokyo trip.',action:'opening'}];
 for(let i=1;i<=6;i++){
  const response=await post({scenarioId:'tokyo',messages});
  assert.equal(response.status,200);
  assert.deepEqual(response.body,{text:'',questions:[`Detail ${i}?`],finished:false});
  messages.push({role:'assistant',...response.body},{role:'user',text:i%2?'I refuse to answer this question':'Answer.',action:i%2?'refuse':'answer',...(i%2?{refusedQuestion:`Detail ${i}?`}:{})});
 }
 const response=await post({scenarioId:'tokyo',messages});
 assert.equal(response.status,200);
 assert.deepEqual(response.body,{text:'The final recommendation.',questions:[],finished:true});
 assert.equal(call,7); // Six question replies, then one recommendation; no seventh question.
});

test('sequential streaming withholds unvalidated text and rejects questions in the final recommendation',async t=>{
 const post=await serve(t,{provider:'jetstream',client:{chat:{completions:{create:async()=> (async function*(){
  yield {choices:[{delta:{content:JSON.stringify({text:'Would you like more advice?',questions:[],finished:true})},finish_reason:'stop'}]};
 })()}}}});
 const messages=[{role:'user',text:'Tokyo trip.',action:'opening'}];
 for(let i=1;i<=6;i++)messages.push({role:'assistant',text:'',questions:[`Detail ${i}?`],finished:false},{role:'user',text:'Skip.',action:'skip'});
 const response=await post.stream({scenarioId:'tokyo',messages});
 assert.equal(response.events.some(event=>event.type==='delta'||event.type==='done'),false);
 assert.equal(response.events.at(-1).type,'error');
});
