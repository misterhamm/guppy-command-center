import test from 'node:test';
import assert from 'node:assert/strict';
const module=await import('../src/lib/voice-reply.js').catch(()=>({}));
const flush=()=>new Promise(r=>setImmediate(r));
test('a completion hint wakes an owned receipt check without waiting for the fallback timer',async()=>{
 assert.equal(typeof module.watchVoiceReply,'function','Completion-aware receipt waiting is missing');
 let calls=0,result,scheduled;const watcher=module.watchVoiceReply({read:async()=>++calls===1?{status:'pending'}:{status:'complete',text:'Owned answer'},onResult:value=>result=value,onError:error=>{throw error;},schedule:fn=>{scheduled=fn;return 1;},unschedule:()=>{scheduled=null;}});
 await flush();assert.equal(calls,1);assert.equal(typeof scheduled,'function');watcher.wake();await flush();assert.equal(calls,2);assert.deepEqual(result,{status:'complete',text:'Owned answer'});assert.equal(scheduled,null);watcher.wake();await flush();assert.equal(calls,2);
});

test('wakeups coalesce while a receipt request is in flight and cancellation ignores late results',async()=>{
 let release,calls=0,result;const pending=new Promise(r=>release=r);const controller=new AbortController();const watcher=module.watchVoiceReply({signal:controller.signal,read:()=>{calls++;return pending;},onResult:r=>result=r,onError:e=>{throw e;}});await flush();watcher.wake();watcher.wake();assert.equal(calls,1);controller.abort();release({status:'complete',text:'Late private answer'});await flush();assert.equal(result,undefined);assert.equal(calls,1);
});
test('a completed chat hint never substitutes for a pending or failed owned receipt',async()=>{
 let release,calls=0,result,scheduled;const first=new Promise(r=>release=r);const watcher=module.watchVoiceReply({read:()=>++calls===1?first:Promise.resolve({status:'failed'}),onResult:r=>result=r,onError:e=>{throw e;},schedule:fn=>{scheduled=fn;return 1;},unschedule:()=>{scheduled=null;}});await flush();watcher.wake();release({status:'pending'});await flush();await flush();assert.equal(calls,2);assert.deepEqual(result,{status:'failed'});assert.equal(scheduled,null);
});

