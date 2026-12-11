export function readyCue(context){
 if(!context||context.state!=='running')return false;
 try{const oscillator=context.createOscillator(),gain=context.createGain(),time=context.currentTime;oscillator.frequency.value=660;gain.gain.setValueAtTime(.0001,time);gain.gain.exponentialRampToValueAtTime(.035,time+.012);gain.gain.exponentialRampToValueAtTime(.0001,time+.085);oscillator.connect(gain);gain.connect(context.destination);oscillator.onended=()=>{oscillator.disconnect();gain.disconnect();};oscillator.start(time);oscillator.stop(time+.09);return true;}catch{return false;}
}
// Ephemeral monotonic durations only. No audio, transcript, admission ID or persistence.
export class VoiceTiming {
 constructor({now=()=>performance.now()}={}){this.now=now;this.points={};this.basis='manual';this.endpoint=0;}
 start({endpointMs=0,basis='manual'}={}){this.points={capture:this.now()};this.endpoint=Math.max(0,endpointMs);this.basis=basis;}
 mark(stage){if(this.points.capture!==undefined&&this.points[stage]===undefined)this.points[stage]=this.now();}
 snapshot(){
  const p=this.points,diff=(a,b)=>p[a]===undefined||p[b]===undefined?null:Math.max(0,Math.round(p[a]-p[b]));
  return{basis:this.basis,endpointMs:Math.round(this.endpoint),transcriptionMs:diff('transcribed','capture'),admissionMs:diff('admitted',p.sending===undefined?'transcribed':'sending'),replyWaitMs:diff('replied','admitted'),synthesisMs:diff('synthesized','replied'),playbackStartMs:diff('playing','synthesized'),totalMs:p.playing===undefined?null:Math.round(p.playing-p.capture+this.endpoint)};
 }
}
