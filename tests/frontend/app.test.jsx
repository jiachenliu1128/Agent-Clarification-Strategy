import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within, waitFor, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../src/main';
import { scenarios } from '../../src/data';

const KEY='clarity-live-v2';
const SESSION='11111111-1111-4111-8111-111111111111';
const question={text:'Let’s understand your needs.',questions:['What is your budget?','What matters most?'],finished:false};
const final={text:'Here is your personalized plan.',questions:[],finished:true};
function response(body,ok=true){return {ok,json:async()=>body};}
function mockReplies(...replies){
 const fetch=vi.fn(url=>Promise.resolve(response(url==='/api/reflection'||url==='/api/end'?{saved:true}:replies.shift())));
 vi.stubGlobal('fetch',fetch);
 return fetch;
}
function seed(overrides={}){
 sessionStorage.setItem(KEY,JSON.stringify({sessionId:SESSION,index:0,stage:'intro',messages:[],turn:0,finished:false,results:[],ratings:{},comment:'',...overrides}));
}
const click=async name=>userEvent.click(screen.getByRole('button',{name,exact:true}));
async function start(){await click('Begin conversation');await screen.findByText('Let’s understand your needs.');}
function requests(fetch){return fetch.mock.calls.filter(([url])=>url==='/api/chat').map(([,options])=>JSON.parse(options.body));}
function reflectionRequests(fetch){return fetch.mock.calls.filter(([url])=>url==='/api/reflection').map(([,options])=>JSON.parse(options.body));}
function endRequests(fetch){return fetch.mock.calls.filter(([url])=>url==='/api/end').map(([,options])=>JSON.parse(options.body));}
async function rate(value='4'){
 for(const group of screen.getAllByRole('group'))await userEvent.click(within(group).getByRole('radio',{name:value,exact:true}));
}

describe('Scenario briefing and conversation',()=>{
 it.each(scenarios.map((s,index)=>[s.id,index,s.opening]))('%s sends the correct automatic opening and isolated scenario',async(id,index,opening)=>{
  seed({index});const fetch=mockReplies(question);render(<App/>);
  expect(screen.getByText(opening,{exact:false})).toBeInTheDocument();
  await start();
  expect(requests(fetch)).toEqual([{sessionId:SESSION,scenarioId:id,messages:[{role:'user',text:opening,auto:true,action:'opening'}]}]);
  expect(screen.getByRole('heading',{name:`Agent 0${index+1}`})).toBeInTheDocument();
  expect(screen.getAllByRole('button',{name:'refuse to answer'})).toHaveLength(2);
 });
 it('sends typed messages, completes, and supports a follow-up',async()=>{
  const fetch=mockReplies(question,final,{...final,text:'Updated plan.'});render(<App/>);await start();
  const input=screen.getByRole('textbox',{name:'Your message'});
  await userEvent.type(input,'A relaxed trip.');await click('Send message');
  await screen.findByText(final.text);
  expect(requests(fetch)[1].messages.at(-1).text).toBe('A relaxed trip.');
  expect(requests(fetch)[1].messages.at(-1).action).toBe('answer');
  expect(screen.getByRole('button',{name:'Continue to reflection'})).toBeEnabled();
  await userEvent.type(input,'Please revise the second day.{Enter}');
  await screen.findByText('Updated plan.');expect(fetch).toHaveBeenCalledTimes(3);
  expect(requests(fetch)[2].messages.at(-1).action).toBe('followup');
 });
 it('blocks empty messages, preserves Shift+Enter and IME composition, and fills example answers',async()=>{
  const fetch=mockReplies(question);render(<App/>);await start();
  const input=screen.getByRole('textbox',{name:'Your message'});
  expect(screen.getByRole('button',{name:'Send message'})).toBeDisabled();
  await userEvent.type(input,'   ');fireEvent.keyDown(input,{key:'Enter'});expect(fetch).toHaveBeenCalledTimes(1);
  fireEvent.change(input,{target:{value:'A note'}});
  fireEvent.keyDown(input,{key:'Enter',shiftKey:true});
  fireEvent.keyDown(input,{key:'Enter',isComposing:true});expect(fetch).toHaveBeenCalledTimes(1);
  await click('Use an example answer');expect(input).toHaveValue(scenarios[0].samples[0]);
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
 it.each([['Skip questions','I prefer to skip this question.'],['Proceed with what I shared','Please proceed with the information available.']])('%s sends the control message',async(button,text)=>{
  const fetch=mockReplies(question,final);render(<App/>);await start();await click(button);await screen.findByText(final.text);
  expect(requests(fetch)[1].messages.at(-1).text).toBe(text);
  expect(requests(fetch)[1].messages.at(-1).action).toBe(button.startsWith('Skip')?'skip':'proceed');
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
  expect(requests(fetch)[1].retry).toBe(true);
  expect(requests(fetch)[0].messages).toEqual(requests(fetch)[1].messages);expect(screen.getAllByText(scenarios[0].opening,{exact:true})).toHaveLength(1);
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
 it.each(['{bad json',JSON.stringify({index:99,stage:'intro'}),JSON.stringify({index:0,stage:'chat'})])('ignores invalid saved state: %s',value=>{
  sessionStorage.setItem(KEY,value);render(<App/>);expect(screen.getByRole('button',{name:'Begin conversation'})).toBeInTheDocument();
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
  expect(reflectionRequests(fetch)).toHaveLength(1);expect(reflectionRequests(fetch)[0].comment).toBe('Helpful experience.');
  expect(endRequests(fetch)).toHaveLength(2);expect(endRequests(fetch)[0].endReason).toBe('early_end');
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
  expect(exported.map(r=>r.condition)).toEqual(['batch','sequential','batch','sequential']);expect(exported[3].ratings['5']).toBe(4);
  expect(reflectionRequests(fetch)).toHaveLength(4);
  expect(endRequests(fetch).map(r=>r.endReason)).toEqual(['completed','completed','completed','completed']);
  await click('Start again');await click('Close dialog');expect(screen.getByText('Thank you for sharing your perspective.')).toBeInTheDocument();
  await click('Start again');await userEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Start again'}));
  expect(screen.getByRole('button',{name:'Begin conversation'})).toBeInTheDocument();expect(JSON.parse(sessionStorage.getItem(KEY)).results).toEqual([]);
 });
 it('keeps ratings and conversation on screen when database save fails, then retries',async()=>{
  const fetch=vi.fn((url)=>Promise.resolve(response(url==='/api/reflection'?{error:'Database unavailable.'}:url==='/api/end'?{saved:true}:final,url!=='/api/reflection')));
  vi.stubGlobal('fetch',fetch);render(<App/>);await click('Begin conversation');await screen.findByText(final.text);
  await click('Continue to reflection');await rate();await click('Next scenario');
  expect(await screen.findByRole('alert')).toHaveTextContent('Database unavailable.');
  expect(screen.getByRole('heading',{name:'How did that feel?'})).toBeInTheDocument();
  expect(screen.getAllByRole('radio',{checked:true})).toHaveLength(6);
  fetch.mockImplementation(url=>Promise.resolve(response(url==='/api/reflection'||url==='/api/end'?{saved:true}:final)));
  await click('Next scenario');await screen.findByRole('button',{name:'Begin conversation'});
  expect(reflectionRequests(fetch)).toHaveLength(2);
 });
 it('help can be opened and dismissed without altering progress',async()=>{
  render(<App/>);await click('How it works');expect(screen.getByRole('dialog')).toHaveTextContent('Your chat messages are sent through the backend');await click('Got it');expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 });
});
