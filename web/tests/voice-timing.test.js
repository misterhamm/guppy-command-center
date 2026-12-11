import test from 'node:test';
import assert from 'node:assert/strict';
const module=await import('../src/lib/voice-timing.js').catch(()=>({}));
test('turn timing includes end-of-speech detection through actual playback, not merely synthesis readiness',()=>{
 assert.equal(typeof module.VoiceTiming,'function','Per-stage voice timing is missing');let time=2000;const clock=new module.VoiceTiming({now:()=>time});clock.start({endpointMs:1400,basis:'speech'});time+=1200;clock.mark('transcribed');time+=100;clock.mark('admitted');time+=3000;clock.mark('replied');time+=500;clock.mark('synthesized');assert.equal(clock.snapshot().totalMs,null);time+=30;clock.mark('playing');assert.deepEqual(clock.snapshot(),{basis:'speech',endpointMs:1400,transcriptionMs:1200,admissionMs:100,replyWaitMs:3000,synthesisMs:500,playbackStartMs:30,totalMs:6230});
});

test('the optional ready cue uses the already-running capture context and a bounded quiet tone',()=>{
 const log=[],gain={gain:{setValueAtTime:(...a)=>log.push(['startGain',...a]),exponentialRampToValueAtTime:(...a)=>log.push(['ramp',...a])},connect:()=>{},disconnect:()=>{}},osc={frequency:{value:0},connect:()=>{},start:t=>log.push(['start',t]),stop:t=>log.push(['stop',t]),disconnect:()=>{}};const context={state:'running',currentTime:10,destination:{},createOscillator:()=>osc,createGain:()=>gain};assert.equal(module.readyCue(context),true);assert.equal(osc.frequency.value,660);assert.deepEqual(log.at(-1),['stop',10.09]);assert.equal(module.readyCue({...context,state:'closed'}),false);
});
test('replay does not rewrite the first playback timing and review time is not attributed to admission',()=>{
 let time=1000;const c=new module.VoiceTiming({now:()=>time});c.start();time=2000;c.mark('transcribed');time=12000;c.mark('sending');time=12100;c.mark('admitted');time=13000;c.mark('replied');time=13500;c.mark('synthesized');time=13600;c.mark('playing');assert.equal(c.snapshot().admissionMs,100);const total=c.snapshot().totalMs;time=20000;c.mark('playing');assert.equal(c.snapshot().totalMs,total);
});

