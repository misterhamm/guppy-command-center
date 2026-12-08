import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import session from 'express-session';
import bcrypt from 'bcryptjs';
import { createAuth } from './auth.js';
import { createEmailArchiveRouter } from './email-archive-router.js';

test('archive, retry, undo and history share session/origin checks and reject client-selected messages/labels', async t => {
  const origin = 'https://dashboard.test', calls = [];
  const service = { list: async () => [], archive: async id => { calls.push(['archive', id]); return { ok: true }; },
    undo: async id => { calls.push(['undo', id]); return { archiveAction: {} }; }, retry: async id => { calls.push(['retry', id]); return { archiveAction: {} }; } };
  const app = express();
  app.use('/api', createAuth({ username: 'test', passwordHash: bcrypt.hashSync('test-only-password', 4), sessionSecret: 's'.repeat(64), origin }, { secure: false, store: new session.MemoryStore() }));
  app.use(express.json()); app.use('/api/email-review', createEmailArchiveRouter({ service }));
  const server = app.listen(0, '127.0.0.1'); t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body, extra = {}) => fetch(base + url, { method: 'POST', headers: { origin, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
  assert.equal((await fetch(base + '/api/email-review/archive-actions')).status, 401);
  assert.equal((await post('/api/email-review/archive', { id: 'queue:known' })).status, 401);
  const login = await post('/api/auth/login', { username: 'test', password: 'test-only-password', remember: false });
  const cookie = login.headers.get('set-cookie').split(';')[0]; await login.text();
  assert.equal((await post('/api/email-review/archive', { id: 'queue:known' }, { cookie, origin: 'https://evil.test' })).status, 403);
  assert.equal((await post('/api/email-review/archive', { id: 'queue:known', messageIds: ['attacker-selected'] }, { cookie })).status, 400);
  assert.equal((await post('/api/email-review/archive/test/undo', { labels: ['UNREAD'] }, { cookie })).status, 400);
  assert.equal((await post('/api/email-review/archive', { id: 'queue:known' }, { cookie })).status, 200);
  assert.equal((await post('/api/email-review/archive/test/undo', {}, { cookie })).status, 200);
  assert.equal((await post('/api/email-review/archive/test/retry', {}, { cookie })).status, 200);
  assert.deepEqual(calls, [['archive', 'queue:known'], ['undo', 'test'], ['retry', 'test']]);
  const history = await fetch(base + '/api/email-review/archive-actions', { headers: { cookie } });
  assert.deepEqual(await history.json(), { actions: [] });
});
