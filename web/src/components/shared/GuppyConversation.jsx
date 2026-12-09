import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '../../state/store.jsx';
import './guppy.css';

function PromptCard({ prompt, respond, connected }) {
  const [answer, setAnswer] = useState('');
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);
  const submit = async body => { if (busy) return; setBusy(true); try { await respond({ id: prompt.id, generation: prompt.generation, ...body }); } finally { setBusy(false); } };
  return <section className="guppy-prompt" aria-label={prompt.kind === 'approval' ? 'Action approval' : 'Question from GUPPI'}>
    <strong>{prompt.kind === 'approval' ? 'Your approval is needed' : 'GUPPI has a question'}</strong>
    <p>{prompt.question}</p>
    {prompt.command && <pre>{prompt.command}</pre>}
    {prompt.kind === 'approval' ? <div className="guppy-choice-list">
      {prompt.choices.includes('once') && <button disabled={busy || !connected} onClick={() => submit({ choice: 'once' })}>Allow once</button>}
      {prompt.choices.includes('deny') && <button disabled={busy || !connected} onClick={() => submit({ choice: 'deny' })}>Deny</button>}
    </div> : <>
      <div className="guppy-choice-list">{prompt.choices.map(choice => <button key={choice} disabled={busy || !connected} aria-pressed={prompt.multi ? selected.includes(choice) : undefined} onClick={() => prompt.multi ? setSelected(old => old.includes(choice) ? old.filter(item => item !== choice) : [...old, choice]) : submit({ answer: choice })}>{choice}</button>)}</div>
      <form onSubmit={event => { event.preventDefault(); submit({ answer: [selected.join(', '), answer.trim()].filter(Boolean).join(', ') }); }}>
        <label className="guppy-answer-label">{prompt.multi ? 'Your answer or additional details' : 'Or type your answer'}<input value={answer} maxLength={4000} disabled={busy || !connected} onChange={event => setAnswer(event.target.value)} /></label>
        <button disabled={busy || !connected || (!answer.trim() && !selected.length)} type="submit">Send answer</button>
      </form>
    </>}
  </section>;
}

function MessageText({ text, onOpenReference }) {
  const parts = [], pattern = /\[([^\]\n]{1,300})\]\(([^)\s]+)\)|(https:\/\/[^\s<>]+)/g;
  let cursor = 0, match;
  while ((match = pattern.exec(text))) {
    parts.push(text.slice(cursor, match.index));
    const label = match[1] || match[3], href = match[2] || match[3];
    let ref = null, safe = false;
    try {
      const internal = /^#ref\/(task|email|event)\/(.+)$/.exec(href);
      if (internal) ref = {type:internal[1],id:decodeURIComponent(internal[2]),title:label};
      else { const url = new URL(href); safe = url.protocol === 'https:' && !url.username && !url.password; }
    } catch { /* render unsupported markup as text */ }
    parts.push(ref ? <button type="button" className="guppy-inline-link" key={match.index} onClick={() => onOpenReference?.(ref)}>{label}</button> : safe ? <a key={match.index} href={href} target="_blank" rel="noopener noreferrer">{label}</a> : match[0]);
    cursor = pattern.lastIndex;
  }
  parts.push(text.slice(cursor)); return parts;
}

