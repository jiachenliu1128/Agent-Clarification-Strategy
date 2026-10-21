// Exercise participant workflows, reply formatting, and draft-safe chat controls.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render as rawRender, screen, within, waitFor, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../src/main';
import { scenarios } from '../../src/data';

const KEY='clarity-study-v3';
const question={text:'Let’s understand your needs.',questions:['What is your budget?','What matters most?'],finished:false};
const final={text:'Here is your personalized plan.',questions:[],finished:true};
function response(body,ok=true){return {ok,json:async()=>body};}
function mockReplies(...replies){
 const queue=[...replies];
 const fetch=vi.fn((url)=>Promise.resolve(url==='/api/results'?response({saved:true}):response(queue.shift())));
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
 sessionStorage.setItem(KEY,JSON.stringify({agreedAt:'2026-10-20T00:00:00Z',index:0,stage:'intro',messages:[],turn:0,finished:false,results:[],ratings:{},comment:'',...overrides}));
}
const click=async name=>userEvent.click(screen.getByRole('button',{name,exact:true}));
async function start(){await click('Begin conversation');await screen.findByText('Let’s understand your needs.');}
function requests(fetch){return fetch.mock.calls.filter(([url])=>url==='/api/chat').map(([,options])=>JSON.parse(options.body));}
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
  expect(requests(fetch)).toEqual([{scenarioId:id,messages:[{role:'user',text:opening,auto:true}]}]);
  expect(screen.getByRole('heading',{name:`Agent 0${index+1}`})).toBeInTheDocument();
  expect(screen.getAllByRole('button',{name:'refuse to answer'})).toHaveLength(2);
 });
 it('sends typed messages, completes, and supports a follow-up',async()=>{
  const fetch=mockReplies(question,final,{...final,text:'Updated plan.'});render(<App/>);await start();
  const input=screen.getByRole('textbox',{name:'Your message'});
  await userEvent.type(input,'A relaxed trip.');await click('Send message');
  await screen.findByText(final.text);
  expect(requests(fetch)[1].messages.at(-1).text).toBe('A relaxed trip.');
  expect(screen.getByRole('button',{name:'Continue to reflection'})).toBeEnabled();
  await userEvent.type(input,'Please revise the second day.');await click('Send message');
  await screen.findByText('Updated plan.');expect(fetch).toHaveBeenCalledTimes(3);
  expect(requests(fetch)[2].messages.filter(m=>m.role==='assistant').at(-1).finished).toBe(true);
 });
 it('Return and Shift+Return insert newlines without submitting; Send submits the full draft',async()=>{
  const fetch=mockReplies(question,final);render(<App/>);await start();
  const input=screen.getByRole('textbox',{name:'Your message'});
  expect(screen.getByRole('button',{name:'Send message'})).toBeDisabled();
  await userEvent.type(input,'   ');fireEvent.keyDown(input,{key:'Enter'});expect(fetch).toHaveBeenCalledTimes(1);
  await userEvent.clear(input);
  await userEvent.type(input,'First line{Enter}Second line{Shift>}{Enter}{/Shift}Third line');
  expect(input).toHaveValue('First line\nSecond line\nThird line');
  fireEvent.keyDown(input,{key:'Enter',isComposing:true});expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button',{name:'Use an example answer'})).not.toBeInTheDocument();
  await click('Send message');await screen.findByText(final.text);
  expect(requests(fetch)[1].messages.at(-1).text).toBe('First line\nSecond line\nThird line');
 });
 it('refuses one batch question with exact context, keeping other questions enabled',async()=>{
  const fetch=mockReplies(question,{text:'That’s fine.',questions:[],finished:false},final);render(<App/>);await start();
  await userEvent.click(screen.getAllByRole('button',{name:'refuse to answer'})[0]);await screen.findByText('That’s fine.');
  expect(requests(fetch)[1].messages.at(-1)).toEqual({role:'user',text:'I refuse to answer this question',refusedQuestion:'What is your budget?'});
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
 // A refusal is a separate event: it must neither submit nor erase a draft.
 it('keeps a multiline draft after a batch refusal until the participant sends it',async()=>{
  const fetch=mockReplies(question,{text:'You can answer the remaining questions.',questions:[],finished:false},final);
  render(<App/>);await start();
  const input=screen.getByRole('textbox',{name:'Your message'});
  const draft='I would like 5 days in Paris.\nI enjoy art and cafes.';
  fireEvent.change(input,{target:{value:draft}});
  await userEvent.click(screen.getAllByRole('button',{name:'refuse to answer'})[0]);
  await screen.findByText('You can answer the remaining questions.');
  expect(input).toHaveValue(draft);
  expect(requests(fetch)[1].messages.some(m=>m.text===draft)).toBe(false);
  expect(requests(fetch)[1].messages.at(-1).refusedQuestion).toBe('What is your budget?');
  await click('Send message');await screen.findByText(final.text);
  expect(input).toHaveValue('');
  expect(requests(fetch)[2].messages.filter(m=>m.text===draft)).toHaveLength(1);
 });
 it('preserves the draft through a failed refusal request and a successful retry',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(response(question))
   .mockRejectedValueOnce(new Error('Network offline'))
   .mockResolvedValueOnce(response({text:'Please answer the remaining questions.',questions:[],finished:false}));
  vi.stubGlobal('fetch',fetch);render(<App/>);await start();
  const input=screen.getByRole('textbox',{name:'Your message'});
  fireEvent.change(input,{target:{value:'My unfinished answer'}});
  await userEvent.click(screen.getAllByRole('button',{name:'refuse to answer'})[0]);
  expect(await screen.findByRole('alert')).toHaveTextContent('Network offline');
  expect(input).toHaveValue('My unfinished answer');
  await click('Retry response');await screen.findByText('Please answer the remaining questions.');
  expect(input).toHaveValue('My unfinished answer');expect(input).toBeEnabled();
  expect(requests(fetch)[1]).toEqual(requests(fetch)[2]);
 });
 it.each([['Skip questions','I prefer to skip this question.'],['Proceed with what I shared','Please proceed with the information available.']])('%s sends the control message',async(button,text)=>{
  const fetch=mockReplies(question,final);render(<App/>);await start();await click(button);await screen.findByText(final.text);
  expect(requests(fetch)[1].messages.at(-1).text).toBe(text);
  expect(requests(fetch)[1].messages.at(-1).action).toBe(button==='Proceed with what I shared'?'proceed':undefined);
 });
 it('blocks duplicate submissions and navigation while a response is pending',async()=>{
  let resolve;const fetch=vi.fn(()=>new Promise(r=>{resolve=r;}));vi.stubGlobal('fetch',fetch);render(<App/>);
  await click('Begin conversation');expect(screen.getByRole('status')).toHaveTextContent('thinking');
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
  expect(requests(fetch)[0]).toEqual(requests(fetch)[1]);expect(screen.getAllByText(scenarios[0].opening,{exact:true})).toHaveLength(1);
 });
 it('restores pending messages after reload and retries without creating another opening',async()=>{
  seed({stage:'chat',messages:[{role:'user',text:scenarios[0].opening,auto:true}]});const fetch=mockReplies(question);render(<App/>);
  expect(screen.getByRole('alert')).toHaveTextContent('pending');expect(fetch).not.toHaveBeenCalled();await click('Retry response');await screen.findByText(question.text);
  expect(requests(fetch)[0].messages).toHaveLength(1);
 });
 it('persists conversation and restores it without a network request',async()=>{
  const fetch=mockReplies(question);const view=render(<App/>);await start();
  await waitFor(()=>expect(JSON.parse(sessionStorage.getItem(KEY)).messages).toHaveLength(2));view.unmount();render(<App/>);
  expect(screen.getByText(question.text)).toBeInTheDocument();expect(fetch).toHaveBeenCalledTimes(1);
 });
 it.each(['{bad json',JSON.stringify({index:99,stage:'intro'}),JSON.stringify({agreedAt:'2026-10-20T00:00:00Z',index:0,stage:'chat'})])('ignores invalid saved state: %s',value=>{
  sessionStorage.setItem(KEY,value);render(<App/>);expect(screen.getByRole('button',{name:'I agree — continue'})).toBeInTheDocument();
 });
});

