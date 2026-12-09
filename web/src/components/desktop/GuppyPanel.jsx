import React, { useRef } from 'react';
import GuppyConversation from '../shared/GuppyConversation.jsx';
export default function GuppyPanel({ fullPage, dockFits, width, maxWidth, onWidth, onFull, onClose, onOpenReference }) {
  const drag = useRef(null);
  const close = () => { onClose(); requestAnimationFrame(() => document.querySelector('[aria-label="Open GUPPI chat"]')?.focus()); };
  const clamp = value => onWidth(Math.max(320, Math.min(maxWidth, value)));
  return <>
    {!fullPage && <div role="separator" aria-label="Resize chat" aria-orientation="vertical" aria-valuemin={320} aria-valuemax={Math.floor(maxWidth)} aria-valuenow={Math.floor(width)} tabIndex={0} className="guppy-resizer" onKeyDown={event => { event.stopPropagation(); if (['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) { event.preventDefault(); clamp(event.key === 'Home' ? 320 : event.key === 'End' ? maxWidth : width + (event.key === 'ArrowLeft' ? 24 : -24)); } }} onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x:event.clientX,width,scale:Number(getComputedStyle(document.getElementById('root')).zoom)||1 }; }} onPointerMove={event => { if (drag.current) clamp(drag.current.width + (drag.current.x - event.clientX) / drag.current.scale); }} onPointerUp={() => {drag.current=null;}} onPointerCancel={() => {drag.current=null;}}/>}
    <section className={`guppy-panel${fullPage ? ' guppy-fullpage' : ''}`} style={fullPage ? undefined : {width}} role="region" aria-label="GUPPI chat" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
      <header className="guppy-header"><img src="/guppy.jpg" alt=""/><div><strong>GUPPI</strong><span>{fullPage && !dockFits ? 'Full-page chat keeps your workspace roomy' : 'Your conversation, alongside your work'}</span></div>
        {(!fullPage || dockFits) && <button type="button" aria-label={fullPage ? 'Dock chat' : 'Expand chat'} title={fullPage ? 'Dock chat' : 'Expand chat'} onClick={onFull}>{fullPage ? '◧' : '⤢'}</button>}
        <button type="button" aria-label="Close GUPPI chat" title="Back to workspace" onClick={close}>✕</button>
      </header>
      <GuppyConversation onOpenReference={onOpenReference}/>
    </section>
  </>;
}
