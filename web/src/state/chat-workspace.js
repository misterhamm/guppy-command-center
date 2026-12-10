import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';

function deviceId() {
  try { const old = localStorage.getItem('cc-workspace-device'); if (/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(old || '')) return old; const id = crypto.randomUUID(); localStorage.setItem('cc-workspace-device', id); return id; }
  catch { return crypto.randomUUID(); }
}
const empty = { text: '', references: [], images: [] };
export function useChatWorkspace(active) {
  const [device] = useState(deviceId);
  const [value, setValue] = useState(empty);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [imageUploading,setImageUploading]=useState(false),[imageError,setImageError]=useState('');
  const uploading=useRef(false);
  const local = useRef(empty), version = useRef(0), saved = useRef(0), revision = useRef(0);
  const loaded = useRef(false), blocked = useRef(false), pending = useRef(null), timer = useRef(null), alive = useRef(true);
  const queuedRefs = useRef([]), loadTicket = useRef(0), paused = useRef(false);
  const report = (s, e = '') => { if (alive.current) { setStatus(s); setError(e); } };
  const change = useCallback(next => { local.current = typeof next === 'function' ? next(local.current) : next; version.current++; setValue(local.current); if (loaded.current && !blocked.current) setStatus('saving'); }, []);
  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (!loaded.current || blocked.current || paused.current) return false;
    if (pending.current) { await pending.current; if (blocked.current || paused.current) return false; }
    if (saved.current === version.current) return true;
    // Assign the promise synchronously so all callers share a single CAS writer.
    pending.current = (async () => {
      while (alive.current && saved.current !== version.current && !blocked.current) {
        const captured = version.current, body = { deviceId: device, revision: revision.current, ...local.current, images:local.current.images.map(image=>image.id) };
        report('saving');
        try { const response = await api.saveGuppyWorkspace(body); revision.current = response.revision; saved.current = captured; }
        catch (failure) { blocked.current = true; report(failure.status === 409 ? 'conflict' : 'error', failure.status === 409 ? 'Another tab changed this draft. Your text is still here.' : 'Draft not saved. Keep this page open and retry.'); return false; }
      }
      if (!blocked.current) report('saved');
      return !blocked.current;
    })();
    try { return await pending.current; } finally { pending.current = null; }
  }, [device]);
  const load = useCallback(async () => {
    const ticket = ++loadTicket.current;
    setReady(false); report('loading');
    try {
      const response = await api.guppyWorkspace(device);
      if (!alive.current || ticket !== loadTicket.current) return;
      revision.current = response.revision;
      const references = [...response.references];
      for (const ref of queuedRefs.current) if (!references.some(r => r.type === ref.type && r.id === ref.id) && references.length < 3) references.push(ref);
      const changed = JSON.stringify(references) !== JSON.stringify(response.references);
      queuedRefs.current = [];
      local.current = { text: response.text, references, images:response.images||[] }; setValue(local.current);
      version.current++; saved.current = changed ? version.current - 1 : version.current;
      loaded.current = true; blocked.current = false; setReady(true); report(changed ? 'saving' : 'saved');
      if (changed) void flush();
    } catch { if (alive.current && ticket === loadTicket.current) { blocked.current = true; report('error', 'Draft not loaded. Retry before composing so a saved draft is not overwritten.'); } }
  }, [device, flush]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; clearTimeout(timer.current); }; }, []);
  useEffect(() => { if (active && !loaded.current) void load(); }, [active, load]);
  useEffect(() => { if (ready && !blocked.current && saved.current !== version.current) timer.current = setTimeout(() => void flush(), 350); return () => clearTimeout(timer.current); }, [value, ready, flush]);
  useEffect(() => {
    const warn = event => { if (uploading.current || (loaded.current && saved.current !== version.current)) { event.preventDefault(); event.returnValue = ''; } };
    const hide = () => { if (!pending.current) void flush(); };
    window.addEventListener('beforeunload', warn); window.addEventListener('pagehide', hide);
    return () => { window.removeEventListener('beforeunload', warn); window.removeEventListener('pagehide', hide); };
  }, [flush]);
  const attachReference = useCallback(ref => {
    if (!ref || !['task','email','event'].includes(ref.type) || typeof ref.id !== 'string' || !ref.id || ref.id.length > 300 || /[\x00-\x1f]/.test(ref.id)) return;
    const clean = { type: ref.type, id: ref.id, title: String(ref.title || 'Untitled').replace(/[\x00-\x1f]/g, ' ').slice(0, 300) };
    if (!loaded.current) { queuedRefs.current.push(clean); return; }
    if (local.current.references.some(r => r.type === clean.type && r.id === clean.id)) return;
    if (local.current.references.length >= 3) { setError('Remove a reference before attaching another (maximum three).'); return; }
    change(old => ({ ...old, references: [...old.references, clean] }));
  }, [change]);
  const attachImages=useCallback(async files=>{
    if(!loaded.current)return;
    if(uploading.current){setImageError('An image is uploading. Wait, then paste the next image.');return;}
    setImageError('');
    if(files.length+local.current.images.length>4){setImageError('Attach at most four images.');return;}
    if(files.some(file=>!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>5*1024*1024)){setImageError('Use PNG, JPEG, or WebP images up to 5 MB each.');return;}
    uploading.current=true;setImageUploading(true);
    try{for(const file of files){
      const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Could not read the image. Paste it again.'));reader.readAsDataURL(file);});
      const image=await api.uploadGuppyImage({name:file.name||'Pasted image',dataUrl});
      if(!alive.current)return;
      change(old=>({...old,images:[...old.images,image]}));await flush();if(blocked.current)break;
    }}catch(failure){if(alive.current)setImageError(failure.message||'Image upload failed. Paste it again.');}
    finally{uploading.current=false;if(alive.current)setImageUploading(false);}
  },[change,flush]);
  return { draft: value.text, references: value.references, images:value.images, imageUploading,imageError,attachImages,
    removeImage:useCallback(id=>change(old=>({...old,images:old.images.filter(image=>image.id!==id)})),[change]), workspaceReady: ready, draftStatus: status, draftError: error,
    setDraft: useCallback(text => change(old => ({...old,text})), [change]), attachReference,
    removeReference: useCallback((type,id) => change(old => ({...old,references:old.references.filter(r=>r.type!==type||r.id!==id)})), [change]),
    retryDraft: async () => { if (!loaded.current) return load(); if (status === 'conflict') return; blocked.current = false; return flush(); },
    reloadDraft: async () => { if (pending.current) await pending.current; return load(); },
    beginSubmit: async () => { if(uploading.current)return null; if (!await flush()) return null; paused.current = true; return {deviceId:device,revision:revision.current,version:version.current,text:local.current.text,images:local.current.images.map(image=>image.id)}; },
    finishSubmit: async (ticket, result, submittedText, submittedImages=[]) => {
      if (result?.workspace) revision.current = result.workspace.revision;
      if (result && submittedText === ticket.text && version.current === ticket.version && !result.draftWarning) {
        local.current = {...local.current,text:'',images:local.current.images.filter(image=>!submittedImages.includes(image.id))}; version.current++; if(result.workspace)saved.current=version.current; setValue(local.current); report(result.workspace?'saved':'saving');
      }
      if(result && !result.draftWarning && submittedImages.length && local.current.images.some(image=>submittedImages.includes(image.id))){local.current={...local.current,images:local.current.images.filter(image=>!submittedImages.includes(image.id))};version.current++;setValue(local.current);}
      paused.current = false;
      if (result?.draftWarning) { blocked.current=true; report(result.workspaceConflict?'conflict':'error',result.draftWarning); return; }
      await flush();
    },
    flushDraft: flush,
    currentDraft: local,
  };
}
