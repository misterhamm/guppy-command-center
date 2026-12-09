import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, utimes } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createEmailArchiveService } from './email-archive.js';
import { createArchiveGmailClient } from './sources/gmail.js';
const A = '1111111111111111', B = '2222222222222222', LATER = '3333333333333333', THREAD = 'aaaaaaaaaaaaaaaa';
async function fixture(t, { failArchive = false, wrongAccount = false, alreadyArchived = false } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'cc-archive-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const labels = new Map([[A, alreadyArchived ? ['UNREAD', 'STARRED'] : ['INBOX', 'UNREAD', 'STARRED']], [B, ['INBOX', 'CATEGORY_UPDATES']], [LATER, ['INBOX', 'UNREAD']]]);
  const calls = []; let completingFails = false, failing = failArchive;
  const gmail = {
    profile: async () => ({ emailAddress: wrongAccount ? 'other@example.com' : 'user@example.com' }),
    message: async id => ({ id, threadId: THREAD, labelIds: [...labels.get(id)] }),
    archive: async id => { calls.push(['archive', id]); if (id === B && failing) throw new Error('Gmail offline'); labels.set(id, labels.get(id).filter(label => label !== 'INBOX')); },
    restore: async id => { calls.push(['restore', id]); labels.set(id, [...new Set([...labels.get(id), 'INBOX'])]); }
  };
  const options = { directory: dir, gmail,
    resolve: async id => ({ itemId: id, title: 'Reviewed notice', account: 'user@example.com', messages: [{ id: A, threadId: THREAD }, { id: B, threadId: THREAD }] }),
    complete: async id => { calls.push(['complete', id]); if (completingFails) throw new Error('Notion offline'); return { ok: true, id, kind: 'task', task: { id: 'task-id', name: 'Task', status: 'Done', done: true } }; }
  };
  return { service: createEmailArchiveService(options), options, labels, calls, allowArchive: () => { failing = false; }, failCompletion: () => { completingFails = true; } };
}
test('completes first, archives only audited messages, preserves unread/labels, and supports persistent undo', async t => {
  const f = await fixture(t);
  const r = await f.service.archive('task:known');
  assert.equal(r.archiveAction.status, 'archived');
  assert.deepEqual(f.calls, [['complete', 'task:known'], ['archive', A], ['archive', B]]);
  assert.deepEqual(f.labels.get(A), ['UNREAD', 'STARRED']);
  assert.deepEqual(f.labels.get(LATER), ['INBOX', 'UNREAD']);
  const restarted = createEmailArchiveService(f.options);
  assert.equal((await restarted.list())[0].canUndo, true);
  f.labels.get(A).push('NEW_USER_LABEL');
  const undone = await restarted.undo(r.archiveAction.operationId);
  assert.equal(undone.archiveAction.status, 'undone');
  assert.deepEqual(new Set(f.labels.get(A)), new Set(['INBOX', 'UNREAD', 'STARRED', 'NEW_USER_LABEL']));
  assert.equal(f.calls.filter(([action]) => action === 'complete').length, 1);
  await restarted.undo(r.archiveAction.operationId);
  assert.equal(f.calls.filter(([action]) => action === 'restore').length, 2);
});
test('partial archiving is explicit, retry does not repeat completion or archive verified messages', async t => {
  const f = await fixture(t, { failArchive: true });
  const first = await f.service.archive('task:known');
  assert.equal(first.ok, true); assert.equal(first.archiveAction.status, 'partial');
  assert.equal(first.archiveAction.canUndo, true); assert.equal(first.archiveAction.canRetry, true);
  f.allowArchive();
  const retry = await createEmailArchiveService(f.options).retry(first.archiveAction.operationId);
  assert.equal(retry.archiveAction.status, 'archived');
  assert.equal(f.calls.filter(([action]) => action === 'complete').length, 1);
  assert.equal(f.calls.filter(([action, id]) => action === 'archive' && id === A).length, 1);
});
test('duplicate concurrent requests are idempotent and undone operations cannot be retried into re-archiving', async t => {
  const f = await fixture(t);
  const [a, b] = await Promise.all([f.service.archive('task:known'), f.service.archive('task:known')]);
  assert.equal(a.archiveAction.operationId, b.archiveAction.operationId);
  assert.equal(f.calls.filter(([action]) => action === 'archive').length, 2);
  await f.service.undo(a.archiveAction.operationId);
  await assert.rejects(f.service.retry(a.archiveAction.operationId), /undone/i);
});
test('already archived sources are not restored by undo', async t => {
  const f = await fixture(t, { alreadyArchived: true });
  const r = await f.service.archive('task:known');
  await f.service.undo(r.archiveAction.operationId);
  assert.equal(f.labels.get(A).includes('INBOX'), false);
  assert.deepEqual(f.calls.filter(([action]) => action === 'restore'), [['restore', B]]);
});
test('wrong account or failed completion cannot mutate Gmail', async t => {
  const wrong = await fixture(t, { wrongAccount: true });
  await assert.rejects(wrong.service.archive('task:known'), /account/i);
  assert.deepEqual(wrong.calls, []);
  const f = await fixture(t); f.failCompletion();
  await assert.rejects(f.service.archive('task:known'), /Notion offline/);
  assert.equal(f.calls.some(([action]) => action === 'archive'), false);
});
test('Undo reconciles an attempted Gmail effect whose original read-back failed', async t => {
  const f = await fixture(t);
  const original = f.options.gmail.message;
  let cannotRead = true;
  f.options.gmail.message = async id => {
    if (id === B && cannotRead && f.calls.some(([action, mid]) => action === 'archive' && mid === B)) throw new Error('Read-back unavailable');
    return original(id);
  };
  const result = await f.service.archive('task:known');
  assert.equal(result.archiveAction.status, 'partial');
  assert.equal(f.labels.get(B).includes('INBOX'), false); // effect occurred but was unconfirmed
  cannotRead = false;
  const undo = await f.service.undo(result.archiveAction.operationId);
  assert.equal(undo.archiveAction.status, 'undone');
  assert.equal(f.labels.get(B).includes('INBOX'), true);
});

