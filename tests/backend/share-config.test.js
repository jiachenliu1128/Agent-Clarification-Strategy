import test from 'node:test';
import assert from 'node:assert/strict';
import { ngrokArguments } from '../../scripts/share-config.js';
test('fixed ngrok URL is passed as one argument and normalized',()=>{
 const args=ngrokArguments(3002,' https://assigned.ngrok-free.app/ ');
 assert.deepEqual(args.slice(-2),['--url','https://assigned.ngrok-free.app']);
 assert.ok(args.includes('http://127.0.0.1:3002'));
});
test('unset domain preserves default tunnel behavior',()=>{
 assert.ok(!ngrokArguments(3002).includes('--url'));
});
test('invalid or non-origin URLs are rejected',()=>{
 for(const url of ['bad','http://example.com','https://example.com/path','https://a:b@example.com','https://example.com?x=1','https://example.com:1234'])assert.throws(()=>ngrokArguments(3002,url),/NGROK_URL/);
});
