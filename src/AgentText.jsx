// Render assistant replies as readable Markdown while leaving participant text
// unchanged. Raw HTML is disabled, and images display as text to avoid remote loads.
import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export function AgentText({text}) {
  // Some model replies contain double-escaped newlines after JSON decoding.
  // Repair prose only; code spans/blocks may intentionally contain literal \\n.
  const formatted=text.split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((part,index)=>index%2?part:part.replace(/\\r\\n|\\n/g,'\n'))
    .join('');
  if(!formatted.trim())return null;
  return <div className="agent-markdown"><ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={{
    // Preserve useful link text without allowing model-generated HTML or images.
    a:({href,children})=><a href={href||undefined} target="_blank" rel="noopener noreferrer">{children}</a>,
    img:({alt})=><span>{alt||'Image'}</span>,
  }}>{formatted}</ReactMarkdown></div>;
}
