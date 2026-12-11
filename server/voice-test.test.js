import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import session from 'express-session';
import bcrypt from 'bcryptjs';
import {createAuth} from './auth.js';
const module=await import('./voice-test.js').catch(()=>({}));
const wav=Buffer.alloc(44+3200);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(3200,40);
export const audio='data:audio/wav;base64,'+wav.toString('base64');
test('voice check transcribes and returns a clearly diagnostic spoken echo, without an agent turn',async()=>{
 assert.equal(typeof module.VoiceTestService,'function','Voice check service is not implemented');
 const calls=[];const service=new module.VoiceTestService({request:async(path,body)=>{calls.push({path,body});if(path==='/api/config')return {stt:{provider:'local',enabled:true},tts:{provider:'edge'}};if(path==='/api/audio/transcribe')return {ok:true,provider:'local',transcript:'Do not create a task.'};if(path==='/api/audio/speak')return {ok:true,provider:'edge',data_url:audio};throw Error('Unexpected upstream request');}});
 const result=await service.check({dataUrl:audio});assert.equal(result.transcript,'Do not create a task.');assert.match(result.reply,/voice check/i);assert.match(result.reply,/Do not create a task/);assert.equal(result.audioDataUrl,audio);assert.equal(result.diagnostic,true);assert.deepEqual(calls.filter(c=>c.path!=='/api/config').map(c=>c.path),['/api/audio/transcribe','/api/audio/speak']);assert.ok(result.timings.totalMs>=0);
});

const free={stt:{provider:'local',enabled:true},tts:{provider:'edge'}};
test('transcription can run without generating a diagnostic reply',async()=>{
 const calls=[];const service=new module.VoiceTestService({normalize:async()=>audio,request:async path=>{calls.push(path);return path==='/api/config'?free:{ok:true,provider:'local',transcript:'A real voice message'};}});
 assert.equal(typeof service.transcribe,'function','Reusable transcription is missing');const r=await service.transcribe({dataUrl:audio});assert.equal(r.transcript,'A real voice message');assert.deepEqual(calls,['/api/config','/api/audio/transcribe']);
});

