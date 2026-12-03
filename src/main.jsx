import React, {useEffect,useRef,useState} from 'react';
import {Check,ArrowRight,ArrowUp,ArrowLeft,ClipboardList,Sparkles,RotateCcw,Download,X,Info} from 'lucide-react';
import {scenarios,surveyQuestions} from './data';
import './styles.css';
import { groupResults } from './results';
import { readChatStream } from './chat-stream';
import { MessageText } from './message-text';
const KEY='clarity-study-v3';
const scenarioIds=scenarios.map(s=>s.id);
function shuffledScenarioOrder(){
 const order=[...scenarioIds];
 for(let i=order.length-1;i>0;i--){
  const j=Math.floor(Math.random()*(i+1));
  [order[i],order[j]]=[order[j],order[i]];
 }
 return order;
}
function validScenarioOrder(order){
 return Array.isArray(order)&&order.length===scenarioIds.length&&new Set(order).size===scenarioIds.length&&order.every(id=>scenarioIds.includes(id));
}

const defaultConditions=Object.fromEntries(scenarios.map(s=>[s.id,s.mode]));
function randomizedConditions(){
 const travel=Math.random()<0.5,financial=Math.random()<0.5;
 return {paris:travel?'batch':'sequential',tokyo:travel?'sequential':'batch',retirement:financial?'batch':'sequential',chicago:financial?'sequential':'batch'};
}
function validConditions(value){
 return value&&['paris','retirement'].every(id=>['batch','sequential'].includes(value[id]))&&value.paris!==value.tokyo&&value.retirement!==value.chicago&&['tokyo','chicago'].every(id=>['batch','sequential'].includes(value[id]));
}
function initial(){
 const empty={participantId:crypto.randomUUID(),agreedAt:null,nickname:'',scenarioOrder:shuffledScenarioOrder(),conditions:randomizedConditions(),index:0,stage:'home',messages:[],turn:0,finished:false,endReason:null,results:[],ratings:{},comment:''};
 try{
  const saved=JSON.parse(sessionStorage.getItem(KEY));
  const validMessage=m=>m&&['user','assistant'].includes(m.role)&&typeof m.text==='string'&&(m.questions===undefined||(Array.isArray(m.questions)&&m.questions.every(q=>typeof q==='string')))&&(m.refusedQuestion===undefined||typeof m.refusedQuestion==='string');
  if(saved&&Number.isInteger(saved.index)&&saved.index>=0&&saved.index<4&&['home','nickname','intro','chat','survey','done'].includes(saved.stage)&&Array.isArray(saved.messages)&&saved.messages.every(validMessage)&&Array.isArray(saved.results)&&saved.results.length<=4&&saved.ratings&&typeof saved.ratings==='object'&&!Array.isArray(saved.ratings)&&typeof saved.comment==='string'&&Number.isInteger(saved.turn)&&saved.turn>=0&&typeof saved.finished==='boolean'&&(saved.refused===undefined||(Array.isArray(saved.refused)&&saved.refused.every(k=>typeof k==='string'))))return {...saved,conditions:validConditions(saved.conditions)?saved.conditions:{...defaultConditions},scenarioOrder:validScenarioOrder(saved.scenarioOrder)?saved.scenarioOrder:[...scenarioIds],nickname:typeof saved.nickname==='string'?saved.nickname:'',participantId:saved.participantId||empty.participantId,endReason:saved.endReason||null,stage:'home',resumeStage:saved.stage==='home'?(['intro','chat','survey','done'].includes(saved.resumeStage)?saved.resumeStage:'intro'):saved.stage==='nickname'?'intro':saved.stage};
 }catch{}
 return empty;
}
export default function App(){const [state,setState]=useState(initial),[draft,setDraft]=useState(''),[help,setHelp]=useState(false),[reset,setReset]=useState(false);const [busy,setBusy]=useState(false),[streamText,setStreamText]=useState(''),[waitSeconds,setWaitSeconds]=useState(0),[error,setError]=useState('');const [saving,setSaving]=useState(false),[saveError,setSaveError]=useState('');const saveLock=useRef(false);const inflight=useRef(false);const bottom=useRef(null);const selected=scenarios.find(scenario=>scenario.id===state.scenarioOrder[state.index]);const s={...selected,mode:state.conditions[selected.id]};const update=(v)=>setState(p=>({...p,...v}));useEffect(()=>{sessionStorage.setItem(KEY,JSON.stringify(state));},[state]);useEffect(()=>{bottom.current?.scrollIntoView({behavior:busy?'auto':'smooth',block:'nearest'});},[state.messages,busy,error,streamText]);
async function ask(messages,retry=false){
 if(inflight.current)return;
 inflight.current=true;setBusy(true);setStreamText('');setWaitSeconds(0);setError('');
 try{
   const response=await fetch('/api/chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:state.participantId,conditions:state.conditions,scenarioId:s.id,messages,...(retry?{retry:true}:{})}),signal:AbortSignal.timeout(180000)});
   const data=await readChatStream(response,delta=>setStreamText(text=>text+delta),setWaitSeconds);
   update({messages:[...messages,{role:'assistant',text:data.text,questions:data.questions,finished:data.finished}],finished:data.finished});
 }catch(err){setError(err.name==='TimeoutError'?'The request timed out. Please retry.':err.message||'Could not reach the backend.');}
 finally{inflight.current=false;setBusy(false);setStreamText('');}
}
async function saveNickname(e){
 e.preventDefault();if(saveLock.current||!state.nickname?.trim())return;
 saveLock.current=true;setSaving(true);setSaveError('');
 try{
  const response=await fetch('/api/participant',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:state.participantId,conditions:state.conditions,nickname:state.nickname.trim()}),signal:AbortSignal.timeout(15000)});
  const data=await response.json();
  if(!response.ok||data.saved!==true)throw new Error(data.error||'Could not save your nickname.');
  update({nickname:state.nickname.trim(),stage:state.resumeStage||'intro'});
 }catch(error){setSaveError(error.message||'Could not save your nickname. Please retry.');}
 finally{saveLock.current=false;setSaving(false);}
}
function start(){
 const messages=[{role:'user',text:s.opening,auto:true,action:'opening'}];
 update({stage:'chat',messages,turn:0,finished:false,endReason:null,refused:[]});setDraft('');ask(messages);
}
function send(text,action='answer',refusal){
 if(state.finished||!text.trim()||inflight.current||state.messages.at(-1)?.role==='user')return;
 const messages=[...state.messages,{role:'user',text,action,...(refusal?{refusedQuestion:refusal.question}:{})}];
 update({messages,turn:state.turn+1,endReason:null,...(refusal?{refused:[...(state.refused||[]),refusal.key]}:{})});if(action==='answer'||action==='followup')setDraft('');ask(messages);
}
function refuse(messageIndex,questionIndex,question){
 const key=`${messageIndex}:${questionIndex}`;
 if(state.finished||state.refused?.includes(key))return;
 send('I refuse to answer this question','refuse',{key,question});
}
async function endConversation(reason){
 if(inflight.current||saveLock.current)return;
 saveLock.current=true;setSaving(true);setSaveError('');
 try{
  const response=await fetch('/api/end',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:state.participantId,conditions:state.conditions,scenarioId:s.id,messages:state.messages,endReason:reason}),signal:AbortSignal.timeout(15000)});
  const data=await response.json().catch(()=>({error:'Could not read the save response.'}));
  if(!response.ok||data.saved!==true)throw new Error(data.error||'Could not save the conversation ending.');
  update({stage:'survey',endReason:reason});
 }catch(error){setSaveError('Your conversation ending was not saved. '+(error.message||'Please retry.'));}
 finally{saveLock.current=false;setSaving(false);}
}
async function submit(e){
 e.preventDefault();if(saveLock.current)return;saveLock.current=true;setSaving(true);setSaveError('');
 const result={scenario:s.id,condition:s.mode,messages:state.messages,ratings:state.ratings,comment:state.comment};
 try{
  const reflection=await fetch('/api/reflection',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:state.participantId,conditions:state.conditions,scenarioId:s.id,messages:state.messages,ratings:state.ratings,comment:state.comment,endReason:state.endReason||(state.finished?'completed':'early_end')}),signal:AbortSignal.timeout(15000)});
  const reflectionData=await reflection.json().catch(()=>({error:'Could not read the save response.'}));
  if(!reflection.ok||reflectionData.saved!==true)throw new Error(reflectionData.error||'Could not save the reflection.');
  const response=await fetch('/api/results',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({participantId:state.participantId,conditions:state.conditions,result}),signal:AbortSignal.timeout(15000)});
  const data=await response.json().catch(()=>({error:'Could not read the save response.'}));
  if(!response.ok||data.saved!==true)throw new Error(data.error||'Could not save your responses.');
  const results=[...state.results,result];
  update(state.index===3?{stage:'done',results}:{index:state.index+1,stage:'intro',results,ratings:{},comment:'',messages:[],turn:0,finished:false,endReason:null,refused:[]});
 }catch(error){setSaveError('Your responses have not been confirmed saved. '+(error.message||'Please retry.')+' Stay on this page and submit again.');}
 finally{saveLock.current=false;setSaving(false);}
}
function exportData(){const url=URL.createObjectURL(new Blob([JSON.stringify(groupResults(state.results.map(result=>({participant_id:state.participantId,nickname:state.nickname,result}))),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='clarity-demo-results.json';a.click();URL.revokeObjectURL(url);}
return <div className="app simple-app"><div className="workspace"><header><strong>Conversation study</strong><div>{!['home','nickname','done'].includes(state.stage)&&<span>Scenario {state.index+1} / 4</span>}<button className="help-button" onClick={()=>setHelp(true)}>How it works <Info size={15}/></button></div></header><main>
{state.stage==='home'&&<section className="home"><h1>Help us understand<br/>conversations with AI.</h1><p>We’re studying how people experience AI assistants when planning travel and exploring financial decisions.</p><h2>What you’ll do</h2><p>Complete four fictional scenarios. In each one, read a short brief, talk with an AI assistant, and answer six questions about your experience.</p><h2>Your participation</h2><p>You can refuse any question or stop at any time. Choose your own answers for these hypothetical scenarios. Do not share real financial or identifying details.</p><p>Your chat messages are sent through our backend to an AI service and saved on the research team’s computer under a random participant ID. When you submit each reflection, your ratings and optional comment are saved too.</p><p className="agreement-note">By continuing, you agree to participate and to this use of your responses.</p><button className="primary" onClick={()=>update({agreedAt:new Date().toISOString(),stage:state.nickname?.trim()?(state.resumeStage||'intro'):'nickname'})}>I agree — continue <ArrowRight size={16}/></button></section>}
{state.stage==='nickname'&&<section className="home"><h1>What should we call you?</h1><p>Choose a nickname for this study. You can use a made-up name.</p><form onSubmit={saveNickname}><label className="nickname-label" htmlFor="nickname">Nickname</label><input className="nickname-input" id="nickname" autoFocus required maxLength={80} value={state.nickname||''} disabled={saving} onChange={e=>update({nickname:e.target.value})}/>{saveError&&<p role="alert" className="chat-error">{saveError}</p>}<button className="primary" disabled={saving||!state.nickname?.trim()}>{saving?'Saving…':'Continue'}<ArrowRight size={16}/></button></form></section>}
{state.stage==='intro'&&<section className="intro"><h1>{s.short}</h1><p className="scenario-description">{s.description}</p><div className="opening"><div><h3>Your opening message</h3><p>We’ll send this for you when you begin.</p><blockquote>“{s.opening}”</blockquote></div></div><div className="intro-footer"><button className="primary" onClick={start}>Begin conversation <ArrowRight size={17}/></button></div></section>}
{state.stage==='chat'&&<section className="chat-layout"><div className="chat-panel"><div className="chat-header"><div className="agent-avatar"><Sparkles size={21}/></div><div><h2>Agent 0{state.index+1}</h2><span>{s.category} assistant <i/> AI conversation</span></div><button className={state.finished?'primary':'text-button'} disabled={busy||saving} onClick={()=>endConversation(state.finished?'completed':'early_end')}>End & reflect <ArrowRight size={14}/></button></div><div className="messages" aria-live="polite">{state.messages.map((m,i)=><div key={i} className={`message ${m.role}`}><div className="message-label">{m.role==='user'?'You':`Agent 0${state.index+1}`} {m.auto&&<span>· Sent to get you started</span>}</div><div className="bubble">{m.refusedQuestion&&<div className="refusal-context">Regarding: {m.refusedQuestion}</div>}{m.role==='assistant'?<MessageText text={m.text}/>:m.text}{m.role==='assistant'&&m.questions?.map((question,questionIndex)=><div className="agent-question" key={questionIndex}><span>{s.mode==='batch'?`${questionIndex+1}. `:''}{question}</span><button type="button" className="refuse-button" disabled={busy||state.messages.at(-1)?.role==='user'||state.finished||state.refused?.includes(`${i}:${questionIndex}`)||(s.mode==='sequential'&&i!==state.messages.length-1)} onClick={()=>refuse(i,questionIndex,question)}>refuse to answer</button></div>)}</div></div>)}{busy&&<div className="message assistant streaming-message"><div className="message-label">Agent 0{state.index+1} · Responding</div><div className="bubble" role="status">{streamText?<MessageText text={streamText}/>:('Waiting for the model… '+waitSeconds+'s')}</div></div>}{!busy&&state.messages.at(-1)?.role==='user'&&<div className="chat-error" role="alert"><p>{error||'The assistant response is pending. Retry to continue.'}</p><button className="text-button" onClick={()=>ask(state.messages,true)}>Retry response</button></div>}<div ref={bottom}/></div><div className="composer"><form onSubmit={e=>{e.preventDefault();send(draft);}}><textarea disabled={state.finished||busy||state.messages.at(-1)?.role==='user'} aria-label="Your message" placeholder={state.finished?'Conversation complete. Select End & reflect to continue.':'Share your thoughts…'} value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send(draft);}}}/><button aria-label="Send message" disabled={state.finished||busy||state.messages.at(-1)?.role==='user'||!draft.trim()}><ArrowUp size={19}/></button></form>{saveError&&<div className="chat-error" role="alert">{saveError}</div>}<div className="composer-actions">{!state.finished?<><button disabled={busy||state.messages.at(-1)?.role==='user'} onClick={()=>send('I prefer to skip this question.','skip')}>Skip {s.mode==='batch'?'questions':'question'}</button><button disabled={busy||state.messages.at(-1)?.role==='user'} onClick={()=>send('Please proceed with the information available.','proceed')}>Proceed with what I shared</button></>:<button className="text-button" disabled={busy||saving} onClick={()=>endConversation('completed')}>Continue to reflection <ArrowRight size={14}/></button>}<span>AI-generated · Use fictional details</span></div></div></div></section>}
{state.stage==='survey'&&<section className="survey"><span className="category"><ClipboardList size={15}/> YOUR REFLECTION</span><h1>How did that feel?</h1><p className="subtitle">Think about your conversation with Agent 0{state.index+1}. Your perspective matters.</p><form onSubmit={submit}>{saveError&&<p className="chat-error" role="alert">{saveError}</p>}<div className="survey-card"><div className="scale-heading"><span>For each statement, choose one response.</span><small>1 · Strongly disagree &nbsp; → &nbsp; 5 · Strongly agree</small></div>{surveyQuestions.map((q,i)=><fieldset key={q}><legend><span>0{i+1}</span>{q}</legend><div className="rating-options">{[1,2,3,4,5].map(n=><label key={n}><input type="radio" disabled={saving} required name={`q${i}`} value={n} checked={state.ratings[i]===n} onChange={()=>update({ratings:{...state.ratings,[i]:n}})}/><span>{n}</span></label>)}</div></fieldset>)}<label className="comment-label">Anything else you’d like to share? <small>Optional</small><textarea disabled={saving} value={state.comment} onChange={e=>update({comment:e.target.value})} placeholder="What worked well? What could feel better?"/></label></div><div className="intro-footer"><button type="button" disabled={saving} className="text-button" onClick={()=>{setSaveError('');update({stage:'chat'});}}><ArrowLeft size={15}/> Back to conversation</button><button className="primary" type="submit" disabled={saving}>{saving?'Saving…':state.index===3?'Finish study':'Next scenario'}<ArrowRight size={17}/></button></div></form></section>}
{state.stage==='done'&&<section className="thankyou"><h1>Thank you.</h1><p>Thank you for sharing your perspective.</p><p>Your four conversations and reflections have been saved. You can now close this page.</p><div className="done-actions"><button className="primary" onClick={exportData}><Download size={16}/> Download demo responses</button><button className="text-button" onClick={()=>setReset(true)}>Start again</button></div></section>}
<footer>CS 598 · HCAI · Group 05</footer></main></div>{(help||reset)&&<div className="modal-backdrop" onClick={()=>{setHelp(false);setReset(false);}}><section onClick={e=>e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="modal-title" className="modal"><button className="close" aria-label="Close dialog" onClick={()=>{setHelp(false);setReset(false);}} autoFocus><X size={20}/></button><h2 id="modal-title">{reset?'Start a fresh session?':'A few conversations. Your perspective.'}</h2>{reset?<><p>This clears the responses in this tab. Download your demo results first if you want to keep them.</p><button className="primary" onClick={()=>{sessionStorage.removeItem(KEY);setState(initial());setDraft('');setReset(false);}}>Start again <RotateCcw size={16}/></button></>:<><p>For each of the four scenarios, read the scenario goal, chat with an assistant, and complete a short reflection.</p><ol><li>Read the scenario and example opening message.</li><li>Reply in your own words. You can decline any question.</li><li>Rate your experience, then move to the next scenario.</li></ol><p>You can skip questions, revise your answers by sending a new message, or end a conversation at any time. Replies are generated by an AI service. Your chat messages go through the backend and are saved to the research team’s local conversation database as you chat. Your ratings and optional comment are saved when you submit each reflection. Progress is also kept in this browser tab.</p><button className="primary" onClick={()=>setHelp(false)}>Got it <Check size={16}/></button></>}</section></div>}</div>}

