import { Router, json } from 'express';
import { rateLimit } from 'express-rate-limit';
import { ChatService } from './chat-service.js';

export function createChatRouter({ service = new ChatService(), heartbeatMs = 10000 } = {}) {
  const router = Router();
  router.use(json({ limit: '24kb' }));
  const actionLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 90, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many chat requests. Try again shortly.' } });
  const run = action => async (req, res) => {
    try { res.json(await action(req)); }
    catch (error) {
      const status = [400, 409, 429].includes(error.status) ? error.status : 503;
      res.status(status).json({ error: status === 503 ? 'GUPPI is unavailable. Your conversation is saved; reconnect before retrying.' : error.message });
    }
  };
  router.get('/chat', run(req => service.snapshot(req.session.user.username)));
  router.post('/chat', actionLimit, run(req => service.send(req.session.user.username, req.body || {})));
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
  return router;
}
