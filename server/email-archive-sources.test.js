import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { resolveArchiveSources } from './email-archive-sources.js';
const MID = '1111111111111111', LATER = '2222222222222222', THREAD = 'aaaaaaaaaaaaaaaa', RUN = '0123456789abcdef';
const url = `https://mail.google.com/mail/u/user@example.com/#all/${THREAD}`;
async function fixture(t) {
  const home = await mkdtemp(path.join(tmpdir(), 'cc-archive-sources-')); t.after(() => rm(home, { recursive: true, force: true }));
  const run = path.join(home, 'runs', RUN); await mkdir(run, { recursive: true });
  const state = { tasks: { action: { page_id: 'task' } }, queue: { read: { bucket: 'read', title: 'Notice', url } }, processed: { [MID]: RUN, [LATER]: RUN } };
  const write = async (file, value) => writeFile(path.join(home, file), JSON.stringify(value));
  await write('state.json', state); await write('config.json', { account: 'user@example.com' });
  await write(`runs/${RUN}/input.json`, { messages: [{ id: MID, thread_id: THREAD, url }, { id: LATER, thread_id: THREAD, url }] });
  await write(`runs/${RUN}/decisions.json`, [{ id: MID, bucket: 'read', queue_key: 'read' }, { id: LATER, bucket: 'hold' }]);
  return { home, state, write };
}
test('resolves only the decision-bound message, never the thread ID or later replies', async t => {
  const f = await fixture(t);
  const p = await resolveArchiveSources('queue:read', { home: f.home });
  assert.deepEqual(p.messages, [{ id: MID, threadId: THREAD }]);
});
test('action sources require an action decision tied to that obligation', async t => {
  const f = await fixture(t);
  await f.write(`runs/${RUN}/decisions.json`, [{ id: MID, bucket: 'action', obligation_key: 'action' }, { id: LATER, bucket: 'action', obligation_key: 'unrelated' }]);
  const p = await resolveArchiveSources('task:action', { home: f.home, getTask: async () => ({ id: 'task', name: 'Task', link: url }) });
  assert.deepEqual(p.messages, [{ id: MID, threadId: THREAD }]);
});
test('uncommitted, wrong-account and unknown source links fail closed', async t => {
  const f = await fixture(t); f.state.processed = {}; await f.write('state.json', f.state);
  await assert.rejects(resolveArchiveSources('queue:read', { home: f.home }), /verified/i);
  f.state.queue.read.url = url.replace('user@', 'other@'); await f.write('state.json', f.state);
  await assert.rejects(resolveArchiveSources('queue:read', { home: f.home }), /source/i);
  await assert.rejects(resolveArchiveSources('queue:__proto__', { home: f.home }));
});
test('one unverified or foreign source cannot silently turn into a partial source plan', async t => {
  const f = await fixture(t);
  f.state.queue.read.source_urls = [url, url.replace('user@', 'other@')];
  await f.write('state.json', f.state);
  await assert.rejects(resolveArchiveSources('queue:read', { home: f.home }), /account/i);
});

test('imported baseline IDs require manifest provenance even when message ID differs from thread ID', async t => {
  const f = await fixture(t);
  f.state.queue.read = { ...f.state.queue.read, origin: 'earlier-review', source_ids: [MID] }; await f.write('state.json', f.state);
  await mkdir(path.join(f.home, 'runs/baseline-20261112'));
  await f.write('runs/baseline-20261112/baseline.json', { entries: [{ key: 'read', source_ids: [MID] }], source_messages: [{ id: MID, url }] });
  assert.deepEqual((await resolveArchiveSources('queue:read', { home: f.home })).messages, [{ id: MID, threadId: THREAD }]);
  f.state.queue.read.source_ids.push(LATER); await f.write('state.json', f.state);
  await assert.rejects(resolveArchiveSources('queue:read', { home: f.home }), /audit/i);
});
