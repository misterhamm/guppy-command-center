// Explicit user check-off only. Gmail is never read/modified here. Queue writes
// go through the existing helper so its flock and atomic save remain authoritative.
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import * as notion from './sources/notion.js';

const exec = promisify(execFile);
const STATE_FILE = '/root/.hermes/email-review/state.json';
const HELPER = '/root/.hermes/email-review/pilot.py';
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const fail = (status, message) => Object.assign(new Error(message), { status });
const terminal = task => !!task?.done || ['done', 'cancelled', 'canceled', 'complete', 'completed'].includes(String(task?.status || '').trim().toLowerCase());
async function loadState(file) {
  const state = JSON.parse(await readFile(file, 'utf8'));
  if (!object(state.tasks) || !object(state.queue)) throw fail(503, 'Email review is unavailable');
  return state;
}
async function runLockedClose(key, stateFile) {
  await exec('/usr/bin/python3', [HELPER, 'close', '--key', key], {
    env: { ...process.env, EMAIL_REVIEW_HOME: path.dirname(stateFile) },
    timeout: 8000, maxBuffer: 16384, killSignal: 'SIGTERM'
  });
}
export function emailCompletionHandler({ complete = completeEmailItem, available = () => true, invalidate = () => {} } = {}) {
  return async (req, res) => {
    if (!available()) return res.status(503).json({ error: 'Email check-off is unavailable' });
    if (!req.body || Object.keys(req.body).some(key => key !== 'id')) return res.status(400).json({ error: 'Only an email item ID is accepted' });
    try {
      const result = await complete(req.body.id);
      invalidate();
      return res.json(result);
    } catch (error) {
      invalidate(); // a write may have succeeded before verification failed
      console.error('[email-review] completion failed:', error.message);
      return res.status(error.status || 503).json({ error: error.status ? error.message : 'Could not confirm check-off. Refresh before retrying; the item has not been hidden.' });
    }
  };
}

export async function completeEmailItem(id, {
  stateFile = STATE_FILE, getTask = notion.getTask, updateTask = notion.updateTask,
  runClose = runLockedClose
} = {}) {
  if (typeof id !== 'string' || id.length > 300 || /[\x00-\x1f]/.test(id) || !/^(task|queue):.+/.test(id)) throw fail(400, 'Invalid email item');
  const state = await loadState(stateFile);
  const type = id.slice(0, id.indexOf(':'));
  const key = id.slice(id.indexOf(':') + 1);
  const entries = type === 'task' ? state.tasks : state.queue;
  if (!Object.hasOwn(entries, key) || !object(entries[key])) throw fail(404, 'Email item no longer exists');
  const entry = entries[key];
  if (type === 'queue') {
    if (!['read', 'waiting', 'optional'].includes(entry.bucket)) throw fail(404, 'Email item is not in the curated list');
    if (!entry.closed) {
      await runClose(key, stateFile);
      const verified = await loadState(stateFile);
      if (verified.queue[key]?.closed !== true) throw fail(502, 'Could not verify email check-off. Please refresh before retrying.');
    }
    return { ok: true, id, kind: 'queue' };
  }
  if (typeof entry.page_id !== 'string' || !entry.page_id) throw fail(404, 'Linked task is unavailable');
  const task = await getTask(entry.page_id);
  if (!task || task.id !== entry.page_id || task.archived) throw fail(404, 'Linked task is no longer available');
  if (terminal(task)) return { ok: true, id, kind: 'task', task };
  await updateTask(entry.page_id, { done: true, status: 'Done' });
  const verified = await getTask(entry.page_id);
  if (!verified || verified.id !== entry.page_id || verified.status !== 'Done') throw fail(502, 'Could not verify task completion. Please refresh before retrying.');
  return { ok: true, id, kind: 'task', task: verified };
}
