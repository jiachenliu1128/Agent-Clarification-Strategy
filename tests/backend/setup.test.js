import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { supportedNode, createEnvironment } from '../../scripts/setup-utils.js';
test('setup accepts supported runtimes and rejects incompatible versions',()=>{
 for(const version of ['22.13.0','24.2.0','26.0.0'])assert.equal(supportedNode(version),true);
 for(const version of ['18.0.0','20.19.0','22.12.0','23.0.0','25.0.0'])assert.equal(supportedNode(version),false);
});
test('setup creates a template environment once and never overwrites local settings',()=>{
 const dir=mkdtempSync(join(tmpdir(),'clarity-setup-'));
 try {
  writeFileSync(join(dir,'.env.example'),'OPENAI_API_KEY=\n');
  assert.equal(createEnvironment(dir),true);
  assert.equal(readFileSync(join(dir,'.env'),'utf8'),'OPENAI_API_KEY=\n');
  writeFileSync(join(dir,'.env'),'LOCAL_SETTING=preserve\n');
  assert.equal(createEnvironment(dir),false);
  assert.equal(readFileSync(join(dir,'.env'),'utf8'),'LOCAL_SETTING=preserve\n');
 }finally{rmSync(dir,{recursive:true,force:true});}
});
