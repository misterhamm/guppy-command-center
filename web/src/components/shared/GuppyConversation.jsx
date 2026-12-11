import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '../../state/store.jsx';
import './guppy.css';
import ChatMarkdown from './ChatMarkdown.jsx';
import VoiceCheck from './VoiceCheck.jsx';
import VoiceChat from './VoiceChat.jsx';

function ChatImages({images=[],onRemove}) {
  if(!images.length)return null;
  return <div className={`guppy-images cc-scrollbar${onRemove?' guppy-image-drafts':''}`} aria-label={onRemove?'Images attached to draft':'Attached images'}>{images.filter(image=>/^[a-f0-9-]{36}$/.test(image.id)).map(image=><div className="guppy-image-preview" key={image.id}>
    <a href={'/api/guppy/images/'+encodeURIComponent(image.id)} target="_blank" rel="noreferrer"><img src={'/api/guppy/images/'+encodeURIComponent(image.id)} alt={`Attached image: ${image.name}`} width="144" height="96" loading="lazy" referrerPolicy="no-referrer"/></a>
    <span title={image.name}>{image.name}</span>{onRemove&&<button type="button" aria-label={`Remove attached image: ${image.name}`} onClick={()=>onRemove(image.id)}>×</button>}
  </div>)}</div>;
}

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