describe('Reflections and completion',()=>{
 it('requires all ratings, keeps optional comments, and preserves edits when returning to chat',async()=>{
  mockReplies(question);render(<App/>);await start();await click('End & reflect');await click('Next scenario');
  expect(screen.getByRole('heading',{name:'How did that feel?'})).toBeInTheDocument();
  await rate();await userEvent.type(screen.getByRole('textbox'),'Helpful experience.');await click('Back to conversation');
  expect(screen.getByText(question.text)).toBeInTheDocument();await click('End & reflect');expect(screen.getByRole('textbox')).toHaveValue('Helpful experience.');
  expect(screen.getAllByRole('radio',{checked:true})).toHaveLength(6);await click('Next scenario');
  expect(screen.getByRole('button',{name:'Begin conversation'})).toBeInTheDocument();
  const saved=JSON.parse(sessionStorage.getItem(KEY));expect(saved.index).toBe(1);expect(saved.ratings).toEqual({});expect(saved.results[0].comment).toBe('Helpful experience.');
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
  await click('Download demo responses');expect(anchor).toHaveBeenCalledOnce();expect(revoke).toHaveBeenCalledWith('blob:test');
  const participant=Object.values(exported)[0];expect(Object.keys(exported)).toHaveLength(1);expect(Object.values(participant.results).map(r=>r.condition)).toEqual(['batch','sequential','batch','sequential']);expect(participant.results.chicago.ratings['5']).toBe(4);
  await click('Start again');await click('Close dialog');expect(screen.getByText('Thank you for sharing your perspective.')).toBeInTheDocument();
  await click('Start again');await userEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Start again'}));
  expect(screen.getByRole('button',{name:'I agree — continue'})).toBeInTheDocument();expect(JSON.parse(sessionStorage.getItem(KEY)).results).toEqual([]);
 });
 it('help can be opened and dismissed without altering progress',async()=>{
  render(<App/>);await click('How it works');expect(screen.getByRole('dialog')).toHaveTextContent('Your chat messages are sent to the study’s model server');await click('Got it');expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 });
});

