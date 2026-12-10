import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ChatWorkspace, cleanReferences } from './chat-workspace.js';
const deviceId = '12345678-1234-4123-8123-123456789012';
function fixture(t) { const directory = mkdtempSync(path.join(os.tmpdir(), 'cc-workspace-')); t.after(() => rmSync(directory, {recursive:true,force:true})); return { directory, store: new ChatWorkspace({directory}) }; }
test('private account/device draft persists across restart with stale-write rejection', t => {
 const {store,directory}=fixture(t); assert.deepEqual(store.get('chris',deviceId),{revision:0,text:'',references:[],images:[]});
 const body={deviceId,revision:0,text:'private draft',references:[{type:'task',id:'task1',title:'Example',url:'javascript:bad'}]};
 assert.equal(store.put('chris',body).revision,1);
 assert.throws(()=>store.put('chris',body),e=>e.status===409);
 assert.equal(new ChatWorkspace({directory}).get('chris',deviceId).text,'private draft');
 assert.equal(store.get('another-user',deviceId).text,'');
 assert.equal(store.get('chris','22345678-1234-4123-8123-123456789012').text,'');
 assert.deepEqual(store.get('chris',deviceId).references,[{type:'task',id:'task1',title:'Example'}]);
 assert.equal(statSync(directory).mode & 0o777,0o700);
 assert.equal(store.put('chris',{...body,revision:1,text:''}).text,'');
 assert.equal(new ChatWorkspace({directory}).get('chris',deviceId).text,'');
});
test('workspace rejects paths, oversize text, invalid revisions and unbounded references',t=>{
 const {store}=fixture(t);
 for(const id of ['../../bad','',null]) assert.throws(()=>store.get('chris',id),e=>e.status===400);
 for(const body of [{deviceId,revision:-1,text:'a'},{deviceId,revision:0,text:'🔥'.repeat(5000)},{deviceId,revision:0,text:'a',username:'other'},{deviceId,revision:0,text:'a',references:[{type:'path',id:'/etc/passwd',title:'bad'}]}]) assert.throws(()=>store.put('chris',body),e=>e.status===400);
 assert.throws(()=>cleanReferences(Array(4).fill({type:'task',id:'1',title:'a'})),e=>e.status===400);
 assert.throws(()=>cleanReferences([{type:'task',id:'1\n2',title:'a'}]),e=>e.status===400);
 assert.deepEqual(cleanReferences([{type:'task',id:'1',title:'a'},{type:'task',id:'1',title:'b'}]),[{type:'task',id:'1',title:'a'}]);
});
