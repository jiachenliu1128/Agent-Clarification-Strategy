import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render as rawRender, screen, within, waitFor, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../src/main';
import { scenarios } from '../../src/data';

const KEY='clarity-study-v3';
const question={text:'Let’s understand your needs.',questions:['What is your budget?','What matters most?'],finished:false};
const final={text:'Here is your personalized plan.',questions:[],finished:true};
function response(body,ok=true){return {ok,json:async()=>body,body:ok&&body?.saved===undefined?new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode(JSON.stringify({type:'done',reply:body})+'\n'));controller.close();}}):null};}
function mockReplies(...replies){
 const queue=[...replies];
 const fetch=vi.fn((url)=>Promise.resolve(url==='/api/chat/stream'?response(queue.shift()):response({saved:true})));
 vi.stubGlobal('fetch',fetch);
 return fetch;
}
function render(ui){
 if(!sessionStorage.getItem(KEY))seed();
 let saved;try{saved=JSON.parse(sessionStorage.getItem(KEY));}catch{}
 const view=rawRender(ui);
 // Most interaction tests explicitly agree before exercising their scenario.
 if(saved?.agreedAt&&Array.isArray(saved.messages)&&Array.isArray(saved.results))fireEvent.click(screen.getByRole('button',{name:'I agree — continue'}));
 return view;
}
function seed(overrides={}){
 sessionStorage.setItem(KEY,JSON.stringify({participantId:'11111111-1111-4111-8111-111111111111',agreedAt:'2026-10-20T00:00:00Z',nickname:'Test participant',index:0,stage:'intro',messages:[],turn:0,finished:false,endReason:null,results:[],ratings:{},comment:'',...overrides}));
}
const click=async name=>userEvent.click(screen.getByRole('button',{name,exact:true}));
async function start(){await click('Begin conversation');await screen.findByText('Let’s understand your needs.');}
function requests(fetch){return fetch.mock.calls.filter(([url])=>url==='/api/chat/stream').map(([,options])=>JSON.parse(options.body));}
function savedRequests(fetch,path){return fetch.mock.calls.filter(([url])=>url===path).map(([,options])=>JSON.parse(options.body));}
async function rate(value='4'){
 for(const group of screen.getAllByRole('group'))await userEvent.click(within(group).getByRole('radio',{name:value,exact:true}));
}

