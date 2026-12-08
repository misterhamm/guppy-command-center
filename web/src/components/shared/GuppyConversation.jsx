import React, { useEffect, useRef, useState } from 'react';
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

export default function GuppyConversation({ selectedTask }) {
  const { guppy } = useStore();
  const [input, setInput] = useState('');
  const scroll = useRef(null);
  useEffect(() => { guppy.connect(); }, [guppy.connect]);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [guppy.messages, guppy.partial, guppy.prompts, guppy.activity]);
  const send = async text => {
    const value = typeof text === 'string' ? text : input;
    if (!value.trim()) return;
    if (await guppy.send(value, selectedTask ? { selectedTask } : {})) setInput(current => current === value ? '' : current);
  };
  return <div className="guppy-conversation" onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation(); }}>
    <div className="guppy-connection" role="status">{guppy.connected ? 'Connected · conversation saved' : 'Connecting to GUPPI…'}</div>
    <div className="guppy-transcript" ref={scroll} role="log" aria-label="Conversation with GUPPI" aria-live="polite" aria-relevant="additions">
      {guppy.hasOlder && <p className="guppy-empty">Showing the latest 200 messages. Earlier messages remain saved in Hermes.</p>}
      {!guppy.messages.length && !guppy.running && <p className="guppy-empty">Same GUPPI, right here. Ask about your tasks, calendar, or whatever needs sorting out.</p>}
      {guppy.messages.map((message, index) => <div key={`${message.id}-${index}`} className={`guppy-message${message.mine ? ' guppy-mine' : ''}`}><span className="guppy-sr-only">{message.mine ? 'You: ' : 'GUPPI: '}</span>{message.text}</div>)}
      {guppy.partial && <div className="guppy-message guppy-streaming">{guppy.partial}</div>}
      {guppy.running && <p className="guppy-activity" role="status">{guppy.activity || 'Thinking…'}</p>}
      {guppy.prompts.map(prompt => <PromptCard key={prompt.id} prompt={prompt} respond={guppy.respond} connected={guppy.connected} />)}
    </div>
    {guppy.error && <div className="guppy-error" role="alert">{guppy.error}<button type="button" onClick={guppy.reconnect}>Reconnect</button></div>}
    {guppy.messages.length === 0 && <div className="guppy-chips">{['What needs attention?', 'Summarize my week', 'Turn notes into tasks'].map(text => <button key={text} disabled={!guppy.connected || guppy.running} onClick={() => send(text)}>{text}</button>)}</div>}
    <form className="guppy-composer" onSubmit={event => { event.preventDefault(); send(); }}>
      <label className="guppy-sr-only" htmlFor="guppy-message">Message GUPPI</label>
      <textarea id="guppy-message" placeholder="Ask GUPPI…" rows={2} maxLength={16000} value={input} onChange={event => setInput(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); } }} />
      {guppy.running ? <button type="button" className="guppy-send" disabled={!guppy.connected} onClick={guppy.stop}>Stop</button> : <button type="submit" className="guppy-send" disabled={!guppy.connected || !input.trim()}>Send</button>}
    </form>
    <p className="guppy-footer">Same memory and tools. Separate conversation from Telegram.</p>
  </div>;
}
