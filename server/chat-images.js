import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync, readdirSync, statSync, lstatSync, openSync, fsyncSync, closeSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const exec = promisify(execFile);
export const IMAGE_LIMIT = 4;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const validId = value => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const fail = (status,message) => Object.assign(new Error(message),{status});
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const validator = fileURLToPath(new URL('./image-validate.py',import.meta.url));
const syncFile = filename => { const fd=openSync(filename,'r');try{fsyncSync(fd);}finally{closeSync(fd);} };
const remove = filename => {try{unlinkSync(filename);}catch(e){if(e.code!=='ENOENT')throw e;}};
export class ChatImages {
 constructor({directory='/var/lib/guppy-command-center/chat/images'}={}){this.directory=directory;this.queue=Promise.resolve();this.queued=0;}
 folder(username){return path.join(this.directory,digest(Buffer.from(username)));}
 info(username,id){
  if(!validId(id))throw fail(400,'Invalid image attachment.');
  try{
   const folder=this.folder(username),meta=JSON.parse(readFileSync(path.join(folder,id+'.json'),'utf8')),file=path.join(folder,id+'.data');
   if(meta.id!==id||!['image/png','image/jpeg','image/webp'].includes(meta.mime)||!lstatSync(file).isFile()||lstatSync(file).isSymbolicLink())throw new Error('Invalid image');
   return {id:meta.id,name:meta.name,mime:meta.mime,width:meta.width,height:meta.height,size:meta.size};
  }catch{throw fail(404,'Image unavailable. Paste it again.');}
 }
 read(username,id){const info=this.info(username,id),folder=this.folder(username),meta=JSON.parse(readFileSync(path.join(folder,id+'.json'),'utf8')),data=readFileSync(path.join(folder,id+'.data'));if(digest(data)!==meta.sha256)throw fail(409,'Image changed on disk. Paste it again.');return{info,data};}
 clean(username,ids=[]){
  if(!Array.isArray(ids)||ids.length>IMAGE_LIMIT||new Set(ids).size!==ids.length)throw fail(400,'Attach at most four different images.');
  return ids.map(id=>this.info(username,id));
 }
 async upload(username,body={}){
  if(!body||Object.keys(body).some(k=>!['name','dataUrl'].includes(k))||typeof body.name!=='string'||typeof body.dataUrl!=='string')throw fail(400,'Invalid image upload.');
  const match=/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(body.dataUrl);
  if(!match)throw fail(415,'Use a PNG, JPEG, or WebP image.');
  if(match[2].length>Math.ceil(MAX_IMAGE_BYTES/3)*4)throw fail(413,'Images must be 5 MB or smaller.');
  const data=Buffer.from(match[2],'base64');if(!data.length||data.length>MAX_IMAGE_BYTES||data.toString('base64')!==match[2])throw fail(413,'Invalid image or image larger than 5 MB.');
  if(this.queued>=4)throw fail(429,'Several images are processing. Wait and try again.');
  this.queued++;
  const previous=this.queue;let release;this.queue=new Promise(resolve=>{release=resolve;});
  await previous;
  const folder=this.folder(username),id=randomUUID(),raw=path.join(folder,id+'.raw'),normalized=path.join(folder,id+'.normalized'),target=path.join(folder,id+'.data'),metaFile=path.join(folder,id+'.json'),metaTemp=metaFile+'.tmp';
  try{
   mkdirSync(folder,{recursive:true,mode:0o700});
   const files=readdirSync(folder).filter(n=>n.endsWith('.data'));
   const used=files.reduce((sum,name)=>sum+statSync(path.join(folder,name)).size,0);
   if(files.length>=2000||used+data.length>256*1024*1024)throw fail(413,'Private image storage is full. Existing attachments have been kept.');
   writeFileSync(raw,data,{mode:0o600,flag:'wx'});
   let decoded;
   try{
    // Use the installed Hermes runtime, not an ambient/system Python or a pinned dependency generation.
    const cli=process.env.CC_HERMES_CLI||'/usr/local/lib/hermes-agent/.hermes/bin/hermes';
    const launch=await exec(cli,['--print-runtime-command','--module','runpy'],{timeout:15000,maxBuffer:16384});
    const command=JSON.parse(launch.stdout);
    // Preserve the launcher's dependency selection/lease; run this app-owned script instead of a module.
    const entry="runpy.run_module('runpy', run_name='__main__', alter_sys=True)";
    if(!Array.isArray(command)||command[1]!=='-I'||command[2]!=='-c'||!command[3]?.endsWith(entry))throw new Error('Unsupported image runtime');
    command[3]=command[3].slice(0,-entry.length)+"runpy.run_path(sys.argv.pop(1), run_name='__main__')";
    const {stdout}=await exec(command[0],[...command.slice(1),validator,raw,normalized],{timeout:15000,maxBuffer:8192});decoded=JSON.parse(stdout);
   }catch(error){let message;try{message=JSON.parse(error.stdout).error;}catch{}throw fail(message?415:503,message||'Image processing is unavailable. Keep this page open and retry.');}
   if(decoded.mime!==match[1])throw fail(415,'The image format does not match its file type.');
   const bytes=readFileSync(normalized);if(used+bytes.length>256*1024*1024)throw fail(413,'Private image storage is full. Existing attachments have been kept.');
   const name=body.name.split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g,'').slice(0,140)||'Pasted image';
   const info={id,name,mime:decoded.mime,width:decoded.width,height:decoded.height,size:bytes.length};
   syncFile(normalized);renameSync(normalized,target);
   writeFileSync(metaTemp,JSON.stringify({...info,sha256:digest(bytes)})+'\n',{mode:0o600,flag:'wx'});syncFile(metaTemp);renameSync(metaTemp,metaFile);syncFile(folder);
   return info;
  }catch(error){remove(target);remove(metaFile);throw error;}
  finally{try{remove(raw);remove(normalized);remove(metaTemp);}finally{this.queued--;release();}}
 }
}
