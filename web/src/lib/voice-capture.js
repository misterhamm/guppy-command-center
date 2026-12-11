import {VoiceTurnDetector,voiceWav} from './voice-turn.js';

export class LocalVoiceCapture {
 constructor({onTurn,onReady=()=>{},onActivity=()=>{},onError=()=>{}}){this.onReady=onReady;this.onTurn=onTurn;this.onActivity=onActivity;this.onError=onError;this.stopped=false;}
 stop(){
  this.stopped=true;clearInterval(this.watchdog);
  if(this.node){this.node.port.onmessage=null;this.node.disconnect();}
  this.source?.disconnect();this.gain?.disconnect();
  this.stream?.getTracks().forEach(track=>{track.onended=null;track.stop();});this.stream=null;this.detector=null;
  if(this.context){this.context.onstatechange=null;if(this.context.state!=='closed')this.context.close().catch(()=>{});}
 }
 deliver(result){
  if(!result||this.stopped)return;
  let blob=null;if(result.samples?.length)blob=new Blob([voiceWav(result.samples,result.sampleRate)],{type:'audio/wav'});
  const endpointMs=result.reason==='silence'?this.detector?.quiet||0:0;this.stop();this.onTurn(blob,result.reason,{endpointMs,basis:result.reason==='silence'?'speech':'manual'});
 }
 finish(){if(!this.stopped&&this.detector)this.deliver(this.detector.finish('manual'));}
 async start(){
  const Context=window.AudioContext||window.webkitAudioContext;
  if(!Context||!window.AudioWorkletNode||!navigator.mediaDevices?.getUserMedia)throw Error('Hands-free needs browser audio processing. Manual recording is still available.');
  try{
   const context=this.context=new Context({sampleRate:16000}),resumed=context.resume();resumed.catch(()=>{});
   const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
   if(this.stopped){stream.getTracks().forEach(t=>t.stop());return false;}this.stream=stream;
   if(!context.audioWorklet)throw Error('Hands-free audio processing is unavailable. Use manual recording.');
   await Promise.all([resumed,context.audioWorklet.addModule(new URL('./voice-capture-worklet.js',import.meta.url))]);
   if(this.stopped)return false;
   if(context.state!=='running')throw Error('Browser audio is paused. Tap Resume hands-free or use manual recording.');
   this.detector=new VoiceTurnDetector({sampleRate:context.sampleRate});
   const source=this.source=context.createMediaStreamSource(stream),node=this.node=new AudioWorkletNode(context,'guppy-voice-pcm'),gain=this.gain=context.createGain();gain.gain.value=0;
   let talking=false;this.lastFrame=performance.now();
   const fail=message=>{if(!this.stopped){this.stop();this.onError(new Error(message));}};
   node.port.onmessage=event=>{
    if(this.stopped)return;this.lastFrame=performance.now();if(!this.ready){this.ready=true;this.onReady();}
    try{const result=this.detector.push(event.data);if(talking!==this.detector.talking){talking=this.detector.talking;this.onActivity(talking);}if(result)this.deliver(result);}catch{fail('Microphone processing failed. Resume hands-free or use manual recording.');}
   };
   node.onprocessorerror=()=>fail('Browser audio processing stopped. Resume hands-free or use manual recording.');
   stream.getTracks().forEach(track=>track.onended=()=>fail('Microphone access ended. Resume hands-free or use manual recording.'));
   context.onstatechange=()=>{if(['suspended','interrupted'].includes(context.state))fail('Browser audio was interrupted. Tap Resume hands-free.');};
   source.connect(node);node.connect(gain);gain.connect(context.destination);
   this.watchdog=setInterval(()=>{if(performance.now()-this.lastFrame>5000)fail('Microphone audio stopped arriving. Resume hands-free or use manual recording.');},1000);
   return true;
  }catch(error){this.stop();throw error;}
 }
}
