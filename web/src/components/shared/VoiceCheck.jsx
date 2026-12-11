import React, {useCallback,useEffect,useRef,useState} from 'react';
import {api} from '../../api/client.js';
import './voice-check.css';

export function silentAudio(){
 const bytes=new Uint8Array(76),view=new DataView(bytes.buffer);
 const text=(offset,value)=>{for(let i=0;i<value.length;i++)bytes[offset+i]=value.charCodeAt(i);};
 text(0,'RIFF');view.setUint32(4,68,true);text(8,'WAVEfmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);text(36,'data');view.setUint32(40,32,true);
 return 'data:audio/wav;base64,'+btoa(String.fromCharCode(...bytes));
}
export const blobUrl=blob=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Recording could not be read.'));reader.readAsDataURL(blob);});
export function microphoneError(error){
 if(error.name==='NotAllowedError')return 'Microphone access was denied. Allow the microphone for this site in your browser, then try again.';
 if(error.name==='NotFoundError')return 'No microphone was found. Connect one and try again.';
 if(error.name==='NotReadableError')return 'The microphone could not be opened. Check whether another app is using it.';
 return error.message||'Voice check failed. Try again.';
}

function VoiceDialog({onClose}){
 const dialog=useRef(null),audio=useRef(null),stream=useRef(null),recorder=useRef(null),abort=useRef(null),generation=useRef(0),timers=useRef([]),alive=useRef(true),stoppedAt=useRef(0),currentResult=useRef(null);
 const [phase,setPhase]=useState('idle'),[error,setError]=useState(''),[result,setResult]=useState(null),[elapsed,setElapsed]=useState(0),[wait,setWait]=useState(null),[playback,setPlayback]=useState(null);
 const stopTracks=()=>{stream.current?.getTracks().forEach(track=>track.stop());stream.current=null;};
 const clearTimers=()=>{timers.current.forEach(id=>{clearTimeout(id);clearInterval(id);});timers.current=[];};
 const release=useCallback(()=>{
  generation.current++;clearTimers();abort.current?.abort();abort.current=null;
  if(recorder.current){recorder.current.onstop=null;recorder.current.ondataavailable=null;recorder.current.onerror=null;if(recorder.current.state!=='inactive')try{recorder.current.stop();}catch{}recorder.current=null;}
  stopTracks();if(audio.current){audio.current.pause();audio.current.removeAttribute('src');audio.current.load();}currentResult.current=null;
 },[]);
 useEffect(()=>{
  alive.current=true;const opener=document.activeElement;dialog.current.showModal();
  const hidden=()=>{if(document.hidden){release();if(alive.current){setPhase('idle');setResult(null);setWait(null);setPlayback(null);setError('Voice check stopped when this page went into the background.');}}};
  document.addEventListener('visibilitychange',hidden);
  return()=>{alive.current=false;release();document.removeEventListener('visibilitychange',hidden);opener?.focus({preventScroll:true});};
 },[release]);
 const finish=async(blob,epoch)=>{
  stopTracks();clearTimers();if(epoch!==generation.current||!alive.current)return;
  stoppedAt.current=performance.now();setPhase('processing');
  try{
   if(!blob.size)throw new Error('The recording was empty. Try another sentence.');
   const dataUrl=await blobUrl(blob);if(epoch!==generation.current)return;
   abort.current=new AbortController();const response=await api.guppyVoiceCheck(dataUrl,abort.current.signal);
   if(epoch!==generation.current||!alive.current)return;
   if(response.diagnostic!==true||typeof response.transcript!=='string'||(response.audioDataUrl&&!/^data:audio\/(?:mpeg|wav|ogg);base64,[A-Za-z0-9+/]+=*$/.test(response.audioDataUrl)))throw new Error('Voice check returned an invalid reply. No chat message was sent.');
   currentResult.current=response;setResult(response);setWait((performance.now()-stoppedAt.current)/1000);
   if(!response.transcript){setPhase('idle');setError('No speech was detected. Try a clearer sentence.');return;}
   setPhase('ready');
   if(response.audioDataUrl&&audio.current){audio.current.muted=false;audio.current.src=response.audioDataUrl;try{await audio.current.play();}catch{if(epoch===generation.current)setPhase('ready');}}
  }catch(e){if(epoch!==generation.current||!alive.current)return;setError(microphoneError(e));setPhase('idle');}
 };
 const start=async()=>{
  release();const epoch=generation.current;setError('');setResult(null);setWait(null);setPlayback(null);setElapsed(0);
  if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){setError('Voice check needs HTTPS and a browser with microphone recording support.');return;}
  setPhase('permission');
  // Unlock this exact audio element during the tap. If autoplay is still blocked, Play remains available.
  const output=audio.current;if(output){output.muted=true;output.src=silentAudio();try{Promise.resolve(output.play()).then(()=>{if(epoch===generation.current&&!currentResult.current){output.pause();output.muted=false;}}).catch(()=>{if(epoch===generation.current)output.muted=false;});}catch{output.muted=false;}}
  let input;
  try{
   input=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
   if(epoch!==generation.current||!alive.current){input.getTracks().forEach(track=>track.stop());return;}
   stream.current=input;
   const mime=['audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus','audio/mp4'].find(type=>MediaRecorder.isTypeSupported(type));
   if(!mime)throw new Error('This browser has no supported audio recording format. Try Comet or Edge.');
   const recording=new MediaRecorder(input,{mimeType:mime,audioBitsPerSecond:64000}),chunks=[];let size=0;
   recorder.current=recording;
   recording.ondataavailable=e=>{if(epoch!==generation.current||!e.data.size)return;size+=e.data.size;if(size>1024*1024){release();setPhase('idle');setError('Recording is too large. Try a shorter sentence.');return;}chunks.push(e.data);};
   recording.onerror=()=>{if(epoch!==generation.current)return;release();setPhase('idle');setError('Recording failed. Check your microphone and try again.');};
   recording.onstop=()=>{if(epoch===generation.current)finish(new Blob(chunks,{type:recording.mimeType||mime}),epoch);};
   recording.start(200);setPhase('recording');const began=performance.now();
   timers.current=[setInterval(()=>setElapsed(Math.min(12,Math.floor((performance.now()-began)/1000))),250),setTimeout(()=>{if(recording.state==='recording')recording.stop();},12000)];
  }catch(e){input?.getTracks().forEach(track=>track.stop());if(epoch!==generation.current||!alive.current)return;release();setPhase('idle');setError(microphoneError(e));}
 };
 const stop=()=>{if(recorder.current?.state==='recording')recorder.current.stop();};
 const cancel=()=>{release();setPhase('idle');setResult(null);setWait(null);setPlayback(null);setError('Voice check cancelled. Nothing was sent to chat.');};
 const playing=()=>{if(!currentResult.current?.audioDataUrl)return;setPhase('speaking');setPlayback(value=>value??(performance.now()-stoppedAt.current)/1000);};
 const busy=['permission','recording','processing','speaking'].includes(phase);
 return <dialog ref={dialog} className="voice-check-dialog cc-scrollbar" aria-label="Voice check" onCancel={e=>{e.preventDefault();onClose();}} onKeyDown={e=>e.stopPropagation()}>
  <header><div><h2>Voice check</h2><span className="voice-check-badge">Diagnostic only · no agent actions</span></div><button type="button" className="voice-check-close" aria-label="Close voice check" onClick={onClose}>×</button></header>
  <p className="voice-check-intro">Say one sentence, then hear it back. This tests your microphone, transcription and playback, not a conversation with GUPPI.</p>
  <p className="voice-check-privacy">Audio is transcribed on our server. The transcript goes to Microsoft’s free Edge speech service for playback. This check does not save a chat message or run tasks.</p>
  <div className={'voice-check-state voice-check-'+phase} role="status" aria-live="polite"><span aria-hidden="true">●</span>{phase==='permission'?'Allow microphone access…':phase==='recording'?`Recording · ${12-elapsed}s left`:phase==='processing'?'Checking speech… First use may need time to warm up.':phase==='speaking'?'Playing diagnostic reply…':phase==='complete'?'Playback completed':phase==='ready'?'Reply ready · tap Play if it did not start':'Ready for a short recording'}</div>
  <div className="voice-check-actions">{phase==='recording'?<button type="button" className="voice-check-primary" onClick={stop}>Stop and check</button>:<button type="button" className="voice-check-primary" disabled={busy} onClick={start}>Start recording</button>}{busy&&<button type="button" onClick={cancel}>Cancel check</button>}</div>
  {error&&<p role="alert" className="voice-check-error">{error}</p>}
  {result?.transcript&&<div className="voice-check-result"><h3>Heard</h3><p>{result.transcript}</p><h3>Diagnostic reply</h3><p>{result.reply}</p></div>}
  <audio ref={audio} controls={!!result?.audioDataUrl} hidden={!result?.audioDataUrl} aria-label="Voice check reply" onPlaying={playing} onEnded={()=>{if(currentResult.current?.audioDataUrl)setPhase('complete');}} onPause={()=>{if(currentResult.current?.audioDataUrl)setPhase(value=>value==='speaking'?'ready':value);}} onError={()=>{if(currentResult.current?.audioDataUrl){setError('Audio playback failed. Try Play again or check your speaker output.');setPhase('ready');}}}/>
  {result?.audioDataUrl&&<button type="button" className="voice-check-play" onClick={async()=>{try{await audio.current?.play();}catch{setError('Playback was blocked. Use the audio controls or check browser sound permissions.');}}}>Play reply</button>}
  {wait!==null&&<p className="voice-check-timing">{playback!==null?`Reply started ${playback.toFixed(1)}s after recording stopped.`:`Reply ready in ${wait.toFixed(1)}s.`}{result?.timings&&` Server transcription ${(result.timings.transcribeMs/1000).toFixed(1)}s.`}</p>}
 </dialog>;
}
export default function VoiceCheck(){const [open,setOpen]=useState(false);return <><button type="button" className="voice-check-open" aria-label="Open voice check" onClick={()=>setOpen(true)}>Voice check</button>{open&&<VoiceDialog onClose={()=>setOpen(false)}/>}</>;}
