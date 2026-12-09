import React, { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';

const plugins = [remarkGfm, remarkBreaks];
function referenceFromUrl(href) {
  const match = /^#ref\/(task|email|event)\/(.+)$/.exec(href || '');
  if (!match) return null;
  try {
    const id = decodeURIComponent(match[2]);
    return id && id.length <= 300 && !/[\x00-\x1f\x7f]/.test(id) ? { type: match[1], id, title: 'Referenced item' } : null;
  } catch { return null; }
}
function safeUrl(href) {
  if (!href || /[\x00-\x20\x7f]/.test(href)) return undefined;
  if (referenceFromUrl(href)) return href;
  try { const url = new URL(href); return url.protocol === 'https:' && !url.username && !url.password ? href : undefined; }
  catch { return undefined; }
}
function ChatMarkdown({ text, onOpenReference }) {
  return <div className="guppy-markdown"><ReactMarkdown remarkPlugins={plugins} urlTransform={safeUrl} components={{
    a: ({ href, children }) => {
      const reference = referenceFromUrl(href);
      if (reference) return <button type="button" className="guppy-inline-link" onClick={() => onOpenReference?.(reference)}>{children}</button>;
      return href ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <>{children}</>;
    },
    // Remote images can be tracking pixels. Keep descriptions without making requests.
    img: ({ alt }) => <span className="guppy-image-description">[Image{alt ? `: ${alt}` : ''}]</span>,
    table: ({ children }) => <div className="guppy-table-scroll"><table>{children}</table></div>,
    // Preserve list semantics when explicit bullets replace native marker painting.
    ul: ({ children, className }) => <ul role="list" className={className}>{children}</ul>,
  }}>{text}</ReactMarkdown></div>;
}
// Completed history must not be reparsed on every streamed token/activity update.
export default memo(ChatMarkdown);
