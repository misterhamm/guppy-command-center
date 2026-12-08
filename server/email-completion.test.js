import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { completeEmailItem, emailCompletionHandler } from './email-completion.js';
import express from 'express';
import session from 'express-session';
import bcrypt from 'bcryptjs';
import { createAuth } from './auth.js';

async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'cc-email-complete-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stateFile = path.join(dir, 'state.json');
  const state = { watermark: '2026-12-08T13:00:00Z', processed: { email: 'run' }, pending_run: null,
    report_context: { start: '2026-12-07T13:00:00Z', end: '2026-12-08T13:00:00Z' },
    tasks: { action: { page_id: 'tracked-task' } }, queue: { 'message:read': { bucket: 'read', title: 'Review notice' }, optional: { bucket: 'optional' }, waiting: { bucket: 'waiting' }, hold: { bucket: 'hold' } } };
  await writeFile(stateFile, JSON.stringify(state));
  await writeFile(path.join(dir, 'config.json'), JSON.stringify({ activated_at: state.watermark }));
  return { state, stateFile };
}
test('queue check-off uses the existing locked helper and persists only its closed flag', async t => {
  const { state, stateFile } = await fixture(t);
  const result = await completeEmailItem('queue:message:read', { stateFile });
  assert.deepEqual(result, { ok: true, id: 'queue:message:read', kind: 'queue' });
  const expected = structuredClone(state); expected.queue['message:read'].closed = true;
  assert.deepEqual(JSON.parse(await readFile(stateFile, 'utf8')), expected);
  assert.deepEqual(await completeEmailItem('queue:message:read', { stateFile }), result);
});
test('queue check-off supports waiting and optional entries without touching tasks', async t => {
  const { stateFile } = await fixture(t);
  for (const key of ['waiting', 'optional']) assert.equal((await completeEmailItem('queue:' + key, { stateFile })).kind, 'queue');
  assert.equal(JSON.parse(await readFile(stateFile, 'utf8')).tasks.action.page_id, 'tracked-task');
});
test('task check-off completes and independently reads back the exact tracked Notion task', async t => {
  const { state, stateFile } = await fixture(t);
  let task = { id: 'tracked-task', name: 'Action', status: 'Not Started', done: false };
  const reads = [], writes = [];
  const getTask = async id => { reads.push(id); return { ...task }; };
  const updateTask = async (id, patch) => { writes.push([id, patch]); task = { ...task, ...patch }; };
  const result = await completeEmailItem('task:action', { stateFile, getTask, updateTask });
  assert.deepEqual(writes, [['tracked-task', { done: true, status: 'Done' }]]);
  assert.deepEqual(reads, ['tracked-task', 'tracked-task']);
  assert.equal(result.task.status, 'Done');
  assert.deepEqual(JSON.parse(await readFile(stateFile, 'utf8')), state);
  await completeEmailItem('task:action', { stateFile, getTask, updateTask });
  assert.equal(writes.length, 1); // repeated request never reopens or double-mutates
});
test('already Cancelled task is not rewritten as Done', async t => {
  const { stateFile } = await fixture(t);
  const result = await completeEmailItem('task:action', { stateFile, getTask: async () => ({ id: 'tracked-task', status: 'Cancelled', done: true }), updateTask: async () => assert.fail('No write expected') });
  assert.equal(result.task.status, 'Cancelled');
});
test('unknown, malformed, hidden and arbitrary task IDs cannot trigger mutations', async t => {
  const { state, stateFile } = await fixture(t);
  for (const id of ['', null, '../state.json', 'task:other', 'queue:missing', 'queue:hold', 'queue:__proto__']) {
    await assert.rejects(completeEmailItem(id, { stateFile, getTask: async () => assert.fail('No task read expected'), runClose: async () => assert.fail('No helper expected') }));
  }
  assert.deepEqual(JSON.parse(await readFile(stateFile, 'utf8')), state);
});
test('failed Notion writes and mismatched read-backs never claim completion', async t => {
  const { stateFile } = await fixture(t);
  const open = { id: 'tracked-task', status: 'Not Started', done: false };
  await assert.rejects(completeEmailItem('task:action', { stateFile, getTask: async () => open, updateTask: async () => { throw new Error('Notion offline'); } }));
  await assert.rejects(completeEmailItem('task:action', { stateFile, getTask: async () => open, updateTask: async () => {} }), /verify/i);
});
test('completion endpoint requires login, exact origin and only an item ID', async t => {
  const origin = 'https://dashboard.test';
  const calls = [];
  const app = express();
  app.use('/api', createAuth({ username: 'test', passwordHash: bcrypt.hashSync('test-only-password', 4), sessionSecret: 's'.repeat(64), origin }, { secure: false, store: new session.MemoryStore() }));
  app.use(express.json());
  app.post('/api/email-review/complete', emailCompletionHandler({ complete: async id => { calls.push(id); return { ok: true, id, kind: 'queue' }; } }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body, extra = {}) => fetch(base + url, { method: 'POST', headers: { origin, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
  assert.equal((await post('/api/email-review/complete', { id: 'queue:reading' })).status, 401);
  const login = await post('/api/auth/login', { username: 'test', password: 'test-only-password', remember: false });
  const cookie = login.headers.get('set-cookie').split(';')[0]; await login.text();
  assert.equal((await post('/api/email-review/complete', { id: 'queue:reading' }, { cookie, origin: 'https://evil.test' })).status, 403);
  assert.equal((await post('/api/email-review/complete', { id: 'queue:reading', command: 'unexpected' }, { cookie })).status, 400);
  const response = await post('/api/email-review/complete', { id: 'queue:reading' }, { cookie });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, id: 'queue:reading', kind: 'queue' });
  assert.deepEqual(calls, ['queue:reading']);
});

test('failed helper and unverified queue writes remain failures', async t => {
  const { stateFile } = await fixture(t);
  await assert.rejects(completeEmailItem('queue:optional', { stateFile, runClose: async () => { throw new Error('Busy'); } }));
  await assert.rejects(completeEmailItem('queue:optional', { stateFile, runClose: async () => {} }), /verify/i);
});