const reply=async(path)=>path==='/api/config'?free:path==='/api/audio/transcribe'?{ok:true,provider:'local',transcript:'Test sentence'}:{ok:true,provider:'edge',data_url:audio};
test('a completed reply can use free synthesis without another transcription',async()=>{
 const calls=[];const service=new module.VoiceTestService({request:async(path,body)=>{calls.push({path,body});return path==='/api/config'?free:{ok:true,provider:'edge',data_url:audio};}});
 assert.equal(typeof service.speak,'function','Reusable speech is missing');const r=await service.speak('The actual reply.');assert.equal(r.audioDataUrl,audio);assert.deepEqual(calls.map(c=>c.path),['/api/config','/api/audio/speak']);assert.equal(calls[1].body.text,'The actual reply.');
});
test('paid or disabled providers are refused before transcription' ,async()=>{
 for(const config of [{...free,stt:{provider:'openai'}},{...free,tts:{provider:'openai'}},{...free,stt:{provider:'local',enabled:false}}]){
  const calls=[];const service=new module.VoiceTestService({normalize:async()=>audio,request:async path=>{calls.push(path);return config;}});
  await assert.rejects(service.check({dataUrl:audio}),e=>e.status===409);assert.deepEqual(calls,['/api/config']);
 }
});
test('provider changes during transcription cannot silently select paid synthesis',async()=>{
 let changed=false;const calls=[];const service=new module.VoiceTestService({normalize:async()=>audio,request:async path=>{calls.push(path);if(path==='/api/config')return changed?{...free,tts:{provider:'openai'}}:free;changed=true;return{ok:true,provider:'local',transcript:'Test'};}});
 await assert.rejects(service.check({dataUrl:audio}),e=>e.status===409);assert.equal(calls.includes('/api/audio/speak'),false);
});
test('invalid inputs, foreign profiles and excessive uploads never reach speech services',async()=>{
 let calls=0;const service=new module.VoiceTestService({request:async()=>{calls++;}});
 for(const body of [{},null,{dataUrl:audio,profile:'another-agent'},{dataUrl:'file:///etc/passwd'},{dataUrl:'data:image/svg+xml;base64,YQ=='},{dataUrl:'data:audio/wav;base64,a==='},{dataUrl:'data:audio/wav;base64,'+Buffer.alloc(1024*1024+1).toString('base64')}])await assert.rejects(service.check(body),e=>[400,413,415].includes(e.status));assert.equal(calls,0);
});
test('real decoder rejects corrupt and overlength audio before provider requests',async()=>{
 let calls=0;const service=new module.VoiceTestService({request:async()=>{calls++;}});
 await assert.rejects(service.check({dataUrl:'data:audio/wav;base64,'+Buffer.from('not audio').toString('base64')}),e=>e.status===415);
 const long=Buffer.alloc(44+13*32000);wav.subarray(0,44).copy(long);long.writeUInt32LE(long.length-8,4);long.writeUInt32LE(long.length-44,40);
 await assert.rejects(service.check({dataUrl:'data:audio/wav;base64,'+long.toString('base64')}),e=>e.status===413);assert.equal(calls,0);
});
test('silence produces no invented transcript or spoken reply',async()=>{
 const calls=[];const service=new module.VoiceTestService({normalize:async()=>audio,request:async path=>{calls.push(path);return path==='/api/config'?free:{ok:true,provider:'local',transcript:''};}});
 const result=await service.check({dataUrl:audio});assert.equal(result.transcript,'');assert.equal(result.audioDataUrl,null);assert.equal(calls.includes('/api/audio/speak'),false);
});
test('the bounded processing slot rejects concurrent checks and releases after failure',async()=>{
 let release;const wait=new Promise(r=>{release=r;});const service=new module.VoiceTestService({normalize:async()=>{await wait;throw new Error('decode fixture failure');},request:reply});
 const first=service.check({dataUrl:audio});await assert.rejects(service.check({dataUrl:audio}),e=>e.status===429);release();await assert.rejects(first,/decode fixture/);assert.equal(service.busy,false);
});
test('unexpected upstream providers and non-audio replies fail closed',async()=>{
 for(const malformed of [{ok:true,provider:'openai',data_url:audio},{ok:true,provider:'edge',data_url:'javascript:alert(1)'},{ok:false,provider:'edge',data_url:audio}]){
  const service=new module.VoiceTestService({normalize:async()=>audio,request:async path=>path==='/api/audio/speak'?malformed:reply(path)});await assert.rejects(service.check({dataUrl:audio}),e=>e.status===503);
 }
 await assert.rejects(module.nativeVoiceRequest('/api/audio/voice-live/session',{}),e=>e.status===503);
});
async function routerFixture(t,service,limit=20){
 const app=express(),origin='https://voice-test.invalid';
 app.use('/api',createAuth({username:'tester',passwordHash:bcrypt.hashSync('fixture-password',4),sessionSecret:'v'.repeat(64),origin},{store:new session.MemoryStore(),secure:false}));
 app.use('/api/voice',module.createVoiceTestRouter({service,limit}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
 const url='http://127.0.0.1:'+server.address().port;
 const login=await fetch(url+'/api/auth/login',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({username:'tester',password:'fixture-password'})});await login.json();const cookie=login.headers.get('set-cookie').split(';')[0];
 return{url,origin,cookie,post:(body={},extra={})=>fetch(url+'/api/voice',{method:'POST',headers:{origin,cookie,'Content-Type':'application/json',...extra},body:JSON.stringify(body)})};
}
test('voice routes require authentication and matching Origin, and never expose internal errors',async t=>{
 let called=0;const f=await routerFixture(t,{check:async()=>{called++;throw new Error('private-credential-fixture');}});
 let r=await f.post({}, {cookie:''});assert.equal(r.status,401);await r.text();r=await f.post({}, {origin:'https://foreign.invalid'});assert.equal(r.status,403);await r.text();assert.equal(called,0);
 r=await f.post();assert.equal(r.status,503);assert.equal((await r.text()).includes('private-credential-fixture'),false);
});
test('logging out while speech is processing discards its private result',async t=>{
 let release,entered;const reached=new Promise(r=>{entered=r;}),wait=new Promise(r=>{release=r;});const f=await routerFixture(t,{check:async()=>{entered();await wait;return {diagnostic:true,transcript:'private fixture'};}});
 const pending=f.post();await reached;const logout=await fetch(f.url+'/api/auth/logout',{method:'POST',headers:{origin:f.origin,cookie:f.cookie}});await logout.text();release();const r=await pending;assert.equal(r.status,401);assert.equal((await r.text()).includes('private fixture'),false);
});
test('voice requests are rate limited before speech work',async t=>{
 let called=0;const f=await routerFixture(t,{check:async()=>{called++;return{diagnostic:true};}},2);
 for(let i=0;i<2;i++){const r=await f.post();assert.equal(r.status,200);await r.text();}const r=await f.post();assert.equal(r.status,429);await r.text();assert.equal(called,2);
});
