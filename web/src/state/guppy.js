import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from './auth.jsx';
import { useChatWorkspace } from './chat-workspace.js';

const initial = { messages: [], partial: '', prompts: [], running: false, connected: false, activity: '', error: '', hasOlder: false };
export function useGuppyChat(context) {
  const [state, setState] = useState(initial);
  const [active, setActive] = useState(false);
  const workspace = useChatWorkspace(active);
  const [openRequest, setOpenRequest] = useState(0);
  const [surfaceOpen, setSurfaceOpen] = useState(null);
  const { session } = useAuth();
  const readingKey = 'cc-reading-position:' + session.user.username;
  const readingPosition = useRef(null);
  if (readingPosition.current === null) { try { readingPosition.current = JSON.parse(sessionStorage.getItem(readingKey)) || { atBottom: true }; } catch { readingPosition.current = { atBottom: true }; } }
  const saveReadingPosition = useCallback(value => { readingPosition.current = value; try { sessionStorage.setItem(readingKey, JSON.stringify(value)); } catch { /* metadata only, optional */ } }, [readingKey]);
  useEffect(() => () => { try { sessionStorage.removeItem(readingKey); } catch { /* no sensitive storage */ } }, [readingKey]);
  const openChat = useCallback(reference => { if (reference) workspace.attachReference(reference); setActive(true); setOpenRequest(n => n + 1); }, [workspace.attachReference]);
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
        case 'accepted': setState(old => ({ ...old, running: true, partial: '', activity: 'Thinking…', messages: [...old.messages, { id: crypto.randomUUID(), mine: true, text: data.text, images:data.images||[] }] })); break;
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
    if (typeof text !== 'string' || (!text.trim() && !workspace.images.length) || posting.current || !state.connected || state.running || !workspace.workspaceReady) return false;
    posting.current = true;
    setState(old => ({ ...old, running: true, error: '', activity: 'Sending…' }));
    let ticket;
    // Capture the turn at Send, not after an autosave that may include the next draft.
    const draftAtSend=workspace.currentDraft.current;
    const submittedImages=text===draftAtSend.text?draftAtSend.images.map(image=>image.id):[];
    const turnContext={...contextRef.current,...extra,references:draftAtSend.references};
    try {
      ticket = await workspace.beginSubmit();
      if (!ticket) { setState(old => ({ ...old, running: false })); return false; }
      const result = await api.guppySend({ text, images:submittedImages, submissionId: crypto.randomUUID(), workspace: text === ticket.text && JSON.stringify(submittedImages)===JSON.stringify(ticket.images) ? {deviceId:ticket.deviceId,revision:ticket.revision} : undefined, context: turnContext });
      await workspace.finishSubmit(ticket,result,text,submittedImages);
      return true;
    } catch (error) {
      if (ticket) await workspace.finishSubmit(ticket,null,text);
      if (mounted.current) setState(old => ({ ...old, running: false, error: error.status ? error.message : 'Unable to confirm delivery. Reconnect to check your saved conversation before sending again.' }));
      return false;
    } finally { posting.current = false; }
  };
  const sendVoice = async text => {
    if(typeof text!=='string'||!text.trim()||posting.current||!state.connected||state.running||!workspace.workspaceReady)return null;
    posting.current=true;setState(old=>({...old,running:true,error:'',activity:'Sending voice message…'}));
    try{
      const result=await api.guppyVoiceSend({text,submissionId:crypto.randomUUID(),context:{...contextRef.current,references:workspace.currentDraft.current.references}});
      if(typeof result.admissionId!=='string'||!result.admissionId)throw new Error('Voice delivery could not be confirmed. Check the chat before retrying.');
      return result;
    }catch(error){if(mounted.current)setState(old=>({...old,running:false,error:error.status?error.message:'Unable to confirm delivery. Check the chat before resending.'}));return null;}
    finally{posting.current=false;}
  };
  const action = async fn => {
    try { await fn(); if (mounted.current) setState(old => ({ ...old, error: '' })); }
    catch (error) { if (mounted.current) setState(old => ({ ...old, error: error.message })); }
  };
  return { ...state, ...workspace, openChat, openRequest, surfaceOpen, setSurfaceOpen, readingPosition, saveReadingPosition, connect: useCallback(() => setActive(true), []), reconnect: () => setRevision(value => value + 1), send, sendVoice,
    stop: () => action(api.guppyStop), respond: body => action(() => api.guppyRespond(body)) };
}
