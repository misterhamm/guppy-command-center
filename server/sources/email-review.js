// Read-only projection of the scheduled email review. Never scans or mutates Gmail,
// runs the helper, or writes its state. Notion remains the task-status authority.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const STATE_FILE = '/root/.hermes/email-review/state.json';
const closed = value => ['done', 'cancelled', 'canceled', 'complete', 'completed'].includes(String(value || '').trim().toLowerCase());
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' ? value : '';
const timestamp = value => text(value) && Number.isFinite(Date.parse(value)) ? value : null;

function sources(values) {
  return [...new Set(values.filter(value => {
    try {
      const u = new URL(value);
      return u.protocol === 'https:' && u.hostname === 'mail.google.com' && !u.username && !u.password && !u.port && u.pathname.startsWith('/mail/');
    } catch { return false; }
  }))].map((url, index) => ({ url, label: index ? `Related email ${index + 1}` : 'Open in Gmail' }));
}
function noteLinks(notes) { return text(notes).match(/https:\/\/mail\.google\.com\/[^\s<>\])]+/g) || []; }

export function buildEmailReview(state, tasks) {
  if (!record(state) || !record(state.tasks) || !record(state.queue) || !timestamp(state.watermark) || !Array.isArray(tasks)) {
    throw new Error('Email review data is unavailable or invalid');
  }
  const current = new Map(tasks.map(task => [task.id.replaceAll('-', ''), task]));
  const items = [];
  const taskIds = new Set();
  for (const [key, tracked] of Object.entries(state.tasks)) {
    if (!record(tracked) || !tracked.page_id) continue;
    const task = current.get(tracked.page_id.replaceAll('-', ''));
    // Missing tasks can have been archived or removed. Never reopen a stale snapshot.
    if (!task || task.done || task.archived || closed(task.status) || taskIds.has(task.id)) continue;
    taskIds.add(task.id);
    const links = sources([task.link, tracked.source_url, tracked.url, ...(Array.isArray(tracked.source_urls) ? tracked.source_urls : []), ...noteLinks(task.notes)]);
    if (!links.length) continue; // Tracked user obligations need not originate in email.
    const reason = text(task.notes).replace(/\[email-review:[^\]]+\]/g, '').replace(/^Source:.*$/gm, '').trim();
    items.push({ id: `task:${key}`, bucket: 'action', title: text(task.name) || text(tracked.title) || 'Email follow-up',
      reason: reason || 'An email obligation already captured in To-do.', sender: '', updatedAt: null,
      dueISO: text(task.dueISO), sources: links,
      task: { id: task.id, title: task.name, status: task.status, url: text(tracked.url) } });
  }
  for (const [key, queue] of Object.entries(state.queue)) {
    if (!record(queue) || queue.closed || !['read', 'waiting', 'optional'].includes(queue.bucket)) continue;
    items.push({ id: `queue:${key}`, bucket: queue.bucket, title: text(queue.title).trim() || 'No subject',
      reason: text(queue.reason), sender: text(queue.sender), updatedAt: timestamp(queue.updated_at), dueISO: '',
      sources: sources([queue.url, ...(Array.isArray(queue.source_urls) ? queue.source_urls : [])]), task: null });
  }
  return { source: 'email-review', reviewedAt: state.watermark, scanStart: timestamp(state.report_context?.start),
    scanEnd: timestamp(state.report_context?.end), pending: !!state.pending_run, items };
}

// Completed run inputs already hold sender metadata; read only the runs backing
// displayed sources. Cache allowlisted metadata, never email bodies. Missing old
// provenance is non-fatal and does not cause another Gmail scan.
const runMetadata = new Map();
async function metadataForRun(runDir, runId) {
  if (!/^[a-f0-9]{16}$/.test(runId)) return new Map();
  const key = path.join(runDir, runId, 'input.json');
  if (runMetadata.has(key)) return runMetadata.get(key);
  try {
    const input = JSON.parse(await readFile(key, 'utf8'));
    const metadata = new Map((input.messages || []).flatMap(message =>
      sources([message.url]).map(source => [source.url, { sender: text(message.sender) }])));
    if (runMetadata.size >= 64) runMetadata.delete(runMetadata.keys().next().value);
    runMetadata.set(key, metadata);
    return metadata;
  } catch { return new Map(); }
}
export async function readEmailReview(tasks, { stateFile = STATE_FILE } = {}) {
  const state = JSON.parse(await readFile(stateFile, 'utf8'));
  const review = buildEmailReview(state, tasks);
  const runDir = path.join(path.dirname(stateFile), 'runs');
  const sourceRuns = new Map();
  for (const item of review.items) for (const source of item.sources) {
    const id = source.url.match(/#(?:all|inbox)\/([a-f0-9]+)$/i)?.[1];
    const run = id && state.processed?.[id];
    if (typeof run === 'string') sourceRuns.set(source.url, run);
  }
  const metadata = new Map(await Promise.all([...new Set(sourceRuns.values())].map(async run => [run, await metadataForRun(runDir, run)])));
  for (const item of review.items) {
    const senders = item.sources.map(source => metadata.get(sourceRuns.get(source.url))?.get(source.url)?.sender).filter(Boolean);
    if (senders.length) item.sender = [...new Set(senders)].join('; ');
  }
  return review;
}

