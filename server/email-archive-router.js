import { Router } from 'express';
import { createEmailArchiveService } from './email-archive.js';

export function createEmailArchiveRouter({ service = createEmailArchiveService(), available = () => true, invalidate = () => {} } = {}) {
  const router = Router();
  const handle = (fn, write = false) => async (req, res) => {
    if (write && !available()) return res.status(503).json({ error: 'Email archive is unavailable' });
    try { return res.json(await fn(req)); }
    catch (error) {
      console.error('[email-archive]', error.message);
      return res.status(error.status || 503).json({ error: error.status ? error.message : 'The action could not be confirmed. Check Recent archive actions before retrying.' });
    } finally { if (write) invalidate(); }
  };
  router.get('/archive-actions', handle(async () => ({ actions: await service.list() })));
  router.post('/archive', handle(req => {
    if (!req.body || Object.keys(req.body).some(k => k !== 'id') || typeof req.body.id !== 'string') throw Object.assign(new Error('Only an existing email item ID is accepted'), { status: 400 });
    return service.archive(req.body.id);
  }, true));
  for (const action of ['retry', 'undo']) router.post(`/archive/:operationId/${action}`, handle(req => {
    if (req.body && Object.keys(req.body).length) throw Object.assign(new Error('This action accepts no message IDs or labels'), { status: 400 });
    return service[action](req.params.operationId);
  }, true));
  return router;
}