export default function GuppyConversation({ onOpenReference }) {
  const { guppy, textScale } = useStore();
  const referenceHandler = useRef(onOpenReference); referenceHandler.current = onOpenReference;
  const openReference = useCallback(reference => referenceHandler.current?.(reference), []);
  const imageInput=useRef(null),composerInput=useRef(null);
  const fitComposer=useCallback(()=>{
    const input=composerInput.current;if(!input)return;
    const scrollTop=input.scrollTop,atBottom=input.scrollHeight-input.clientHeight-scrollTop<24;
    input.style.overflowY='hidden';input.style.height='auto';
    const style=getComputedStyle(input),minimum=parseFloat(style.minHeight)||44,maximum=parseFloat(style.maxHeight)||140;
    const height=Math.min(maximum,Math.max(minimum,input.scrollHeight));
    input.style.height=height+'px';input.style.overflowY=input.scrollHeight>height+1?'auto':'hidden';
    input.scrollTop=atBottom?input.scrollHeight:scrollTop;
  },[]);
  useLayoutEffect(()=>fitComposer(),[fitComposer,guppy.draft,guppy.workspaceReady]);
  useLayoutEffect(()=>{
    const input=composerInput.current;if(!input)return;let width=input.clientWidth,alive=true;
    const observer=new ResizeObserver(()=>{const next=input.clientWidth;if(next!==width){width=next;fitComposer();}});
    observer.observe(input);document.fonts?.ready.then(()=>{if(alive)fitComposer();});
    return()=>{alive=false;observer.disconnect();};
  },[fitComposer]);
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
  const send = async text => { const value=typeof text==='string'?text:guppy.draft; if(value.trim() || guppy.images.length) { jump(); await guppy.send(value); } };
  const renderPrompts=()=>guppy.prompts.map(prompt=><PromptCard key={prompt.id} prompt={prompt} respond={guppy.respond} connected={guppy.connected}/>);
  return <div className="guppy-conversation" onKeyDown={event => { if(event.key!=='Escape')event.stopPropagation(); }}>
    <div className="guppy-connection" title="Same GUPPI profile, memory, and tools. This conversation is separate from other chats."><span role="status">{guppy.connected ? 'Connected · conversation saved' : 'Connecting to GUPPI…'}</span><div className="guppy-voice-controls"><VoiceChat textScale={textScale} guppy={guppy} renderPrompts={renderPrompts}/><VoiceCheck/></div></div>
    <div className="guppy-transcript cc-scrollbar" ref={scroll} onScroll={event=>remember(event.currentTarget)} role="log" aria-label="Conversation with GUPPI" aria-live={away?'off':'polite'} aria-relevant="additions">
      {guppy.hasOlder && <p className="guppy-empty">Showing recent messages. Earlier messages remain saved in Hermes.</p>}
      {!guppy.messages.length && !guppy.running && <p className="guppy-empty">Same GUPPI, right here. Ask about your tasks, calendar, or whatever needs sorting out.</p>}
      {guppy.messages.map((message,index)=><div key={`${message.id}-${index}`} data-message-id={message.id} className={`guppy-message${message.mine?' guppy-mine':''}`}><span className="guppy-sr-only">{message.mine?'You: ':'GUPPI: '}</span><ChatMarkdown text={message.text} onOpenReference={openReference}/><ChatImages images={message.images}/></div>)}
      {guppy.partial && <div className="guppy-message guppy-streaming"><ChatMarkdown text={guppy.partial} onOpenReference={openReference}/></div>}
      {guppy.running && <p className="guppy-activity" role="status">{guppy.activity||'Thinking…'}</p>}
      {renderPrompts()}
    </div>
    {away && <button type="button" className="guppy-jump" onClick={jump}>Jump to latest ↓</button>}
    {guppy.error && <div className="guppy-error" role="alert">{guppy.error}<button type="button" onClick={guppy.reconnect}>Reconnect</button></div>}
    <div className="guppy-references">{guppy.references.map(ref=><span className="guppy-reference" key={ref.type+ref.id}><button type="button" title={`Open ${ref.type}: ${ref.title}`} onClick={()=>onOpenReference?.(ref)}>{ref.title}</button><button type="button" aria-label={`Remove reference: ${ref.title}`} onClick={()=>guppy.removeReference(ref.type,ref.id)}>×</button></span>)}</div>
    {guppy.draftError && <div className="guppy-error" role="alert">{guppy.draftError}{guppy.draftStatus === 'conflict' ? <button type="button" onClick={()=>{if(window.confirm('Replace this draft (text and images) with the saved draft from the other tab? Copy anything you want to keep first.'))guppy.reloadDraft();}}>Load saved draft</button> : <button type="button" onClick={guppy.retryDraft}>Retry draft save</button>}</div>}
    {guppy.messages.length===0 && !guppy.images.length && !guppy.imageUploading && <div className="guppy-chips">{['What needs attention?','Summarize my week','Turn notes into tasks'].map(text=><button key={text} disabled={!guppy.connected||guppy.running||!guppy.workspaceReady} onClick={()=>send(text)}>{text}</button>)}</div>}
    <ChatImages images={guppy.images} onRemove={guppy.removeImage}/>
    {guppy.imageError&&<div className="guppy-error" role="alert">{guppy.imageError}</div>}
    <form className="guppy-composer" onSubmit={event=>{event.preventDefault();send();}}>
      <label className="guppy-sr-only" htmlFor="guppy-message">Message GUPPI</label>
      <input ref={imageInput} className="guppy-file-input" type="file" accept="image/png,image/jpeg,image/webp" multiple aria-label="Choose chat images" onChange={event=>{const files=Array.from(event.target.files);event.target.value='';if(files.length)guppy.attachImages(files);}}/>
      <button type="button" className="guppy-attach" aria-label="Attach image" title="Paste or choose PNG, JPEG, or WebP images (5 MB each, up to four)" disabled={!guppy.workspaceReady||guppy.imageUploading||guppy.images.length>=4} onClick={()=>imageInput.current?.click()}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M8 12.5l6.5-6.5a3 3 0 014.2 4.2l-8.3 8.3a5 5 0 01-7.1-7.1l8-8M6 14.5l8-8"/></svg></button>
      <textarea ref={composerInput} className="cc-scrollbar" id="guppy-message" onPaste={event=>{const files=Array.from(event.clipboardData.files).filter(file=>file.type.startsWith('image/'));if(!files.length)return;event.preventDefault();const text=event.clipboardData.getData('text/plain');if(text){const input=event.currentTarget,start=input.selectionStart,end=input.selectionEnd;guppy.setDraft(guppy.draft.slice(0,start)+text+guppy.draft.slice(end));requestAnimationFrame(()=>input.setSelectionRange(start+text.length,start+text.length));}guppy.attachImages(files);}} placeholder="Ask GUPPI…" rows={1} maxLength={16000} disabled={!guppy.workspaceReady} value={guppy.draft} onChange={event=>guppy.setDraft(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();send();}}}/>
      {guppy.running?<button type="button" className="guppy-send" disabled={!guppy.connected} onClick={guppy.stop}>Stop</button>:<button type="submit" className="guppy-send" disabled={!guppy.connected||!guppy.workspaceReady||guppy.imageUploading||(!guppy.draft.trim()&&!guppy.images.length)}>Send</button>}
    </form>
    <div className="guppy-draft-status" role="status">{guppy.imageUploading?'Uploading image…':guppy.draftStatus==='saved'?'Draft saved':guppy.draftStatus==='saving'?'Saving draft…':guppy.draftStatus==='loading'?'Loading draft…':'Draft needs attention'}</div>
  </div>;
}