export default function GuppyConversation({ onOpenReference }) {
  const { guppy } = useStore();
  const scroll = useRef(null), restored = useRef(false), follow = useRef(guppy.readingPosition.current?.atBottom !== false);
  const [away, setAway] = useState(!follow.current);
  const lastFocused = useRef(-1);
  useEffect(() => { if(guppy.openRequest > 0 && guppy.workspaceReady && lastFocused.current !== guppy.openRequest) { document.getElementById('guppy-message')?.focus({preventScroll:true}); lastFocused.current=guppy.openRequest; } }, [guppy.openRequest,guppy.workspaceReady]);
  useEffect(() => { guppy.connect(); }, [guppy.connect]);
  const remember = element => {
    if (!element || !restored.current) return;
    const atBottom = element.scrollHeight - element.clientHeight - element.scrollTop < 32;
    const anchor = [...element.querySelectorAll('[data-message-id]')].find(node => node.offsetTop + node.offsetHeight > element.scrollTop);
    follow.current = atBottom; setAway(!atBottom);
    guppy.saveReadingPosition({atBottom,scrollTop:element.scrollTop,anchorId:anchor?.dataset.messageId,offset:anchor ? anchor.offsetTop-element.scrollTop : 0});
  };
  const restore = element => {
    const saved = guppy.readingPosition.current;
    if (saved?.atBottom !== false) element.scrollTop = element.scrollHeight;
    else { const anchor = [...element.querySelectorAll('[data-message-id]')].find(node=>node.dataset.messageId===saved.anchorId); element.scrollTop = anchor ? anchor.offsetTop-saved.offset : saved.scrollTop || 0; }
  };
  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element || !guppy.connected) return;
    if (!restored.current) { restore(element); restored.current = true; }
    else if (follow.current) element.scrollTop = element.scrollHeight;
  }, [guppy.connected, guppy.messages, guppy.partial, guppy.prompts, guppy.activity]);
  useLayoutEffect(() => {
    const element = scroll.current;
    const observer = new ResizeObserver(() => { if (restored.current) restore(element); });
    observer.observe(element);
    return () => { remember(element); observer.disconnect(); };
  }, [guppy.saveReadingPosition]);
  const jump = () => { follow.current = true; setAway(false); if (scroll.current) { scroll.current.scrollTop=scroll.current.scrollHeight; remember(scroll.current); } };
  const send = async text => { const value=typeof text==='string'?text:guppy.draft; if(value.trim()) { jump(); await guppy.send(value); } };
  return <div className="guppy-conversation" onKeyDown={event => { if(event.key!=='Escape')event.stopPropagation(); }}>
    <div className="guppy-connection" role="status">{guppy.connected ? 'Connected · conversation saved' : 'Connecting to GUPPI…'}</div>
    <div className="guppy-transcript" ref={scroll} onScroll={event=>remember(event.currentTarget)} role="log" aria-label="Conversation with GUPPI" aria-live={away?'off':'polite'} aria-relevant="additions">
      {guppy.hasOlder && <p className="guppy-empty">Showing the latest 200 messages. Earlier messages remain saved in Hermes.</p>}
      {!guppy.messages.length && !guppy.running && <p className="guppy-empty">Same GUPPI, right here. Ask about your tasks, calendar, or whatever needs sorting out.</p>}
      {guppy.messages.map((message,index)=><div key={`${message.id}-${index}`} data-message-id={message.id} className={`guppy-message${message.mine?' guppy-mine':''}`}><span className="guppy-sr-only">{message.mine?'You: ':'GUPPI: '}</span><MessageText text={message.text} onOpenReference={onOpenReference}/></div>)}
      {guppy.partial && <div className="guppy-message guppy-streaming"><MessageText text={guppy.partial} onOpenReference={onOpenReference}/></div>}
      {guppy.running && <p className="guppy-activity" role="status">{guppy.activity||'Thinking…'}</p>}
      {guppy.prompts.map(prompt=><PromptCard key={prompt.id} prompt={prompt} respond={guppy.respond} connected={guppy.connected}/>)}
    </div>
    {away && <button type="button" className="guppy-jump" onClick={jump}>Jump to latest ↓</button>}
    {guppy.error && <div className="guppy-error" role="alert">{guppy.error}<button type="button" onClick={guppy.reconnect}>Reconnect</button></div>}
    <div className="guppy-references">{guppy.references.map(ref=><span className="guppy-reference" key={ref.type+ref.id}><button type="button" title={`Open ${ref.type}: ${ref.title}`} onClick={()=>onOpenReference?.(ref)}>{ref.title}</button><button type="button" aria-label={`Remove reference: ${ref.title}`} onClick={()=>guppy.removeReference(ref.type,ref.id)}>×</button></span>)}</div>
    {guppy.draftError && <div className="guppy-error" role="alert">{guppy.draftError}{guppy.draftStatus === 'conflict' ? <button type="button" onClick={()=>{if(window.confirm('Replace the text here with the saved draft from the other tab? Copy anything you want to keep first.'))guppy.reloadDraft();}}>Load saved draft</button> : <button type="button" onClick={guppy.retryDraft}>Retry draft save</button>}</div>}
    {guppy.messages.length===0 && <div className="guppy-chips">{['What needs attention?','Summarize my week','Turn notes into tasks'].map(text=><button key={text} disabled={!guppy.connected||guppy.running||!guppy.workspaceReady} onClick={()=>send(text)}>{text}</button>)}</div>}
    <form className="guppy-composer" onSubmit={event=>{event.preventDefault();send();}}>
      <label className="guppy-sr-only" htmlFor="guppy-message">Message GUPPI</label>
      <textarea id="guppy-message" placeholder="Ask GUPPI…" rows={2} maxLength={16000} disabled={!guppy.workspaceReady} value={guppy.draft} onChange={event=>guppy.setDraft(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();send();}}}/>
      {guppy.running?<button type="button" className="guppy-send" disabled={!guppy.connected} onClick={guppy.stop}>Stop</button>:<button type="submit" className="guppy-send" disabled={!guppy.connected||!guppy.workspaceReady||!guppy.draft.trim()}>Send</button>}
    </form>
    <div className="guppy-draft-status" role="status">{guppy.draftStatus==='saved'?'Draft saved':guppy.draftStatus==='saving'?'Saving draft…':guppy.draftStatus==='loading'?'Loading draft…':'Draft needs attention'}</div>
    <p className="guppy-footer">Same memory and tools. Separate conversation from Telegram.</p>
  </div>;
}