describe('Scenario briefing and conversation',()=>{
 it.each(scenarios.map((s,index)=>[s.id,index,s.opening]))('%s sends the correct automatic opening and isolated scenario',async(id,index,opening)=>{
  seed({index});const fetch=mockReplies(question);render(<App/>);
  expect(document.querySelector('.profile')).toBeNull();
  expect(screen.queryByText(/1,800|280,000|5 days in Paris/)).not.toBeInTheDocument();
  expect(screen.getByText(opening,{exact:false})).toBeInTheDocument();
  await start();
  expect(requests(fetch)).toEqual([{sessionId:'11111111-1111-4111-8111-111111111111',scenarioId:id,conditions:Object.fromEntries(scenarios.map(s=>[s.id,s.mode])),messages:[{role:'user',text:opening,auto:true,action:'opening'}]}]);
  expect(screen.getByRole('heading',{name:`Agent 0${index+1}`})).toBeInTheDocument();
  expect(screen.getAllByRole('button',{name:'refuse to answer'})).toHaveLength(2);
 });
 it('sends typed messages and locks the conversation after a final answer',async()=>{
  const fetch=mockReplies(question,final,{...final,text:'Updated plan.'});render(<App/>);await start();
  const input=screen.getByRole('textbox',{name:'Your message'});
  await userEvent.type(input,'A relaxed trip.');await click('Send message');
  await screen.findByText(final.text);
  expect(requests(fetch)[1].messages.at(-1).text).toBe('A relaxed trip.');
  expect(requests(fetch)[1].messages.at(-1).action).toBe('answer');
  expect(screen.getByRole('button',{name:'Continue to reflection'})).toBeEnabled();
  expect(input).toBeDisabled();
  expect(screen.getByRole('button',{name:'Send message'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'End & reflect'})).toHaveClass('primary');
  fireEvent.change(input,{target:{value:'Please revise the second day.'}});
  fireEvent.keyDown(input,{key:'Enter'});
  fireEvent.submit(input.closest('form'));
  expect(requests(fetch)).toHaveLength(2);
  await click('End & reflect');
  expect(screen.getByRole('heading',{name:'How did that feel?'})).toBeInTheDocument();
 });
 it('blocks empty messages, preserves Shift+Enter and IME composition, without supplying preset answers',async()=>{
  const fetch=mockReplies(question);render(<App/>);await start();
  const input=screen.getByRole('textbox',{name:'Your message'});
  expect(screen.getByRole('button',{name:'Send message'})).toBeDisabled();
  await userEvent.type(input,'   ');fireEvent.keyDown(input,{key:'Enter'});expect(fetch).toHaveBeenCalledTimes(1);
  fireEvent.change(input,{target:{value:'A note'}});
  fireEvent.keyDown(input,{key:'Enter',shiftKey:true});
  fireEvent.keyDown(input,{key:'Enter',isComposing:true});expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button',{name:'Use an example answer'})).not.toBeInTheDocument();
 });
 it('refuses one batch question with exact context, keeping other questions enabled',async()=>{
  const fetch=mockReplies(question,{text:'That’s fine.',questions:[],finished:false},final);render(<App/>);await start();
  await userEvent.click(screen.getAllByRole('button',{name:'refuse to answer'})[0]);await screen.findByText('That’s fine.');
  expect(requests(fetch)[1].messages.at(-1)).toEqual({role:'user',text:'I refuse to answer this question',action:'refuse',refusedQuestion:'What is your budget?'});
  const buttons=screen.getAllByRole('button',{name:'refuse to answer'});
  expect(buttons[0]).toBeDisabled();expect(buttons[1]).toBeEnabled();
  await userEvent.click(buttons[0]);expect(fetch).toHaveBeenCalledTimes(2);
  await userEvent.click(buttons[1]);await screen.findByText(final.text);
  expect(requests(fetch)[2].messages.at(-1).refusedQuestion).toBe('What matters most?');
  expect(screen.getAllByRole('button',{name:'refuse to answer'}).every(b=>b.disabled)).toBe(true);
 });
 it('sequential refusal advances to a new question and disables the previous one',async()=>{
  seed({index:1});const fetch=mockReplies({...question,questions:['Budget?']},{text:'No problem.',questions:['Your interests?'],finished:false});render(<App/>);await start();
  await click('refuse to answer');await screen.findByText('Your interests?');
  const buttons=screen.getAllByRole('button',{name:'refuse to answer'});
  expect(buttons[0]).toBeDisabled();expect(buttons[1]).toBeEnabled();
  expect(requests(fetch)[1].messages.at(-1).text).toBe('I refuse to answer this question');
 });
 it.each([['Skip questions','I prefer to skip this question.','skip'],['Proceed with what I shared','Please proceed with the information available.','proceed']])('%s sends the control message',async(button,text,action)=>{
  const fetch=mockReplies(question,final);render(<App/>);await start();await click(button);await screen.findByText(final.text);
   expect(requests(fetch)[1].messages.at(-1)).toMatchObject({text,action});
 });
 it('blocks duplicate submissions and navigation while a response is pending',async()=>{
  let resolve;const fetch=vi.fn(()=>new Promise(r=>{resolve=r;}));vi.stubGlobal('fetch',fetch);render(<App/>);
  await click('Begin conversation');expect(screen.getByRole('status')).toHaveTextContent('Waiting for the model');
  expect(screen.getByRole('textbox',{name:'Your message'})).toBeDisabled();expect(screen.getByRole('button',{name:'End & reflect'})).toBeDisabled();
  fireEvent.submit(screen.getByRole('textbox',{name:'Your message'}).closest('form'));expect(fetch).toHaveBeenCalledTimes(1);
  await act(async()=>resolve(response(question)));expect(screen.queryByRole('status')).not.toBeInTheDocument();
 });
});

