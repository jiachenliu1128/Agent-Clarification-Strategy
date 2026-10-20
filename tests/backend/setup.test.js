// Test installer runtime selection and preservation of local environment settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { supportedNode, createEnvironment, pythonExecutable } from '../../scripts/setup-utils.js';
test('setup accepts supported runtimes and rejects incompatible versions',()=>{
 for(const version of ['22.13.0','24.2.0','26.0.0'])assert.equal(supportedNode(version),true);
 for(const version of ['18.0.0','20.19.0','22.12.0','23.0.0','25.0.0'])assert.equal(supportedNode(version),false);
});

// Sharing and installation must use the same Python environment on each platform.
test('repo-local Python path handles Unix and Windows layouts',()=>{
 assert.equal(pythonExecutable('/repo','linux'),join('/repo','.venv','bin','python'));
 assert.equal(pythonExecutable('/repo','win32'),join('/repo','.venv','Scripts','python.exe'));
});
test('setup creates an empty environment once and never overwrites local settings',()=>{
 const dir=mkdtempSync(join(tmpdir(),'clarity-setup-'));
 try {
  assert.equal(createEnvironment(dir),true);
  assert.equal(readFileSync(join(dir,'.env'),'utf8'),'');
  writeFileSync(join(dir,'.env'),'LOCAL_SETTING=preserve\n');
  assert.equal(createEnvironment(dir),false);
  assert.equal(readFileSync(join(dir,'.env'),'utf8'),'LOCAL_SETTING=preserve\n');
 }finally{rmSync(dir,{recursive:true,force:true});}
});
