import test from 'node:test';
import assert from 'node:assert/strict';
const module=await import('../src/lib/voice-turn.js').catch(()=>({}));
const block=(value=0,n=1600)=>Float32Array.from({length:n},(_,i)=>value*Math.sin(i*.13));
test('qualified speech finishes only after a conversational pause, with bounded pre-roll',()=>{
 assert.equal(typeof module.VoiceTurnDetector,'function','Automatic turn detection is missing');
 const detector=new module.VoiceTurnDetector({sampleRate:16000});let result;
 for(let i=0;i<5;i++)assert.equal(detector.push(block()),null);
 for(let i=0;i<8;i++)assert.equal(detector.push(block(.1)),null);
 for(let i=0;i<10;i++)assert.equal(detector.push(block()),null);
 for(let i=0;i<6&&!result;i++)result=detector.push(block());
 assert.equal(result.reason,'silence');assert.equal(result.autoSend,true);assert.ok(result.samples.length>=12800);assert.ok(result.samples.length<48000);
 assert.ok(result.samples.slice(0,3200).every(x=>x===0));
});

test('silence, low steady noise and brief bursts never produce an automatic turn',()=>{
 for(const amplitude of [0,.008]){const d=new module.VoiceTurnDetector({idleMs:5000});let r;for(let i=0;i<50;i++)r=d.push(block(amplitude))||r;assert.equal(r.reason,'idle');assert.equal(r.samples,null);}
 const d=new module.VoiceTurnDetector();d.push(block(.2));for(let i=0;i<20;i++)assert.equal(d.push(block()),null);assert.equal(d.voiced,0);
});
test('natural pauses shorter than the threshold remain in the same utterance',()=>{
 const d=new module.VoiceTurnDetector();for(let i=0;i<8;i++)d.push(block(.1));for(let i=0;i<10;i++)assert.equal(d.push(block()),null);for(let i=0;i<8;i++)assert.equal(d.push(block(.1)),null);let r;for(let i=0;i<15;i++)r=d.push(block())||r;assert.equal(r.reason,'silence');assert.ok(r.samples.length>=40000);
});
test('a long utterance stops for explicit review instead of automatically sending',()=>{
 const d=new module.VoiceTurnDetector();let r;for(let i=0;i<130&&!r;i++)r=d.push(block(.1));assert.equal(r.reason,'limit');assert.equal(r.autoSend,false);assert.ok(r.samples.length<=192000);assert.equal(d.push(block(.1)),null);
});
test('captured PCM encodes to a bounded mono 16k WAV independent of hardware sample rate',()=>{
 assert.equal(typeof module.voiceWav,'function','PCM upload encoding is missing');const samples=block(.1,48000);const data=module.voiceWav(samples,48000);const view=new DataView(data);assert.equal(new TextDecoder().decode(new Uint8Array(data,0,4)),'RIFF');assert.equal(view.getUint32(24,true),16000);assert.equal(view.getUint16(22,true),1);assert.equal(view.getUint32(40,true),32000);assert.equal(data.byteLength,32044);
});

test('repeated brief background sounds still reach the one-minute idle safety stop',()=>{
 const d=new module.VoiceTurnDetector();let r;for(let i=0;i<600&&!r;i++)r=d.push(block(i%20===0?.2:0));assert.equal(r?.reason,'idle');assert.equal(r.autoSend,false);
});