describe('Errors and session recovery',()=>{
 it.each([
  ['API failure',()=>Promise.resolve(response({error:'Check your key.'},false)),'Check your key.'],
  ['network failure',()=>Promise.reject(new Error('Network offline')),'Network offline'],
  ['timeout',()=>Promise.reject(Object.assign(new Error('Timeout'),{name:'TimeoutError'})),'The request timed out. Please retry.'],
  ['non-JSON response',()=>Promise.resolve({ok:false,json:async()=>{throw new Error();}}),'Backend unavailable.'],
  ['invalid assistant payload',()=>Promise.resolve(response({text:42,questions:[]})),'Invalid assistant response.'],
 ])('%s displays an error; retry does not duplicate the user message',async(_,failure,text)=>{
  const fetch=vi.fn().mockImplementationOnce(failure).mockResolvedValueOnce(response(question));vi.stubGlobal('fetch',fetch);render(<App/>);
  await click('Begin conversation');expect(await screen.findByRole('alert')).toHaveTextContent(text);
  await click('Retry response');await screen.findByText(question.text);
   expect(requests(fetch)[0].messages).toEqual(requests(fetch)[1].messages);
   expect(requests(fetch)[1].retry).toBe(true);
   expect(screen.getAllByText(scenarios[0].opening,{exact:true})).toHaveLength(1);
 });
 it('restores pending messages after reload and retries without creating another opening',async()=>{
  seed({stage:'chat',messages:[{role:'user',text:scenarios[0].opening,auto:true}]});const fetch=mockReplies(question);render(<App/>);
  expect(screen.getByRole('alert')).toHaveTextContent('pending');expect(fetch).not.toHaveBeenCalled();await click('Retry response');await screen.findByText(question.text);
  expect(requests(fetch)[0].messages).toHaveLength(1);
  expect(requests(fetch)[0].retry).toBe(true);
 });
 it('persists conversation and restores it without a network request',async()=>{
  const fetch=mockReplies(question);const view=render(<App/>);await start();
  await waitFor(()=>expect(JSON.parse(sessionStorage.getItem(KEY)).messages).toHaveLength(2));view.unmount();render(<App/>);
  expect(screen.getByText(question.text)).toBeInTheDocument();expect(fetch).toHaveBeenCalledTimes(1);
 });
 it.each(['{bad json',JSON.stringify({index:99,stage:'intro'}),JSON.stringify({agreedAt:'2026-10-20T00:00:00Z',nickname:'Test participant',index:0,stage:'chat'})])('ignores invalid saved state: %s',value=>{
  sessionStorage.setItem(KEY,value);render(<App/>);expect(screen.getByRole('button',{name:'I agree — continue'})).toBeInTheDocument();
 });
});

