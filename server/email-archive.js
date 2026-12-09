// Explicit user-triggered completion + exact-message archive with a durable
// write-ahead journal. Single service instance serializes writes; no scheduler edits.
import { readFile, readdir, mkdir, open, rename, stat } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { completeEmailItem } from './email-completion.js';
import { resolveArchiveSources } from './email-archive-sources.js';
import { createArchiveGmailClient } from './sources/gmail.js';
const fail = (status, message) => Object.assign(new Error(message), { status });
const validOperation = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const stamp = () => new Date().toISOString();
const safeCompletion = result => ({ ok: result.ok, id: result.id, kind: result.kind, ...(result.task ? { task: { id: result.task.id, name: result.task.name, status: result.task.status, done: result.task.done } } : {}) });
function publicAction(entry) {
  const archivedCount = entry.messages.filter(m => m.status === 'archived').length;
  const undoable = message => message.originalLabels.includes('INBOX') && (['archived', 'restoring', 'restore_failed'].includes(message.status) || (message.status === 'archive_failed' && message.attempted));
  const restoredCount = entry.messages.filter(m => m.status === 'restored').length;
  const failedCount = entry.messages.filter(m => m.error).length;
  return { operationId: entry.operationId, itemId: entry.itemId, title: entry.title, createdAt: entry.createdAt, updatedAt: entry.updatedAt,
    status: entry.status, completed: !!entry.completion?.ok, archivedCount, restoredCount,
    needsAttention: !entry.completion?.ok || failedCount > 0 || ['prepared', 'archiving', 'partial', 'archive_failed', 'undo_partial'].includes(entry.status) || (!!entry.undoRequested && entry.status !== 'undone'),
    skippedCount: entry.messages.filter(m => m.status === 'skipped').length, failedCount,
    canUndo: entry.messages.some(undoable), canRetry: !entry.undoRequested && (!entry.completion?.ok || failedCount > 0 || ['prepared', 'archiving'].includes(entry.status)), error: entry.error || '' };
}
export function createEmailArchiveService({
  directory = '/var/lib/guppy-command-center/email-actions', gmail = createArchiveGmailClient(),
  resolve = resolveArchiveSources, complete = completeEmailItem
} = {}) {
  let chain = Promise.resolve();
  const serial = fn => { const next = chain.then(fn, fn); chain = next.catch(() => {}); return next; };
  const file = id => { if (!validOperation(id)) throw fail(400, 'Invalid archive operation'); return path.join(directory, id + '.json'); };
  async function load(id) { try { return JSON.parse(await readFile(file(id), 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } }
  async function save(entry) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    entry.updatedAt = stamp();
    const target = file(entry.operationId), temporary = target + '.' + randomUUID() + '.tmp';
    const handle = await open(temporary, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(entry)); await handle.sync(); } finally { await handle.close(); }
    await rename(temporary, target);
    const parent = await open(directory, 'r'); try { await parent.sync(); } finally { await parent.close(); }
  }
  async function profile(account) {
    const actual = await gmail.profile();
    if (String(actual.emailAddress).toLowerCase() !== account.toLowerCase()) throw fail(409, 'Wrong Gmail account; no archive or restore was attempted');
  }
  async function message(source) {
    const current = await gmail.message(source.id);
    if (current.labelIds === undefined) current.labelIds = []; // Gmail omits empty repeated fields
    if (current.id !== source.id || current.threadId !== source.threadId || !Array.isArray(current.labelIds)) throw fail(409, 'Gmail source identity could not be verified');
    return current;
  }
  async function run(entry) {
    if (entry.undoRequested) throw fail(409, 'This archive was undone; it will not be re-archived');
    await profile(entry.account);
    if (!entry.completion?.ok) {
      try {
        const completed = await complete(entry.itemId);
        if (!completed.ok || completed.id !== entry.itemId) throw new Error('Completion was not verified');
        entry.completion = safeCompletion(completed); entry.status = 'archiving'; entry.error = ''; await save(entry);
      } catch (error) {
        entry.status = 'completion_failed'; entry.error = 'Completion was not confirmed. No email was archived.'; await save(entry); throw error;
      }
    }
    for (const source of entry.messages) {
      if (['archived', 'skipped', 'restored'].includes(source.status)) continue;
      try {
        const before = await message(source);
        if (before.labelIds.some(label => ['TRASH', 'SPAM'].includes(label))) throw new Error('Source is in Trash or Spam; left unchanged');
        if (!before.labelIds.includes('INBOX')) {
          source.status = source.attempted ? 'archived' : 'skipped'; source.error = ''; await save(entry); continue;
        }
        // The durable intent precedes every possible Gmail effect, including retries.
        source.status = 'archiving'; source.attempted = true; source.error = ''; await save(entry);
        let mutationError;
        try { await gmail.archive(source.id); } catch (error) { mutationError = error; }
        const after = await message(source); // independent exact-message read-back
        if (after.labelIds.includes('INBOX')) throw mutationError || new Error('Could not verify removal from Inbox');
        source.status = 'archived'; source.error = ''; await save(entry);
      } catch (error) {
        source.status = 'archive_failed'; source.error = String(error.message).slice(0, 300); await save(entry);
      }
    }
    const failed = entry.messages.some(m => m.error);
    entry.status = failed ? (entry.messages.some(m => m.status === 'archived') ? 'partial' : 'archive_failed') : 'archived';
    entry.error = failed ? 'Completed, but some email archives could not be confirmed. Retry archive or check Gmail.' : '';
    await save(entry);
    return { ...entry.completion, archiveAction: publicAction(entry) };
  }
  return {
    list: async () => {
      let names; try { names = await readdir(directory); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
      const candidates = await Promise.all(names.filter(name => /^[a-f0-9]{64}\.json$/.test(name)).map(async name => ({ name, modified: (await stat(path.join(directory, name))).mtimeMs })));
      const entries = await Promise.all(candidates.sort((a, b) => b.modified - a.modified).map(row => load(row.name.slice(0, -5))));
      // Successful receipts are bounded; unresolved recovery must never age out.
      return entries.filter(Boolean).map(publicAction).filter((action, index) => index < 10 || action.needsAttention);
    },
    archive: id => serial(async () => {
      const plan = await resolve(id); // read-only provenance preflight, never a thread expansion
      if (!plan.messages?.length || plan.messages.length > 50) throw fail(409, 'Exact source messages are unavailable or exceed the safe limit');
      const operationId = createHash('sha256').update(JSON.stringify([plan.account, id, plan.messages.map(m => m.id).sort()])).digest('hex');
      let entry = await load(operationId);
      if (entry && entry.status === 'archived') return { ...entry.completion, archiveAction: publicAction(entry) };
      if (!entry) {
        await profile(plan.account);
        const messages = [];
        for (const source of plan.messages) {
          const original = await message(source);
          if (original.labelIds.some(label => ['TRASH', 'SPAM'].includes(label))) throw fail(409, 'A source email is in Trash or Spam; no completion or archive was attempted');
          messages.push({ ...source, originalLabels: original.labelIds, status: original.labelIds.includes('INBOX') ? 'prepared' : 'skipped', attempted: false, error: '' });
        }
        entry = { operationId, itemId: id, title: plan.title, account: plan.account, createdAt: stamp(), status: 'prepared', messages, completion: null, undoRequested: false, error: '' };
        await save(entry);
      }
      return run(entry);
    }),
    retry: operationId => serial(async () => { const entry = await load(operationId); if (!entry) throw fail(404, 'Archive operation not found'); return run(entry); }),
    undo: operationId => serial(async () => {
      const entry = await load(operationId); if (!entry) throw fail(404, 'Archive operation not found');
      await profile(entry.account);
      entry.undoRequested = true; await save(entry);
      for (const source of entry.messages) {
        if (!source.originalLabels.includes('INBOX') || !(['archived', 'restoring', 'restore_failed'].includes(source.status) || (source.status === 'archive_failed' && source.attempted))) continue;
        try {
          const current = await message(source);
          if (current.labelIds.some(label => ['TRASH', 'SPAM'].includes(label))) throw new Error('Source moved to Trash or Spam; left unchanged');
          source.status = 'restoring'; source.error = ''; await save(entry);
          if (!current.labelIds.includes('INBOX')) await gmail.restore(source.id);
          const verified = await message(source);
          if (!verified.labelIds.includes('INBOX')) throw new Error('Could not verify Inbox restoration');
          source.status = 'restored'; source.error = ''; await save(entry);
        } catch (error) { source.status = 'restore_failed'; source.error = String(error.message).slice(0, 300); await save(entry); }
      }
      entry.status = entry.messages.some(m => ['archived', 'restoring', 'restore_failed'].includes(m.status) || (m.status === 'archive_failed' && m.attempted)) ? 'undo_partial' : 'undone';
      entry.error = entry.status === 'undo_partial' ? 'Some Inbox restorations could not be confirmed. Retry Undo archive; completion remains unchanged.' : '';
      await save(entry);
      return { archiveAction: publicAction(entry) }; // never reopen the task/queue
    })
  };
}
