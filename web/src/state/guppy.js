import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';

const initial = { messages: [], partial: '', prompts: [], running: false, connected: false, activity: '', error: '', hasOlder: false };
export function useGuppyChat(context) {
  const [state, setState] = useState(initial);
  const [active, setActive] = useState(false);
  const [revision, setRevision] = useState(0);
  const contextRef = useRef(context); contextRef.current = context;
  const posting = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const snapshot = useCallback(data => setState(old => ({ ...old, ...data, connected: true, error: '', partial: data.running ? old.partial : '', activity: data.running ? old.activity : '' })), []);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const stream = new EventSource('/api/guppy/events');
    stream.onmessage = event => {
      if (!alive) return;
      let data; try { data = JSON.parse(event.data); } catch { return; }
      switch (data.type) {
        case 'snapshot': snapshot(data); break;
        case 'delta': setState(old => ({ ...old, running: true, partial: data.text === null ? old.partial + (old.partial ? '\n\n' : '') : old.partial + data.text })); break;
        case 'accepted': setState(old => ({ ...old, running: true, partial: '', activity: 'Thinking…', messages: [...old.messages, { id: crypto.randomUUID(), mine: true, text: data.text }] })); break;
        case 'activity': setState(old => ({ ...old, activity: data.text })); break;
        case 'prompt': setState(old => ({ ...old, prompts: [...old.prompts.filter(item => item.id !== data.prompt.id), data.prompt] })); break;
        case 'settled': setState(old => ({ ...old, prompts: old.prompts.filter(item => item.id !== data.id) })); break;
        case 'failure': setState(old => ({ ...old, error: data.text })); break;
        case 'expired': stream.close(); window.dispatchEvent(new Event('cc-session-expired')); break;
        case 'disconnected': setState(old => ({ ...old, connected: false, error: 'Connection lost. Reconnecting to your saved conversation…' })); break;
      }
    };
    stream.onerror = () => {
      if (alive) setState(old => ({ ...old, connected: false, error: 'Connection lost. Reconnecting to your saved conversation…' }));
    };
    return () => { alive = false; stream.close(); };
  }, [active, revision, snapshot]);
  // A missed completion frame or browser sleep must not leave the composer stuck.
  useEffect(() => {
    if (!active || !state.running) return;
    let alive = true;
    const timer = setInterval(() => api.guppyHistory().then(data => { if (alive) snapshot(data); }).catch(() => {}), 10000);
    return () => { alive = false; clearInterval(timer); };
  }, [active, state.running, snapshot]);
  const send = async (text, extra = {}) => {
    if (!text.trim() || posting.current || !state.connected || state.running) return false;
    posting.current = true;
    setState(old => ({ ...old, running: true, error: '', activity: 'Sending…' }));
    try {
      await api.guppySend({ text, submissionId: crypto.randomUUID(), context: { ...contextRef.current, ...extra } });
      return true;
    } catch (error) {
      if (mounted.current) setState(old => ({ ...old, running: false, error: error.status ? error.message : 'Unable to confirm delivery. Reconnect to check your saved conversation before sending again.' }));
      return false;
    } finally { posting.current = false; }
  };
  const action = async fn => {
    try { await fn(); if (mounted.current) setState(old => ({ ...old, error: '' })); }
    catch (error) { if (mounted.current) setState(old => ({ ...old, error: error.message })); }
  };
  return { ...state, connect: useCallback(() => setActive(true), []), reconnect: () => setRevision(value => value + 1), send,
    stop: () => action(api.guppyStop), respond: body => action(() => api.guppyRespond(body)) };
}
