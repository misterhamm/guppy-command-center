import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import session from 'express-session';
import bcrypt from 'bcryptjs';
import {createAuth} from './auth.js';
const module=await import('./voice-chat.js').catch(()=>({}));
async function fixture(t){
 assert.equal(typeof module.createVoiceRouter,'function','Real voice routes are not implemented');
 const calls=[],chat={sendVoice:async(user,body)=>{calls.push(['send',user,body]);return{ok:true,admissionId:'owned-receipt'};},voiceReply:async(user,id)=>{calls.push(['reply',user,id]);if(id!=='owned-receipt')throw Object.assign(Error('Not yours'),{status:404});return{status:'complete',text:'The actual **GUPPI** answer.'};}},audio={transcribe:async body=>{calls.push(['transcribe',body]);return{transcript:'Voice question',timings:{transcribeMs:1}};},speak:async text=>{calls.push(['speak',text]);return{audioDataUrl:'data:audio/wav;base64,fixture',timings:{synthesizeMs:1}};}};
 const app=express(),origin='https://voice-fixture.invalid';app.use('/api',createAuth({username:'tester',passwordHash:bcrypt.hashSync('voice-password',4),sessionSecret:'x'.repeat(64),origin},{store:new session.MemoryStore(),secure:false}));app.use('/api/voice',module.createVoiceRouter({chat,audio}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));const base='http://127.0.0.1:'+server.address().port;
 const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({username:'tester',password:'voice-password'})});await login.text();const cookie=login.headers.get('set-cookie').split(';')[0];
 return{calls,chat,audio,base,origin,cookie,post:(path,body,headers={})=>fetch(base+'/api/voice'+path,{method:'POST',headers:{origin,cookie,'Content-Type':'application/json',...headers},body:JSON.stringify(body)})};
}
test('voice routes send a normal account-bound turn and synthesize only its actual completed answer',async t=>{
 const f=await fixture(t);let r=await f.post('/transcribe',{dataUrl:'recording-fixture'});assert.equal(r.status,200);assert.equal((await r.json()).transcript,'Voice question');r=await f.post('/send',{text:'Voice question',submissionId:'voice-submission-1234',context:{}});assert.equal(r.status,200);assert.equal((await r.json()).admissionId,'owned-receipt');r=await f.post('/speak',{admissionId:'owned-receipt'});assert.equal(r.status,200);const spoken=await r.json();assert.equal(spoken.spokenText,'The actual GUPPI answer.');assert.equal(f.calls.find(c=>c[0]==='send')[1],'tester');assert.equal(f.calls.find(c=>c[0]==='speak')[1],'The actual GUPPI answer.');assert.equal(r.headers.get('cache-control'),'private, no-store');
});

test('all real voice routes require authentication and same-origin writes',async t=>{
 const f=await fixture(t);
 for(const path of ['/transcribe','/send','/speak']){
  let r=await f.post(path,{}, {cookie:''});assert.equal(r.status,401);await r.text();
  r=await f.post(path,{}, {origin:'https://foreign.invalid'});assert.equal(r.status,403);await r.text();
 }
 const r=await fetch(f.base+'/api/voice/reply?admissionId=owned-receipt');assert.equal(r.status,401);await r.text();assert.equal(f.calls.length,0);
});
test('clients cannot supply speech text, foreign sessions, arbitrary images or RPC selectors',async t=>{
 const f=await fixture(t);
 for(const body of [{admissionId:'owned-receipt',text:'Invented reply'},{admissionId:'owned-receipt',sessionId:'foreign'}]){const r=await f.post('/speak',body);assert.equal(r.status,400);await r.text();}
 for(const extra of [{images:[]},{workspace:{}},{model_override:'other'},{sessionId:'foreign'},{context:[]}]){const r=await f.post('/send',{text:'Question',submissionId:'voice-submission-1234',...extra});assert.equal(r.status,400);await r.text();}
 const r=await f.post('/speak',{admissionId:'not-owned'});assert.equal(r.status,404);await r.text();assert.equal(f.calls.filter(c=>c[0]==='speak'||c[0]==='send').length,0);
});
test('pending, interrupted, unknown and failed replies never reach synthesis',async t=>{
 const f=await fixture(t);for(const status of ['pending','failed','unknown']){f.chat.voiceReply=async()=>({status,text:'Do not speak this'});const r=await f.post('/speak',{admissionId:'owned-receipt'});assert.equal(r.status,409);await r.text();}assert.equal(f.calls.filter(c=>c[0]==='speak').length,0);
});
test('logout during synthesis discards the result and internal failures stay private',async t=>{
 const f=await fixture(t);let started,release;const began=new Promise(r=>started=r),gate=new Promise(r=>release=r);f.audio.speak=async()=>{started();await gate;return{audioDataUrl:'private-result'};};
 const pending=f.post('/speak',{admissionId:'owned-receipt'});await began;const logout=await fetch(f.base+'/api/auth/logout',{method:'POST',headers:{origin:f.origin,cookie:f.cookie}});await logout.text();release();const r=await pending;assert.equal(r.status,401);assert.doesNotMatch(await r.text(),/private-result/);
});
test('spoken formatting is bounded and leaves the complete result in chat',()=>{
 const r=module.spokenReply('## Heading\n**Answer** [reference](https://example.com/private)\n```js\nsecret code\n```\n'+'More details. '.repeat(100));assert.ok(r.truncated);assert.ok(r.spokenText.length<=950);assert.doesNotMatch(r.spokenText,/https:|secret code|\*\*/);assert.match(r.spokenText,/full reply is in the chat/);
});
