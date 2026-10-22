import test from 'node:test';
import assert from 'node:assert/strict';
import { streamedText } from '../../server/streamed-text.js';

test('extracts only a complete, decoded text prefix even when JSON fields arrive out of order', () => {
  const reply = { questions: [], finished: true, text: 'Line one\nLine "two" 😀' };
  const raw = JSON.stringify(reply);
  const prefixes = Array.from({ length: raw.length }, (_, i) => streamedText(raw.slice(0, i + 1)));
  assert.equal(prefixes.at(-1), reply.text);
  for (const prefix of prefixes) assert.ok(reply.text.startsWith(prefix));
  assert.equal(streamedText('{"text":"unfinished\\u12'), 'unfinished');
});
