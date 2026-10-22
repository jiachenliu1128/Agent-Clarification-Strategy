import React from 'react';

// The study assistant sometimes uses one or two Markdown asterisks for emphasis.
// Render both as bold without interpreting model text as HTML.
const emphasis = /(\*\*([^*\n]+)\*\*|\*([^*\n]+)\*)/g;

export function MessageText({ text }) {
  const value = String(text ?? '');
  const parts = [];
  let cursor = 0;
  for (const match of value.matchAll(emphasis)) {
    if (match.index > cursor) parts.push(value.slice(cursor, match.index));
    parts.push(<strong key={match.index}>{match[2] ?? match[3]}</strong>);
    cursor = match.index + match[0].length;
  }
  parts.push(value.slice(cursor));
  return <>{parts}</>;
}