describe('Reflections and completion',()=>{
 it('requires all ratings, keeps optional comments, and preserves edits when returning to chat',async()=>{
   const fetch=mockReplies(question);render(<App/>);await start();await click('End & reflect');await click('Next scenario');
  expect(screen.getByRole('heading',{name:'How did that feel?'})).toBeInTheDocument();
  await rate();await userEvent.type(screen.getByRole('textbox'),'Helpful experience.');await click('Back to conversation');
  expect(screen.getByText(question.text)).toBeInTheDocument();await click('End & reflect');expect(screen.getByRole('textbox')).toHaveValue('Helpful experience.');
  expect(screen.getAllByRole('radio',{checked:true})).toHaveLength(6);await click('Next scenario');
  expect(screen.getByRole('button',{name:'Begin conversation'})).toBeInTheDocument();
  const saved=JSON.parse(sessionStorage.getItem(KEY));expect(saved.index).toBe(1);expect(saved.ratings).toEqual({});expect(saved.results[0].comment).toBe('Helpful experience.');
   expect(savedRequests(fetch,'/api/end').map(r=>r.endReason)).toEqual(['early_end','early_end']);
   expect(savedRequests(fetch,'/api/reflection')[0].comment).toBe('Helpful experience.');
   expect(savedRequests(fetch,'/api/results')[0].result.comment).toBe('Helpful experience.');
 });
 it('completes all four scenarios, exports results and resets only after confirmation',async()=>{
  const fetch=mockReplies(final,final,final,final);
  let exported;vi.stubGlobal('Blob',class{constructor(parts){exported=JSON.parse(parts[0]);}});
  const create=vi.fn(()=>'blob:test');const revoke=vi.fn();vi.stubGlobal('URL',{createObjectURL:create,revokeObjectURL:revoke});
  const anchor=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  render(<App/>);
  for(let i=0;i<4;i++){
   await click('Begin conversation');await screen.findByText(final.text);await click('Continue to reflection');await rate(String(i+1));await click(i===3?'Finish study':'Next scenario');
  }
  expect(screen.getByText('Thank you for sharing your perspective.')).toBeInTheDocument();
  expect(requests(fetch).map(r=>r.scenarioId)).toEqual(['paris','tokyo','retirement','chicago']);
  expect(requests(fetch).every(r=>r.messages.length===1)).toBe(true);
   expect(savedRequests(fetch,'/api/end').map(r=>r.endReason)).toEqual(Array(4).fill('completed'));
   expect(savedRequests(fetch,'/api/reflection')).toHaveLength(4);
   expect(savedRequests(fetch,'/api/results')).toHaveLength(4);
  await click('Download demo responses');expect(anchor).toHaveBeenCalledOnce();expect(revoke).toHaveBeenCalledWith('blob:test');
  const participant=Object.values(exported)[0];expect(Object.keys(exported)).toHaveLength(1);expect(Object.values(participant.results).map(r=>r.condition)).toEqual(['batch','sequential','batch','sequential']);expect(participant.results.chicago.ratings['5']).toBe(4);
  await click('Start again');await click('Close dialog');expect(screen.getByText('Thank you for sharing your perspective.')).toBeInTheDocument();
  await click('Start again');await userEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Start again'}));
  expect(screen.getByRole('button',{name:'I agree — continue'})).toBeInTheDocument();expect(JSON.parse(sessionStorage.getItem(KEY)).results).toEqual([]);
 });
 it('help can be opened and dismissed without altering progress',async()=>{
   render(<App/>);await click('How it works');expect(screen.getByRole('dialog')).toHaveTextContent('Select End & reflect when you’re ready to finish the conversation.');await click('Got it');expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 });
});

it('keeps the chat open when saving the ending fails, then retries the same ending',async()=>{
 let attempts=0;
 const fetch=vi.fn(url=>Promise.resolve(url==='/api/chat/stream'?response(question):url==='/api/end'&&++attempts===1?response({error:'Disk unavailable'},false):response({saved:true})));
 vi.stubGlobal('fetch',fetch);render(<App/>);await start();
 await click('End & reflect');
 expect(await screen.findByRole('alert')).toHaveTextContent('Disk unavailable');
 expect(screen.getByRole('heading',{name:'Agent 01'})).toBeInTheDocument();
 await click('End & reflect');
 expect(await screen.findByRole('heading',{name:'How did that feel?'})).toBeInTheDocument();
 expect(savedRequests(fetch,'/api/end')).toHaveLength(2);
 expect(savedRequests(fetch,'/api/end')[0]).toEqual(savedRequests(fetch,'/api/end')[1]);
});

it('keeps unsaved survey answers on failure and retries the same participant/result',async()=>{
 seed({stage:'survey',messages:[{role:'user',text:'Hi'}],ratings:{0:4,1:4,2:4,3:4,4:4,5:4},comment:'Keep me'});
  const fetch=vi.fn().mockResolvedValueOnce(response({error:'Disk unavailable'},false)).mockResolvedValueOnce(response({saved:true})).mockResolvedValueOnce(response({saved:true}));vi.stubGlobal('fetch',fetch);
 render(<App/>);await click('Next scenario');expect(await screen.findByRole('alert')).toHaveTextContent('not been confirmed saved');
 expect(screen.getByRole('textbox')).toHaveValue('Keep me');await click('Next scenario');await screen.findByRole('button',{name:'Begin conversation'});
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(JSON.parse(fetch.mock.calls[1][1].body));
});

