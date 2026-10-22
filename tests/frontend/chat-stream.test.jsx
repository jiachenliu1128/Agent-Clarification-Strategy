import { describe, expect, it } from 'vitest';
import { readChatStream } from '../../src/chat-stream';

function replyStream(parts) {
  return {
    ok: true,
    body: new ReadableStream({
      start(controller) {
        for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
        controller.close();
      },
    }),
  };
}

describe('chat stream', () => {
  it('shows text deltas across network chunk boundaries and returns the validated final reply', async () => {
    const shown = [];
    const waiting = [];
    const response = replyStream([
      '{"type":"start"}\n{"type":"waiting","seconds":5}\n{"type":"delta","text":"Hel',
      'lo"}\n{"type":"delta","text":" there"}\n',
      '{"type":"done","reply":{"text":"Hello there","questions":[],"finished":true}}\n',
    ]);
    expect(await readChatStream(response, text => shown.push(text), seconds => waiting.push(seconds))).toEqual({ text: 'Hello there', questions: [], finished: true });
    expect(shown).toEqual(['Hello', ' there']);
    expect(waiting).toEqual([5]);
  });

  it('rejects an interrupted stream even when partial text was shown', async () => {
    const shown = [];
    const response = replyStream(['{"type":"delta","text":"Partial"}\n']);
    await expect(readChatStream(response, text => shown.push(text))).rejects.toThrow('interrupted');
    expect(shown).toEqual(['Partial']);
  });
});
