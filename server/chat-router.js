import { Router, json } from 'express';
import { rateLimit } from 'express-rate-limit';
import { ChatService } from './chat-service.js';
import { ChatWorkspace } from './chat-workspace.js';
import {createVoiceRouter} from './voice-chat.js';

export function createChatRouter({ service = new ChatService(), workspace, voiceAudio, heartbeatMs = 10000 } = {}) {
  workspace ||= new ChatWorkspace({images:service.images});
  const images=workspace.images;
  if(service instanceof ChatService)service.images=images;
  const router = Router();
  router.use('/voice',createVoiceRouter({chat:service,audio:voiceAudio}));
  const uploadLimit=rateLimit({windowMs:15*60*1000,limit:30,standardHeaders:'draft-8',legacyHeaders:false,message:{error:'Too many image uploads. Wait and try again.'}});
  router.post('/images',uploadLimit,json({limit:'7mb'}),async(req,res)=>{try{res.json(await images.upload(req.session.user.username,req.body));}catch(error){const status=[400,404,409,413,415,429,503].includes(error.status)?error.status:503;res.status(status).json({error:status===503?'Image processing is unavailable. Keep this page open and retry.':error.message});}});
  router.get('/images/:id',(req,res)=>{try{const {info,data}=images.read(req.session.user.username,req.params.id);res.set({'Content-Type':info.mime,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}).send(data);}catch(error){res.status(error.status||404).json({error:'Image unavailable.'});}});
  router.use(json({ limit: '24kb' }));
  const actionLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 90, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many chat requests. Try again shortly.' } });
  const run = action => async (req, res) => {
    try { res.json(await action(req)); }
    catch (error) {
      const status = [400, 404, 409, 413, 415, 429].includes(error.status) ? error.status : 503;
      res.status(status).json({ error: status === 503 ? 'GUPPI is unavailable. Your conversation is saved; reconnect before retrying.' : error.message });
    }
  };
  router.get('/workspace', run(req => workspace.get(req.session.user.username, req.query.deviceId)));
  router.put('/workspace', run(req => workspace.put(req.session.user.username, req.body)));
  router.get('/chat', run(req => service.snapshot(req.session.user.username)));
  router.post('/chat', actionLimit, run(async req => {
    const body = req.body || {}, username = req.session.user.username;
    let draft;
    if (body.workspace !== undefined) {
      if (!body.workspace || Object.keys(body.workspace).some(key => !['deviceId','revision'].includes(key)) || !Number.isSafeInteger(body.workspace.revision)) throw Object.assign(new Error('Invalid draft submission.'), {status:400});
      draft = workspace.get(username, body.workspace.deviceId);
      if (draft.revision !== body.workspace.revision || draft.text !== body.text || JSON.stringify(draft.images.map(image=>image.id)) !== JSON.stringify(body.images || [])) throw Object.assign(new Error('The saved draft changed. Reload it before sending.'), {status:409});
    }
    const result = await service.send(username, body);
    if (!draft) return result;
    // The confirmed prompt consumes only its exact revision; newer drafts are never erased.
    try {
      return { ...result, workspace: workspace.put(username, {deviceId:body.workspace.deviceId,revision:draft.revision,text:'',references:draft.references,images:[]}) };
    } catch (error) {
      return { ...result, workspaceConflict: error.status === 409, draftWarning: 'Message sent, but draft cleanup needs attention. Do not resend the message.' };
    }
  }));
  router.post('/stop', actionLimit, run(req => service.stop(req.session.user.username)));
  router.post('/respond', actionLimit, run(req => service.respond(req.session.user.username, req.body || {})));
  router.get('/events', async (req, res) => {
    let unsubscribe = () => {}, timer, closed = false, started = false, queue = Promise.resolve();
    const buffered = [];
    const close = () => { if (closed) return; closed = true; clearInterval(timer); unsubscribe(); res.end(); };
    req.on('close', close);
    const emit = data => {
      if (!started) { buffered.push(data); return; }
      queue = queue.then(async () => {
        if (closed) return;
        if (!await req.checkAuth()) {
          res.write('data: {"type":"expired"}\n\n'); close(); return;
        }
        if (res.writableLength > 512000) { close(); return; }
        res.write(`data: ${JSON.stringify(data)}\n\n`);
        if (data.type === 'disconnected') close();
      }).catch(close);
    };
    try {
      unsubscribe = service.subscribe(req.session.user.username, emit);
      const snapshot = await service.snapshot(req.session.user.username);
      if (closed) { unsubscribe(); return; }
      if (!await req.checkAuth()) { res.status(401).json({ error: 'Sign in required' }); close(); return; }
      res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
      res.flushHeaders();
      started = true;
      emit({ type: 'snapshot', ...snapshot });
      for (const event of buffered) emit(event);
      timer = setInterval(() => emit({ type: 'heartbeat' }), heartbeatMs);
      timer.unref();
    } catch (error) {
      unsubscribe();
      if (!closed && !res.headersSent) res.status(error.status === 429 ? 429 : 503).json({ error: 'Chat connection unavailable. Try reconnecting.' });
      close();
    }
  });
  router.use((error,_req,res,_next)=>res.status(error.status===413?413:400).json({error:error.status===413?'Image upload is too large (maximum 5 MB per image).':'Invalid request.'}));
  return router;
}