it('does not advance when the final results save fails after the reflection save',async()=>{
 seed({stage:'survey',messages:[{role:'user',text:'Hi'}],ratings:{0:4,1:4,2:4,3:4,4:4,5:4},comment:'Keep me',endReason:'early_end'});
 let resultAttempts=0;
 const fetch=vi.fn(url=>Promise.resolve(url==='/api/reflection'?response({saved:true}):url==='/api/results'&&++resultAttempts===1?response({error:'Result disk unavailable'},false):response({saved:true})));
 vi.stubGlobal('fetch',fetch);render(<App/>);await click('Next scenario');
 expect(await screen.findByRole('alert')).toHaveTextContent('Result disk unavailable');
 expect(screen.getByRole('textbox')).toHaveValue('Keep me');
 await click('Next scenario');
 await screen.findByRole('button',{name:'Begin conversation'});
 expect(savedRequests(fetch,'/api/reflection')).toHaveLength(2);
 expect(savedRequests(fetch,'/api/results')[0]).toEqual(savedRequests(fetch,'/api/results')[1]);
});

 it('shows the homepage again after reload and resumes only after agreement',async()=>{
 const fetch=mockReplies(question);const view=rawRender(<App/>);
 expect(screen.getByRole('button',{name:'I agree — continue'})).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Begin conversation'})).not.toBeInTheDocument();expect(fetch).not.toHaveBeenCalled();
 await click('I agree — continue');
 if(screen.queryByLabelText('Nickname')){await userEvent.type(screen.getByLabelText('Nickname'),'Test nickname');await click('Continue');await screen.findByRole('button',{name:'Begin conversation'});}
 expect(screen.getByRole('button',{name:'Begin conversation'})).toBeInTheDocument();
 expect(JSON.parse(sessionStorage.getItem(KEY)).agreedAt).toBeTruthy();view.unmount();rawRender(<App/>);
 expect(screen.getByRole('button',{name:'I agree — continue'})).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Begin conversation'})).not.toBeInTheDocument();
 await click('I agree — continue');
 if(screen.queryByLabelText('Nickname')){await userEvent.type(screen.getByLabelText('Nickname'),'Test nickname');await click('Continue');await screen.findByRole('button',{name:'Begin conversation'});}
 expect(screen.getByRole('button',{name:'Begin conversation'})).toBeInTheDocument();
 });

it('homepage preserves in-progress chat across repeated reloads until agreement',async()=>{
 seed({index:1,stage:'chat',messages:[{role:'user',text:'My own answer.'}],ratings:{0:3}});
 const fetch=mockReplies(question);const first=rawRender(<App/>);
 expect(screen.getByRole('button',{name:'I agree — continue'})).toBeInTheDocument();
 expect(screen.queryByText('My own answer.')).not.toBeInTheDocument();first.unmount();rawRender(<App/>);
 await click('I agree — continue');expect(screen.getByRole('heading',{name:'Agent 02'})).toBeInTheDocument();
 expect(screen.getByText('My own answer.')).toBeInTheDocument();expect(fetch).not.toHaveBeenCalled();
});

it('shuffles a new participant’s scenarios once and preserves the order after reload',async()=>{
 sessionStorage.clear();mockReplies(question);
 const random=vi.spyOn(Math,'random').mockReturnValue(0);
 const view=rawRender(<App/>);
 const order=JSON.parse(sessionStorage.getItem(KEY)).scenarioOrder;
 expect(order).toEqual(['tokyo','retirement','chicago','paris']);
 expect(new Set(order).size).toBe(4);
 await click('I agree — continue');
 await userEvent.type(screen.getByLabelText('Nickname'),'Traveler');
 await click('Continue');
 await screen.findByRole('heading',{name:'A trip to Tokyo'});
 await start();
 expect(requests(fetch)[0].scenarioId).toBe('tokyo');
 view.unmount();random.mockReturnValue(0.99);rawRender(<App/>);
 await click('I agree — continue');
 expect(screen.getByRole('heading',{name:'Agent 01'})).toBeInTheDocument();
 expect(JSON.parse(sessionStorage.getItem(KEY)).scenarioOrder).toEqual(order);
 random.mockRestore();
});

