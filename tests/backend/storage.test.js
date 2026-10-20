import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openStore } from '../../server/storage.js';
import { createApp } from '../../server/app.js';
const result={scenario:'paris',condition:'batch',messages:[{role:'user',text:'A trip please.'},{role:'assistant',text:'A plan.',questions:[]}],ratings:{0:4,1:4,2:4,3:4,4:4,5:4},comment:'Useful.'};
test('SQLite persists across reopen, isolates participants, deduplicates and prevents overwrite',()=>{
 const dir=mkdtempSync(join(tmpdir(),'clarity-'));let store;
 try {
  const path=join(dir,'study.sqlite');store=openStore(path);const id=randomUUID();
  store.save(id,result);store.save(id,result);assert.equal(store.export().length,1);
  assert.throws(()=>store.save(id,{...result,comment:'changed'}));
  store.save(randomUUID(),result);store.close();store=openStore(path);
  assert.equal(store.export().length,2);assert.deepEqual(store.export()[0].result,result);
 }finally{store?.close();rmSync(dir,{recursive:true,force:true});}
});
test('result API validates, saves, supports retry, allows configured HTTPS origin and denies reads',async t=>{
 const store=openStore(':memory:');const server=createApp({store,publicOrigin:'https://study.example'}).listen(0,'127.0.0.1');
 await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
 t.after(()=>{server.close();server.closeAllConnections();store.close();});
 const url=`http://127.0.0.1:${server.address().port}`;
 const post=body=>fetch(url+'/api/results',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://study.example'},body:JSON.stringify(body)});
 const body={participantId:randomUUID(),result};
 assert.equal((await post(body)).status,200);assert.equal((await post(body)).status,200);assert.equal(store.export().length,1);
 assert.equal((await post({...body,result:{...result,comment:'changed'}})).status,409);
 assert.equal((await post({...body,participantId:'bad'})).status,400);
 assert.equal((await post({...body,result:{...result,ratings:{0:7}}})).status,400);
 assert.equal((await post({...body,result:{...result,condition:'sequential'}})).status,400);
 assert.equal((await fetch(url+'/api/results')).status,404);
 assert.equal((await fetch(url+'/data/study.sqlite')).status,404);
});
