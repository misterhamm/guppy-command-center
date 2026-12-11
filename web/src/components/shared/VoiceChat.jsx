import React,{useEffect,useRef,useState} from 'react';
import {api} from '../../api/client.js';
import {silentAudio,blobUrl,microphoneError} from './VoiceCheck.jsx';
import './voice-check.css';
import {LocalVoiceCapture} from '../../lib/voice-capture.js';
import {watchVoiceReply} from '../../lib/voice-reply.js';
import {VoiceTiming,readyCue} from '../../lib/voice-timing.js';

function VoiceDialog({guppy,renderPrompts,onClose,textScale}){
 const dialog=useRef(null),output=useRef(null),input=useRef(null),recorder=useRef(null),controller=useRef(null),epoch=useRef(0),alive=useRef(true),timers=useRef([]),sendOnStop=useRef(false),activeReply=useRef(null),sentAt=useRef(0),chat=useRef(guppy);
 const localCapture=useRef(null),loop=useRef('off'),replyWatcher=useRef(null),clock=useRef(new VoiceTiming()),soundEnabled=useRef(true);
 const [micReady,setMicReady]=useState(false),[readySound,setReadySound]=useState(true),[timing,setTiming]=useState(null),[elapsed,setElapsed]=useState(0);soundEnabled.current=readySound;
 const [autoMode,setAutoMode]=useState('off'),[talking,setTalking]=useState(false);
 const setMode=value=>{loop.current=value;setAutoMode(value);};
 chat.current=guppy;
 const [phase,setPhase]=useState('idle'),[error,setError]=useState(''),[transcript,setTranscript]=useState(''),[answer,setAnswer]=useState(''),[spoken,setSpoken]=useState(''),[audioUrl,setAudioUrl]=useState(''),[admission,setAdmission]=useState(null),[remaining,setRemaining]=useState(12),[started,setStarted]=useState(null);
 const clearTimers=()=>{timers.current.forEach(id=>{clearInterval(id);clearTimeout(id);});timers.current=[];};
 const stopTracks=()=>{input.current?.getTracks().forEach(track=>track.stop());input.current=null;};
 const release=()=>{
  epoch.current++;clearTimers();replyWatcher.current?.cancel();replyWatcher.current=null;if(alive.current)setMicReady(false);localCapture.current?.stop();localCapture.current=null;controller.current?.abort();controller.current=null;
  if(recorder.current){recorder.current.onstop=null;recorder.current.ondataavailable=null;recorder.current.onerror=null;if(recorder.current.state!=='inactive')try{recorder.current.stop();}catch{}recorder.current=null;}
  stopTracks();activeReply.current=null;if(output.current){output.current.pause();output.current.removeAttribute('src');output.current.load();}
 };
 useEffect(()=>{
  alive.current=true;const opener=document.activeElement;dialog.current.showModal();
  const hidden=()=>{if(document.hidden){setMode('off');release();if(alive.current){setPhase('idle');setTiming(null);setElapsed(0);setAdmission(null);setTranscript('');setAnswer('');setAudioUrl('');setSpoken('');setStarted(null);setError('Voice stopped in the background. Any message already sent will continue in chat.');}}};
  document.addEventListener('visibilitychange',hidden);
  return()=>{alive.current=false;release();document.removeEventListener('visibilitychange',hidden);opener?.focus({preventScroll:true});};
 },[]);
 const speak=async(id,generation)=>{
  setPhase('synthesizing');controller.current=new AbortController();
  try{
   const result=await api.guppyVoiceSpeak(id,controller.current.signal);
   if(generation!==epoch.current||!alive.current)return;
   clock.current.mark('synthesized');
   if(typeof result.audioDataUrl!=='string'||!/^data:audio\/(?:mpeg|wav|ogg);base64,[A-Za-z0-9+/]+=*$/.test(result.audioDataUrl))throw new Error('The spoken reply was unavailable. Your answer is still in the chat.');
   activeReply.current=id;setAudioUrl(result.audioDataUrl);setSpoken(result.spokenText||'');setPhase('ready');output.current.muted=false;output.current.src=result.audioDataUrl;
   try{await output.current.play();}catch{if(generation===epoch.current){if(loop.current==='active')setMode('paused');setPhase('ready');}}
  }catch(e){if(generation!==epoch.current||!alive.current)return;if(loop.current==='active')setMode('paused');setError(e.message||'Speech is unavailable. The actual reply is in the chat.');setPhase('reply');}
 };
 const waitForReply=async(id,generation)=>{
  replyWatcher.current?.cancel();controller.current=new AbortController();const signal=controller.current.signal;
  replyWatcher.current=watchVoiceReply({signal,read:()=>api.guppyVoiceReply(id,signal),
   onResult:reply=>{
    if(generation!==epoch.current||!alive.current)return;
    if(reply.status!=='complete'||typeof reply.text!=='string'||!reply.text.trim()){if(loop.current==='active')setMode('paused');setError('GUPPI did not complete this turn successfully. Check the chat before trying again.');setPhase('idle');return;}
    clock.current.mark('replied');setTiming(clock.current.snapshot());setAnswer(reply.text);speak(id,generation);
   },onError:error=>{if(generation!==epoch.current||!alive.current)return;if(loop.current==='active')setMode('paused');setError(error.message||'Reply delivery could not be confirmed. Check the chat.');setPhase('reply');}
  });
 };
 useEffect(()=>{if(phase==='waiting'&&!guppy.running)replyWatcher.current?.wake();},[guppy.running,guppy.messages,phase]);
 useEffect(()=>{
  if(!['transcribing','sending','waiting','synthesizing'].includes(phase))return;
  const began=performance.now();setElapsed(0);const timer=setInterval(()=>setElapsed(Math.floor((performance.now()-began)/1000)),1000);return()=>clearInterval(timer);
 },[phase]);
 const send=async(text,generation)=>{
  clock.current.mark('sending');setPhase('sending');sentAt.current=performance.now();const result=await chat.current.sendVoice(text);
  if(generation!==epoch.current||!alive.current)return;
  if(!result?.admissionId){if(loop.current==='active')setMode('paused');setPhase('uncertain');setError('Message delivery was not confirmed. Check the chat before sending again.');return;}
  clock.current.mark('admitted');setAdmission(result.admissionId);setPhase('waiting');await waitForReply(result.admissionId,generation);
 };
 const finish=async(blob,generation,shouldSend,metadata={basis:'manual',endpointMs:0})=>{
  clearTimers();stopTracks();if(generation!==epoch.current||!alive.current)return;
  clock.current.start(metadata);setTiming(null);setMicReady(false);setPhase('transcribing');controller.current=new AbortController();
  try{
   const dataUrl=await blobUrl(blob);if(generation!==epoch.current)return;
   const result=await api.guppyVoiceTranscribe(dataUrl,controller.current.signal);
   if(generation!==epoch.current||!alive.current)return;
   if(typeof result.transcript!=='string'||!result.transcript.trim()){if(loop.current==='active')setMode('paused');setError('No speech was detected. Try a clear sentence.');setPhase('idle');return;}
   clock.current.mark('transcribed');setTranscript(result.transcript);
   if(shouldSend)await send(result.transcript,generation);else setPhase('review');
  }catch(e){if(generation!==epoch.current||!alive.current)return;if(loop.current==='active')setMode('paused');setError(microphoneError(e));setPhase('idle');}
 };
 const start=async()=>{
  if(chat.current.running||!chat.current.connected||chat.current.prompts.length)return;
  setMode('off');release();const generation=epoch.current;setError('');setTranscript('');setAnswer('');setSpoken('');setAudioUrl('');setAdmission(null);setStarted(null);setRemaining(12);sendOnStop.current=false;
  if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){setError('Voice chat needs HTTPS and microphone recording support.');return;}
  setPhase('permission');const audio=output.current;audio.muted=true;audio.src=silentAudio();
  try{Promise.resolve(audio.play()).then(()=>{if(generation===epoch.current&&!activeReply.current){audio.pause();audio.muted=false;}}).catch(()=>{audio.muted=false;});}catch{audio.muted=false;}
  let stream;
  try{
   stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
   if(generation!==epoch.current||!alive.current){stream.getTracks().forEach(track=>track.stop());return;}
   input.current=stream;
   const mime=['audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus','audio/mp4'].find(type=>MediaRecorder.isTypeSupported(type));if(!mime)throw new Error('This browser has no supported recording format. Try Comet or Edge.');
   const capture=new MediaRecorder(stream,{mimeType:mime,audioBitsPerSecond:64000}),chunks=[];let size=0;recorder.current=capture;
   capture.ondataavailable=e=>{if(generation!==epoch.current||!e.data.size)return;setMicReady(true);size+=e.data.size;if(size>1024*1024){release();setPhase('idle');setError('Recording is too large. Try a shorter message.');return;}chunks.push(e.data);};
   capture.onerror=()=>{if(generation!==epoch.current)return;release();setPhase('idle');setError('Recording failed. Check microphone access and try again.');};
   capture.onstop=()=>{if(generation===epoch.current)finish(new Blob(chunks,{type:capture.mimeType||mime}),generation,sendOnStop.current);};
   capture.start(200);setPhase('recording');const began=performance.now();
   timers.current=[setInterval(()=>setRemaining(Math.max(0,12-Math.floor((performance.now()-began)/1000))),250),setTimeout(()=>{if(capture.state==='recording'){sendOnStop.current=false;capture.stop();}},12000)];
  }catch(e){stream?.getTracks().forEach(t=>t.stop());if(generation!==epoch.current||!alive.current)return;release();setPhase('idle');setError(microphoneError(e));}
 };
 const stopAndSend=()=>{if(recorder.current?.state==='recording'){sendOnStop.current=true;recorder.current.stop();}};
 const cancelRecording=()=>{if(loop.current==='active')setMode('paused');release();setPhase('idle');setTranscript('');setError('Recording cancelled. No voice message was sent.');};
 const pauseAuto=(end=false,message='Hands-free paused. Already-sent work continues in chat.')=>{
  setMode(end?'off':'paused');release();setPhase('idle');setTalking(false);setAudioUrl('');setAdmission(null);setSpoken('');setStarted(null);setError(message);
 };
 const armAuto=async()=>{
  if(loop.current!=='active'||!alive.current||document.hidden)return;
  if(chat.current.running||chat.current.prompts.length||!chat.current.connected||!chat.current.workspaceReady){pauseAuto(false,'Wait for the current conversation, then Resume hands-free.');return;}
  release();const generation=epoch.current;setPhase('permission');setTalking(false);setError('');setAudioUrl('');setAdmission(null);setSpoken('');setStarted(null);
  const audio=output.current;audio.muted=true;audio.src=silentAudio();try{Promise.resolve(audio.play()).then(()=>{if(generation===epoch.current&&!activeReply.current){audio.pause();audio.muted=false;}}).catch(()=>{});}catch{};
  const capture=new LocalVoiceCapture({
   onReady:()=>{if(generation===epoch.current&&alive.current&&loop.current==='active'){setMicReady(true);if(soundEnabled.current)readyCue(capture.context);}},
   onActivity:value=>{if(generation===epoch.current&&alive.current)setTalking(value);},
   onError:error=>{if(generation===epoch.current&&alive.current)pauseAuto(false,error.message);},
   onTurn:(blob,reason,metadata)=>{
    if(generation!==epoch.current||!alive.current||loop.current!=='active')return;
    localCapture.current=null;setTalking(false);
    if(!blob){pauseAuto(false,reason==='idle'?'Hands-free paused after a minute without speech. Tap Resume hands-free.':'No speech was captured. Resume or record manually.');return;}
    if(reason==='limit')setMode('paused');
    finish(blob,generation,reason!=='limit',metadata);
   }
  });localCapture.current=capture;
  try{const ready=await capture.start();if(generation===epoch.current&&alive.current&&ready)setPhase('recording');}
  catch(error){if(generation===epoch.current&&alive.current)pauseAuto(false,microphoneError(error));}
 };
 const beginAuto=()=>{setMode('active');armAuto();};
 const replyEnded=()=>{
  if(!activeReply.current)return;setPhase('complete');if(loop.current!=='active')return;
  const generation=epoch.current,deadline=performance.now()+8000;setPhase('rearming');
  const ready=()=>{
   if(generation!==epoch.current||!alive.current||loop.current!=='active'||document.hidden)return;
   if(!chat.current.connected){pauseAuto(false,'Connection interrupted. Resume hands-free when connected.');return;}
   if(chat.current.running||chat.current.prompts.length){if(performance.now()>deadline){pauseAuto(false,'The conversation is still working. Resume hands-free when ready.');return;}timers.current.push(setTimeout(ready,200));return;}
   armAuto();
  };timers.current.push(setTimeout(ready,450));
 };
 useEffect(()=>{
  if(loop.current==='active'&&['permission','recording'].includes(phase)&&(!guppy.connected||guppy.running||guppy.prompts.length))pauseAuto(false,'The conversation changed. Resume hands-free when ready.');
 },[guppy.connected,guppy.running,guppy.prompts.length,phase]);
 const playing=()=>{if(!activeReply.current)return;clock.current.mark('playing');const measured=clock.current.snapshot();setTiming(measured);setPhase('speaking');setStarted(value=>value??measured.totalMs/1000);};
 const pendingPrompts=guppy.prompts.length>0;
 const working=['permission','recording','transcribing','sending','waiting','synthesizing','speaking','rearming'].includes(phase);
 let status=phase==='recording'?(autoMode==='active'?(talking?'Hearing you · pause to send':'Listening · speak when ready'):`Recording · ${remaining}s left`):phase==='permission'?'Allow microphone access…':phase==='transcribing'?'Transcribing your message…':phase==='sending'?'Sending to GUPPI…':phase==='waiting'?(pendingPrompts?'Your input is needed below':guppy.activity||'GUPPI is thinking…'):phase==='synthesizing'?'Preparing GUPPI’s spoken reply…':phase==='speaking'?'Speaking GUPPI’s reply…':phase==='ready'?'Reply ready · tap Play if it did not start':phase==='review'?'Time limit reached · review before sending':phase==='rearming'?'Getting ready to listen again…':phase==='complete'?'Reply finished · record your next message':phase==='uncertain'?'Check the chat before sending again':'Ready for a voice message';
 const micOn=phase==='recording'&&micReady;
 const opening=['permission','recording','rearming'].includes(phase)&&!micOn;
 const voiceState=micOn?{key:'listening',title:'Your turn',help:'Mic on · speak now'}:opening?{key:'opening',title:'Opening microphone',help:'Please wait · microphone not ready'}:pendingPrompts?{key:'prompt',title:'Your input is needed',help:'Mic off · use the controls below'}:phase==='speaking'?{key:'speaking',title:'Speaking',help:readySound?'Mic off · wait for the ready sound':'Mic off · wait for Your turn'}:['transcribing','sending','waiting','synthesizing'].includes(phase)?{key:'thinking',title:phase==='transcribing'?'Transcribing':'Thinking',help:'Mic off · waiting for the reply'}:autoMode==='paused'?{key:'paused',title:'Paused',help:'Mic off · Resume or record manually'}:{key:'off',title:'Mic off',help:'Start hands-free or record a message'};
 const timingLabels=[['endpointMs','Speech pause'],['transcriptionMs','Transcription + network'],['admissionMs','Admission'],['replyWaitMs','GUPPI + completion delivery'],['synthesisMs','Speech preparation + network'],['playbackStartMs','Audio start'],['totalMs','Total to first audio']];
 return <dialog ref={dialog} className="voice-check-dialog voice-chat-dialog cc-scrollbar" style={{'--voice-scale':textScale}} aria-label="Voice chat" onCancel={e=>{e.preventDefault();onClose();}} onKeyDown={e=>e.stopPropagation()}>
  <div className="voice-chat-top"><header><div><h2>Talk to GUPPI</h2><span className="voice-check-badge">{autoMode==='active'?'Hands-free · foreground only':autoMode==='paused'?'Hands-free paused':'Automatic turns · manual fallback'}</span></div><button type="button" className="voice-check-close" aria-label="Close voice chat" onClick={onClose}>×</button></header>
  <div className={'voice-speaking-status voice-speaking-'+voiceState.key} role="status" aria-label="Voice speaking status" aria-live="polite" data-mic={micOn?'on':'off'}><div><strong>{voiceState.title}</strong><span>{voiceState.help}</span></div><b aria-hidden="true">{micOn?'● MIC ON':opening?'◌ STARTING':'○ MIC OFF'}</b></div></div>
  <p className="voice-check-intro">Talk when it says Your turn. Hands-free sends after a pause; manual recording is still available.</p>
  <p className="voice-check-privacy">Uses normal approvals. Transcription runs on our server; spoken replies use Microsoft Edge speech.</p>
  <div className={'voice-check-state voice-check-'+phase} role="status" aria-live="off"><span aria-hidden="true">●</span>{status}{['transcribing','sending','waiting','synthesizing'].includes(phase)?` · ${elapsed}s`:''}</div>
  <div className="voice-check-actions voice-chat-mode-actions">
   {autoMode==='active'?<><button type="button" onClick={()=>pauseAuto()}>Pause hands-free</button><button type="button" onClick={()=>pauseAuto(true,'Hands-free ended. Manual recording is available.')}>End hands-free</button></>:!['permission','recording','transcribing'].includes(phase)&&<button type="button" className="voice-check-primary" disabled={working||['uncertain','review'].includes(phase)||guppy.running||!guppy.connected||!guppy.workspaceReady||pendingPrompts} onClick={beginAuto}>{autoMode==='paused'?'Resume hands-free':'Start hands-free'}</button>}
   {phase==='recording'?<button type="button" className="voice-check-primary" onClick={autoMode==='active'?()=>localCapture.current?.finish():stopAndSend}>{autoMode==='active'?'Send now':'Stop and send'}</button>:phase==='review'?<button type="button" className="voice-check-primary" disabled={guppy.running||!guppy.connected} onClick={()=>send(transcript,epoch.current)}>Send voice message</button>:autoMode!=='active'&&<button type="button" disabled={working||phase==='uncertain'||guppy.running||!guppy.connected||!guppy.workspaceReady||pendingPrompts} onClick={start}>Record message</button>}
   {autoMode==='paused'&&<button type="button" onClick={()=>pauseAuto(true,'Hands-free ended. Manual recording is available.')}>End hands-free</button>}
   {phase==='waiting'&&<button type="button" disabled={!guppy.connected} onClick={guppy.stop}>Stop GUPPI</button>}
   {autoMode!=='active'&&['permission','recording','transcribing'].includes(phase)&&<button type="button" onClick={cancelRecording}>Cancel recording</button>}
  </div>
  <label className="voice-ready-sound"><input type="checkbox" aria-label="Ready sound" checked={readySound} onChange={event=>setReadySound(event.target.checked)}/>Ready sound</label>
  {autoMode==='active'&&<p className="voice-check-timing">Auto-send after about 1.4s of quiet. Mic off during replies. Background speech can trigger it; use Pause when needed. Long turns stop for review.</p>}
  {!working&&guppy.running&&<p className="voice-check-timing">GUPPI is working in this conversation. Wait for the current turn.</p>}
  {error&&<p role="alert" className="voice-check-error">{error}</p>}
  {pendingPrompts&&<div className="voice-chat-prompts">{renderPrompts()}</div>}
  {transcript&&<div className="voice-check-result"><h3>Your message</h3><p>{transcript}</p></div>}
  {answer&&<div className="voice-check-result voice-chat-answer cc-scrollbar"><h3>GUPPI’s reply</h3><p>{answer}</p>{spoken&&spoken!==answer&&<p className="voice-check-timing">Speech is shortened or formatting-cleaned. The full reply remains in chat.</p>}</div>}
  <audio ref={output} hidden={!audioUrl} controls={!!audioUrl} aria-label="GUPPI voice reply" onPlaying={playing} onEnded={replyEnded} onPause={()=>{if(activeReply.current&&!output.current?.ended){if(loop.current==='active')setMode('paused');setPhase(value=>value==='speaking'?'ready':value);}}} onError={()=>{if(activeReply.current){if(loop.current==='active')setMode('paused');setError('Audio playback failed. The actual reply is in the chat.');setPhase('ready');}}}/>
  {audioUrl&&<button type="button" className="voice-check-play" onClick={async()=>{try{await output.current.play();}catch{setError('Playback was blocked. Use the audio controls or check browser sound permissions.');}}}>Play reply</button>}
  {admission&&!audioUrl&&phase==='reply'&&<button type="button" className="voice-check-play" onClick={()=>{setError('');if(answer)speak(admission,epoch.current);else{setPhase('waiting');waitForReply(admission,epoch.current);}}}>Retry reply audio</button>}
  {started!==null&&<p className="voice-check-timing">Reply started {started.toFixed(1)}s {timing?.basis==='speech'?'after you stopped speaking':'after recording stopped'}, including transcription and GUPPI’s thinking/tool time.</p>}
  {timing&&<details className="voice-timing-details"><summary>Timing breakdown</summary><p>Elapsed time, not model-only speed. Network, tools, review and retries can add time.</p><dl>{timingLabels.filter(([key])=>timing[key]!==null).map(([key,label])=><React.Fragment key={key}><dt>{label}</dt><dd>{(timing[key]/1000).toFixed(2)}s</dd></React.Fragment>)}</dl></details>}
  <p className="voice-check-timing">Closing voice stops recording and playback, not work already sent to GUPPI.</p>
 </dialog>;
}
export default function VoiceChat({guppy,renderPrompts,textScale=1}){const[open,setOpen]=useState(false);return <><button type="button" className="voice-check-open" aria-label="Open voice chat" onClick={()=>setOpen(true)}>Voice</button>{open&&<VoiceDialog textScale={textScale} guppy={guppy} renderPrompts={renderPrompts} onClose={()=>setOpen(false)}/>}</>;}
