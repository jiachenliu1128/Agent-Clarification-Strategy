// Verify sharing errors fail safely without starting real tunnels or model requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

for (const [name, env, message] of [
  ['missing key does not block ngrok startup', { LLM_API_KEY: '', SHARE_PORT: '3002', PATH: '' }, /ngrok is not installed or not on PATH/],
  ['invalid port', { LLM_API_KEY: 'test-only', SHARE_PORT: 'not-a-port' }, /SHARE_PORT must/],
  ['reserved ngrok inspection port', { LLM_API_KEY: 'test-only', SHARE_PORT: '4040' }, /SHARE_PORT must/],
]) {
  test(`share fails clearly before starting services: ${name}`, () => {
    const result = spawnSync(process.execPath, ['scripts/share.js'], {
      env: { ...process.env, ...env }, encoding: 'utf8', timeout: 5000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.ok(!result.stdout.includes('Study is ready'));
    assert.ok(!result.stderr.includes('test-only'));
  });
}