test('Gmail may omit labelIds after archiving the last label', async t => {
  const f = await fixture(t); f.labels.set(A, ['INBOX']);
  const original = f.options.gmail.message;
  f.options.gmail.message = async id => { const row = await original(id); if (!row.labelIds.length) delete row.labelIds; return row; };
  const result = await f.service.archive('task:known');
  assert.equal(result.archiveAction.status, 'archived');
  await f.service.undo(result.archiveAction.operationId);
  assert.deepEqual(f.labels.get(A), ['INBOX']);
});
test('restart recovers a journaled but unconfirmed Gmail effect without re-archiving', async t => {
  const f = await fixture(t);
  const result = await f.service.archive('task:known');
  const file = path.join(f.options.directory, result.archiveAction.operationId + '.json');
  const journal = JSON.parse(await readFile(file, 'utf8'));
  journal.status = 'archiving'; journal.messages[0].status = 'archiving';
  await writeFile(file, JSON.stringify(journal));
  const restarted = createEmailArchiveService(f.options);
  assert.equal((await restarted.list())[0].canRetry, true);
  const retried = await restarted.retry(result.archiveAction.operationId);
  assert.equal(retried.archiveAction.status, 'archived');
  assert.equal(f.calls.filter(([action, id]) => action === 'archive' && id === A).length, 1);
  journal.undoRequested = true; journal.messages[0].status = 'restoring'; journal.status = 'undo_partial';
  await writeFile(file, JSON.stringify(journal));
  assert.equal((await restarted.list())[0].canUndo, true);
  assert.equal((await restarted.undo(result.archiveAction.operationId)).archiveAction.status, 'undone');
});

test('only INBOX is changed by the real Gmail HTTP adapter; arbitrary IDs cannot reach it', async () => {
  const calls = [];
  const client = createArchiveGmailClient({ token: async () => 'test-only-token', request: async (url, opts) => { calls.push([url, opts]); return { ok: true, json: async () => ({}) }; } });
  await client.archive(A); await client.restore(A);
  assert.deepEqual(JSON.parse(calls[0][1].body), { removeLabelIds: ['INBOX'], addLabelIds: [] });
  assert.deepEqual(JSON.parse(calls[1][1].body), { addLabelIds: ['INBOX'], removeLabelIds: [] });
  assert.ok(calls.every(([url]) => url.includes('/messages/') && !url.includes('/threads/')));
  assert.throws(() => client.archive('../threads/all'));
});

test('unresolved archive recovery is retained beyond the ten most recent successes', async t => {
 const f=await fixture(t);
 for(let i=0;i<12;i++){
  const operationId=i.toString(16).padStart(64,'0'),target=path.join(f.options.directory,operationId+'.json');
  const entry={operationId,itemId:'queue:'+i,title:'History fixture '+i,completion:{ok:true},status:i===0?'partial':'archived',messages:[{status:i===0?'archive_failed':'archived',originalLabels:['INBOX'],attempted:true,error:i===0?'Unconfirmed source':''}]};
  await writeFile(target,JSON.stringify(entry));await utimes(target,new Date(100000+i*1000),new Date(100000+i*1000));
 }
 const actions=await f.service.list();assert.equal(actions.length,11);assert.equal(actions.at(-1).itemId,'queue:0');assert.equal(actions.at(-1).needsAttention,true);assert.deepEqual(f.calls,[]);
});
