import {Router,json} from 'express';
import {rateLimit} from 'express-rate-limit';
import {VoiceTestService} from './voice-test.js';
const fail=(status,message)=>Object.assign(new Error(message),{status});
const only=(value,keys)=>{if(!value||Array.isArray(value)||typeof value!=='object'||Object.keys(value).some(key=>!keys.includes(key)))throw fail(400,'Invalid voice request.');};
const receipt=value=>{if(typeof value!=='string'||!value||value.length>160)throw fail(400,'Invalid voice receipt.');return value;};

export function spokenReply(text){
 if(typeof text!=='string'||!text.trim())throw fail(409,'No completed reply is available.');
 let clean=text.replace(/```[\s\S]*?(?:```|$)/g,' Code is available in the chat. ')
  .replace(/^MEDIA:\S+.*$/gm,' An attachment is available in the chat. ')
  .replace(/!\[([^\]]*)\]\([^)]+\)/g,'$1').replace(/\[([^\]]+)\]\([^)]+\)/g,'$1')
  .replace(/https?:\/\/\S+/g,'link in the chat').replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+\.\s+)/gm,'')
  .replace(/\*\*|__|`/g,'').replace(/\s+/g,' ').trim();
 const truncated=clean.length>900;
 if(truncated){let cut=clean.slice(0,900);const space=cut.lastIndexOf(' ');if(space>700)cut=cut.slice(0,space);clean=cut+'… The full reply is in the chat.';}
 if(!clean)throw fail(409,'This reply is available as text in the chat.');
 return{spokenText:clean,truncated};
}

export function createVoiceRouter({chat,audio=new VoiceTestService()}={}){
 const router=Router();
 router.use((_req,res,next)=>{res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});next();});
 const limited=()=>rateLimit({windowMs:15*60*1000,limit:60,standardHeaders:'draft-8',legacyHeaders:false,message:{error:'Too many voice requests. Wait a few minutes and try again.'}});
 const run=action=>async(req,res)=>{
  const controller=new AbortController();res.on('close',()=>{if(!res.writableEnded)controller.abort();});
  try{const result=await action(req,controller.signal);if(!await req.checkAuth())return res.status(401).json({error:'Sign in again. The private voice result was discarded.'});res.json(result);}
  catch(error){if(res.destroyed)return;const status=[400,404,409,413,415,429].includes(error.status)?error.status:503;res.status(status).json({error:status===503?'Voice is unavailable. Check your chat before resending a message.':error.message});}
 };
 router.post('/transcribe',limited(),json({limit:'1500kb'}),run((req,signal)=>audio.transcribe(req.body,signal)));
 router.post('/send',limited(),json({limit:'24kb'}),run(req=>{only(req.body,['text','submissionId','context']);if(req.body.context!==undefined&&(!req.body.context||typeof req.body.context!=='object'||Array.isArray(req.body.context)))throw fail(400,'Invalid voice context.');return chat.sendVoice(req.session.user.username,req.body);}));
 router.get('/reply',run(req=>{only(req.query,['admissionId']);return chat.voiceReply(req.session.user.username,receipt(req.query.admissionId));}));
 router.post('/speak',limited(),json({limit:'2kb'}),run(async(req,signal)=>{
  only(req.body,['admissionId']);const result=await chat.voiceReply(req.session.user.username,receipt(req.body.admissionId));
  if(result.status!=='complete')throw fail(409,'Only a successfully completed voice reply can be spoken. Check the chat for its status.');
  const prepared=spokenReply(result.text);const speech=await audio.speak(prepared.spokenText,signal);return{...prepared,...speech};
 }));
 router.use((error,_req,res,_next)=>res.status(error.status===413?413:400).json({error:error.status===413?'Voice request is too large.':'Invalid voice request.'}));
 return router;
}
