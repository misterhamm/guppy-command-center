import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { buildEmailReview, readEmailReview } from './sources/email-review.js';

const gmail = 'https://mail.google.com/mail/u/example@gmail.com/#all/abc123';
const state = () => ({ watermark: '2026-12-08T13:00:00Z', pending_run: null,
  report_context: { start: '2026-12-07T13:00:00Z', end: '2026-12-08T13:00:00Z' },
  tasks: { obligation: { page_id: 't1', title: 'Old title', status: 'Not Started' } },
  queue: {
    reading: { bucket: 'read', title: 'Read this', reason: 'Results ready', url: gmail, source_urls: [gmail, gmail + '2', 'https://evil.test/'], updated_at: '2026-12-08T12:00:00Z' },
    closed: { bucket: 'read', title: 'Closed', url: gmail, closed: true },
    noise: { bucket: 'hold', title: 'Retained marketing', url: gmail },
    optional: { bucket: 'optional', title: 'Optional event', url: gmail },
    waiting: { bucket: 'waiting', title: 'Waiting on refund', url: gmail }
  }, processed: { secret: 'not for the browser' } });
const tasks = () => [{ id: 't1', name: 'Current title', status: 'In Progress', dueISO: '2026-12-09', link: gmail, notes: '[email-review:obligation]\nSource: Original email\nPlease review the notice' }];

test('uses curated buckets, live task details, deduplicated Gmail links and scan metadata', () => {
  const result = buildEmailReview(state(), tasks());
  assert.equal(result.source, 'email-review');
  assert.equal(result.reviewedAt, '2026-12-08T13:00:00Z');
  assert.equal(result.scanStart, '2026-12-07T13:00:00Z');
  assert.equal(result.items.length, 4);
  const action = result.items.find(i => i.bucket === 'action');
  assert.equal(action.title, 'Current title');
  assert.equal(action.task.status, 'In Progress');
  assert.equal(action.reason, 'Please review the notice');
  assert.equal(action.dueISO, '2026-12-09');
  assert.equal(action.sources[0].url, gmail);
  assert.equal(result.items.find(i => i.bucket === 'read').sources.length, 2);
  assert.equal(JSON.stringify(result).includes('not for the browser'), false);
  assert.equal(JSON.stringify(result).includes('Retained marketing'), false);
});
for (const status of ['Done', 'Cancelled', 'Canceled', 'Completed', 'Complete']) {
  test(`live ${status} suppresses a stale open triage action`, () => {
    assert.equal(buildEmailReview(state(), [{ ...tasks()[0], status }]).items.some(i => i.bucket === 'action'), false);
  });
}
test('missing/archived tasks cannot be resurrected from stale triage state', () => {
  assert.equal(buildEmailReview(state(), []).items.some(i => i.bucket === 'action'), false);
  assert.equal(buildEmailReview(state(), [{ ...tasks()[0], archived: true }]).items.some(i => i.bucket === 'action'), false);
});
test('duplicate tracked keys for one task do not duplicate obligations', () => {
  const s = state(); s.tasks.alias = s.tasks.obligation;
  assert.equal(buildEmailReview(s, tasks()).items.filter(i => i.bucket === 'action').length, 1);
});
test('invalid source links are not sent as clickable Gmail links', () => {
  const s = state(); s.queue = { bad: { bucket: 'read', title: '', url: 'javascript:alert(1)', source_urls: ['https://mail.google.com.evil.test/#all/x', 'http://mail.google.com/#all/x', 'https://evil@mail.google.com/#all/x'] } };
  const result = buildEmailReview(s, []);
  assert.equal(result.items[0].title, 'No subject');
  assert.deepEqual(result.items[0].sources, []);
});
test('missing/malformed review data is unavailable, not an empty successful review', async () => {
  await assert.rejects(readEmailReview([], { stateFile: '/nonexistent/email-review-state.json' }));
  for (const invalid of [{}, { tasks: {}, queue: [] }, { tasks: {}, queue: {} }]) assert.throws(() => buildEmailReview(invalid, []));
});
test('manually tracked tasks without an actual email source stay in To-do only', () => {
  const t = { ...tasks()[0], link: '', notes: '' };
  assert.equal(buildEmailReview(state(), [t]).items.some(i => i.bucket === 'action'), false);
});
test('reads sender provenance from scheduled-run metadata without exposing email bodies', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'cc-email-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const run = '0123456789abcdef';
  const runDir = path.join(root, 'runs', run);
  await mkdir(runDir, { recursive: true });
  const s = state(); s.processed = { abc123: run };
  const stateFile = path.join(root, 'state.json');
  await writeFile(stateFile, JSON.stringify(s));
  await writeFile(path.join(runDir, 'input.json'), JSON.stringify({ messages: [{ url: gmail, sender: 'Known Sender', body: 'Private full email body', token: 'do-not-expose' }] }));
  const result = await readEmailReview(tasks(), { stateFile });
  assert.equal(result.items.find(i => i.bucket === 'action').sender, 'Known Sender');
  assert.equal(JSON.stringify(result).includes('Private full email body'), false);
  assert.equal(JSON.stringify(result).includes('do-not-expose'), false);
  assert.deepEqual(JSON.parse(await readFile(stateFile, 'utf8')), s);
  await writeFile(stateFile, '{broken');
  await assert.rejects(readEmailReview(tasks(), { stateFile }));
});
test('missing old run provenance does not turn into a mailbox scan or hide a finding', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'cc-email-missing-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const s = state(); s.processed = { abc123: '0123456789abcdef' };
  const stateFile = path.join(root, 'state.json');
  await writeFile(stateFile, JSON.stringify(s));
  assert.equal((await readEmailReview(tasks(), { stateFile })).items.length, 4);
});
test('pending triage is explicit and preserves last completed scan', () => {
  const s = state(); s.pending_run = 'in-progress';
  assert.equal(buildEmailReview(s, tasks()).pending, true);
});
