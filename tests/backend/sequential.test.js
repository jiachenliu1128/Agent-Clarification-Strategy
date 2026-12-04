import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeConversation,validateAgentReply} from '../../server/clarification.js';
const opening={role:'user',text:'Plan a trip.',action:'opening'};
const final={text:'Final plan.',questions:[],finished:true};
function history(count,action='answer'){
 return [opening,...Array.from({length:count},(_,i)=>[
  {role:'assistant',text:'Next.',questions:[`Detail ${i+1}?`],finished:false},
  {role:'user',text:action==='refuse'?'I refuse to answer this question':'My answer.',action,...(action==='refuse'?{refusedQuestion:`Detail ${i+1}?`}:{})},
 ]).flat()];
}
test('sequential requires one question on each of six turns and rejects early final answers',()=>{
 for(let count=0;count<6;count++){
  const policy=analyzeConversation(history(count),'sequential');
  assert.equal(policy.mustClarify,true);
  assert.throws(()=>validateAgentReply(final,policy));
  assert.doesNotThrow(()=>validateAgentReply({text:'Next.',questions:[`Detail ${count+1}?`],finished:false},policy));
 }
 const policy=analyzeConversation(history(6),'sequential');
 assert.equal(policy.mustFinish,true);
 assert.doesNotThrow(()=>validateAgentReply(final,policy));
 assert.throws(()=>validateAgentReply({text:'Next.',questions:['Seventh?'],finished:false},policy));
});
test('refusals and skips count toward six, while proceeding explicitly allows an early final',()=>{
 for(const action of ['refuse','skip']){
  assert.equal(analyzeConversation(history(5,action),'sequential').mustClarify,true);
  assert.equal(analyzeConversation(history(6,action),'sequential').mustFinish,true);
 }
 const messages=history(2);messages.at(-1).action='proceed';
 const policy=analyzeConversation(messages,'sequential');
 assert.equal(policy.mustClarify,false);
 assert.doesNotThrow(()=>validateAgentReply(final,policy));
});

test('sequential rejects multiple visible questions in one field and questions in final text',()=>{
 assert.throws(()=>validateAgentReply({text:'',questions:['Your budget? Your dates?'],finished:false},analyzeConversation(history(0),'sequential')));
 assert.throws(()=>validateAgentReply({text:'What else would you like?',questions:[],finished:true},analyzeConversation(history(6),'sequential')));
});