it('keeps unsaved survey answers on failure and retries the same participant/result',async()=>{
 seed({stage:'survey',messages:[{role:'user',text:'Hi'}],ratings:{0:4,1:4,2:4,3:4,4:4,5:4},comment:'Keep me'});
 const fetch=vi.fn().mockResolvedValueOnce(response({error:'Disk unavailable'},false)).mockResolvedValueOnce(response({saved:true}));vi.stubGlobal('fetch',fetch);
 render(<App/>);await click('Next scenario');expect(await screen.findByRole('alert')).toHaveTextContent('not been confirmed saved');
 expect(screen.getByRole('textbox')).toHaveValue('Keep me');await click('Next scenario');await screen.findByRole('button',{name:'Begin conversation'});
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(JSON.parse(fetch.mock.calls[1][1].body));
});

 it('shows the homepage again after reload and resumes only after agreement',async()=>{
 const fetch=mockReplies(question);const view=rawRender(<App/>);
 expect(screen.getByRole('button',{name:'I agree — continue'})).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Begin conversation'})).not.toBeInTheDocument();expect(fetch).not.toHaveBeenCalled();
 await click('I agree — continue');expect(screen.getByRole('button',{name:'Begin conversation'})).toBeInTheDocument();
 expect(JSON.parse(sessionStorage.getItem(KEY)).agreedAt).toBeTruthy();view.unmount();rawRender(<App/>);
 expect(screen.getByRole('button',{name:'I agree — continue'})).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Begin conversation'})).not.toBeInTheDocument();
 await click('I agree — continue');expect(screen.getByRole('button',{name:'Begin conversation'})).toBeInTheDocument();
 });

it('homepage preserves in-progress chat across repeated reloads until agreement',async()=>{
 seed({index:1,stage:'chat',messages:[{role:'user',text:'My own answer.'}],ratings:{0:3}});
 const fetch=mockReplies(question);const first=rawRender(<App/>);
 expect(screen.getByRole('button',{name:'I agree — continue'})).toBeInTheDocument();
 expect(screen.queryByText('My own answer.')).not.toBeInTheDocument();first.unmount();rawRender(<App/>);
 await click('I agree — continue');expect(screen.getByRole('heading',{name:'Agent 02'})).toBeInTheDocument();
 expect(screen.getByText('My own answer.')).toBeInTheDocument();expect(fetch).not.toHaveBeenCalled();
});
