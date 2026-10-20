// SQLite compatibility checks for the researcher export tooling.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openStore } from '../../server/storage.js';
import { pythonExecutable } from '../../scripts/setup-utils.js';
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

test('Node researcher tooling reads rounds saved by the Python API store',()=>{
 const dir=mkdtempSync(join(tmpdir(),'clarity-python-'));let store;
 try {
  const root=fileURLToPath(new URL('../../',import.meta.url));
  const path=join(dir,'study.sqlite');
  const save=spawnSync(pythonExecutable(root),['-c',
   'import json,sys; from backend.storage import ResultStore; s=ResultStore(sys.argv[1]); s.save(sys.argv[2],json.loads(sys.argv[3])); s.close()',
   path,randomUUID(),JSON.stringify(result)],{cwd:root,encoding:'utf8'});
  assert.equal(save.status,0,save.stderr);
  store=openStore(path);
  assert.deepEqual(store.export()[0].result,result);
 }finally{store?.close();rmSync(dir,{recursive:true,force:true});}
});