it('uses a stored shuffled order when advancing between scenarios',async()=>{
 seed({scenarioOrder:['chicago','paris','tokyo','retirement'],stage:'survey',messages:[{role:'user',text:'Hi'}],ratings:{0:4,1:4,2:4,3:4,4:4,5:4}});
 const fetch=mockReplies();render(<App/>);
 await click('Next scenario');
 await screen.findByRole('heading',{name:'A trip to Paris'});
 expect(savedRequests(fetch,'/api/results')[0].result.scenario).toBe('chicago');
 expect(screen.getByText('Scenario 2 / 4')).toBeInTheDocument();
});

it.each([0,1])('preserves the draft when refusing in scenario index %s',async index=>{
 seed({index});
 const fetch=mockReplies({...question,questions:['Budget?']},{text:'You can skip that.',questions:index?['Your interests?']:[],finished:false},final);
 render(<App/>);await start();
 const input=screen.getByRole('textbox',{name:'Your message'});
 await userEvent.type(input,'I enjoy museums and local food.');
 await click('refuse to answer');
 expect(input).toHaveValue('I enjoy museums and local food.');
 await screen.findByText('You can skip that.');
 expect(input).toHaveValue('I enjoy museums and local food.');
 expect(requests(fetch)[1].messages.at(-1).text).toBe('I refuse to answer this question');
 await click('Send message');await screen.findByText(final.text);
 expect(requests(fetch)[2].messages.at(-1).text).toBe('I enjoy museums and local food.');
 expect(input).toHaveValue('');
});

it.each([0,1,2,3])('uses swapped conditions for scenario %s in chat, ending and survey requests',async index=>{
 const conditions={paris:'sequential',tokyo:'batch',retirement:'sequential',chicago:'batch'};
 seed({index,conditions});const fetch=mockReplies(question);const view=render(<App/>);
 await start();
 expect(requests(fetch)[0].conditions).toEqual(conditions);
 expect(screen.getByRole('button',{name:conditions[scenarios[index].id]==='batch'?'Skip questions':'Skip question'})).toBeInTheDocument();
 await click('End & reflect');
 for(let i=0;i<6;i++)await userEvent.click(screen.getAllByRole('group')[i].querySelector('input[value="4"]'));
 await click(index===3?'Finish study':'Next scenario');
 await waitFor(()=>expect(savedRequests(fetch,'/api/results')).toHaveLength(1));
 expect(savedRequests(fetch,'/api/end')[0].conditions).toEqual(conditions);
 expect(savedRequests(fetch,'/api/reflection')[0].conditions).toEqual(conditions);
 expect(savedRequests(fetch,'/api/results')[0].result.condition).toBe(conditions[scenarios[index].id]);
 view.unmount();rawRender(<App/>);
 expect(JSON.parse(sessionStorage.getItem(KEY)).conditions).toEqual(conditions);
});

it.each([0,0.99])('assigns opposite conditions within each domain for new participants (random %s)',randomValue=>{
 sessionStorage.clear();const random=vi.spyOn(Math,'random').mockReturnValue(randomValue);
 rawRender(<App/>);
 const {conditions}=JSON.parse(sessionStorage.getItem(KEY));
 expect(conditions.paris).toBe(randomValue<0.5?'batch':'sequential');
 expect(conditions.tokyo).not.toBe(conditions.paris);
 expect(conditions.retirement).toBe(randomValue<0.5?'batch':'sequential');
 expect(conditions.chicago).not.toBe(conditions.retirement);
 random.mockRestore();
});
