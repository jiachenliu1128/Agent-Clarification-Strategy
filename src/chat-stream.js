export async function readChatStream(response, onDelta, onWaiting = () => {}) {
  if (!response.ok) {
    const data = await response.json().catch(() => ({ error: 'Backend unavailable. Please retry.' }));
    throw new Error(data.error || 'Could not reach the assistant.');
  }
  if (!response.body) throw new Error('Streaming is unavailable. Please retry.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let reply;
  const accept = line => {
    if (!line.trim()) return;
    const event = JSON.parse(line);
    if (event.type === 'delta' && typeof event.text === 'string') onDelta(event.text);
    if (event.type === 'waiting' && Number.isInteger(event.seconds)) onWaiting(event.seconds);
    if (event.type === 'error') throw new Error(event.error || 'The assistant could not respond. Please retry.');
    if (event.type === 'done') reply = event.reply;
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        accept(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
      }
      if (done) break;
    }
    accept(buffer);
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
  if (typeof reply?.text !== 'string' || !Array.isArray(reply.questions) || typeof reply.finished !== 'boolean') {
    throw new Error(reply ? 'Invalid assistant response. Please retry.' : 'The response was interrupted. Please retry.');
  }
  return reply;
}
