// Read the first top-level `text` JSON string while the rest of the object is still arriving.
// Only complete escape sequences are shown; the full object is parsed and validated later.
export function streamedText(raw) {
  let depth = 0;
  let key = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '{' || ch === '[') { depth++; continue; }
    if (ch === '}' || ch === ']') { depth--; continue; }
    if (ch === ',' && depth === 1) { key = null; continue; }
    if (ch !== '"') continue;
    const start = ++i;
    let escaped = false;
    for (; i < raw.length; i++) {
      if (escaped) { escaped = false; continue; }
      if (raw[i] === '\\') { escaped = true; continue; }
      if (raw[i] === '"') break;
    }
    const complete = i < raw.length;
    const encoded = raw.slice(start, i);
    if (depth !== 1) continue;
    if (key === null) {
      if (!complete) break;
      try { key = JSON.parse(`"${encoded}"`); } catch { return ''; }
      continue;
    }
    if (key === 'text') {
      // An incomplete JSON escape at a chunk boundary must wait for the next chunk.
      let safe = encoded;
      if (!complete) {
        const trailing = safe.match(/\\(?:u[0-9a-fA-F]{0,3})?$/);
        if (trailing) safe = safe.slice(0, -trailing[0].length);
      }
      try { return JSON.parse(`"${safe}"`); } catch { return ''; }
    }
    key = null;
  }
  return '';
}
