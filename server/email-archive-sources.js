// URLs in the review point to THREADS, not necessarily messages. Resolve only
// audit-proven message IDs. Never expand a thread or guess its ID is a message.
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import * as notion from './sources/notion.js';
const fail = message => Object.assign(new Error(message), { status: 409 });
const hex = value => typeof value === 'string' && /^[a-f0-9]{10,32}$/i.test(value);
const load = async file => JSON.parse(await readFile(file, 'utf8'));
function thread(url, account) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.hostname !== 'mail.google.com' || u.username || u.password || u.port) return null;
    const match = u.pathname.match(/^\/mail\/(?:u\/([^/]+)\/?)?$/);
    if (!match) return null;
    const selector = u.searchParams.get('authuser') || (match[1] && decodeURIComponent(match[1]));
    if (selector && !/^\d+$/.test(selector) && selector.toLowerCase() !== account.toLowerCase()) return null;
    return u.hash.match(/^#(?:all|inbox)\/([a-f0-9]{10,32})$/i)?.[1] || null;
  } catch { return null; }
}
export async function resolveArchiveSources(id, { home = '/root/.hermes/email-review', getTask = notion.getTask } = {}) {
  if (typeof id !== 'string' || id.length > 300 || /[\x00-\x1f]/.test(id) || !/^(task|queue):.+/.test(id)) throw fail('Invalid email item');
  const [state, config] = await Promise.all([load(path.join(home, 'state.json')), load(path.join(home, 'config.json'))]);
  const split = id.indexOf(':'); const kind = id.slice(0, split), key = id.slice(split + 1);
  const entries = kind === 'task' ? state.tasks : state.queue;
  if (!entries || !Object.hasOwn(entries, key)) throw fail('Email item no longer exists');
  const entry = entries[key];
  if (kind === 'queue' && !['read', 'waiting', 'optional'].includes(entry.bucket)) throw fail('Not a curated email item');
  if (typeof config.account !== 'string' || !config.account.includes('@')) throw fail('Email account is unavailable');
  let title = entry.title || 'Email item';
  let urls = [entry.url, ...(entry.source_urls || [])];
  if (kind === 'task') {
    const task = await getTask(entry.page_id);
    if (!task || task.archived) throw fail('Linked task is unavailable');
    title = task.name || title;
    urls = [task.link, ...String(task.notes || '').matchAll(/https:\/\/mail\.google\.com\/[^\s<>\])]+/g)].map(value => Array.isArray(value) ? value[0] : value).concat(urls);
  }
  const gmailUrls = urls.filter(value => { try { const u = new URL(value); return u.protocol === 'https:' && u.hostname === 'mail.google.com'; } catch { return false; } });
  if (gmailUrls.some(url => !thread(url, config.account))) throw fail('A linked Gmail source cannot be verified for this account. Use Complete without archiving.');
  const threads = new Set(gmailUrls.map(url => thread(url, config.account)));
  if (!threads.size) throw fail('No verified Gmail source. Use Complete without archiving.');
  const messages = new Map();
  // Imported findings explicitly preserve source message IDs and their audit manifest.
  if (kind === 'queue' && entry.origin === 'earlier-review' && Array.isArray(entry.source_ids)) {
    const baseline = await load(path.join(home, 'runs/baseline-20261112/baseline.json'));
    const audit = baseline.entries?.find(row => row.key === key);
    if (!audit || JSON.stringify(audit.source_ids) !== JSON.stringify(entry.source_ids)) throw fail('Imported source audit does not match; use Complete without archiving.');
    {
      const sourceMessages = baseline.source_messages || [];
      const list = Array.isArray(sourceMessages) ? sourceMessages : Object.values(sourceMessages);
      for (const mid of entry.source_ids) {
        const m = list.find(row => row.id === mid);
        if (!hex(mid) || !m || !threads.has(m.thread_id || thread(m.url, config.account))) throw fail('An imported source message could not be verified.');
        messages.set(mid, m.thread_id || thread(m.url, config.account));
      }
    }
  }
  for (const dir of await readdir(path.join(home, 'runs'), { withFileTypes: true })) {
    if (!dir.isDirectory() || !/^[a-f0-9]{16}$/.test(dir.name)) continue;
    let input, decisions;
    try { [input, decisions] = await Promise.all([load(path.join(home, 'runs', dir.name, 'input.json')), load(path.join(home, 'runs', dir.name, 'decisions.json'))]); } catch { continue; }
    const byId = new Map((input.messages || []).map(m => [m.id, m]));
    for (const d of decisions) {
      const matching = kind === 'task' ? d.bucket === 'action' && d.obligation_key === key : d.bucket === entry.bucket && (d.queue_key || `${d.id}:${d.bucket}`) === key;
      const m = byId.get(d.id);
      if (matching && m && hex(m.id) && state.processed?.[m.id] === dir.name && threads.has(m.thread_id) && thread(m.url, config.account) === m.thread_id) messages.set(m.id, m.thread_id);
    }
  }
  // Every displayed source thread needs exact provenance. Partial guesses are unsafe.
  if (!messages.size || [...threads].some(t => ![...messages.values()].includes(t))) throw fail('Exact source messages could not be verified. Use Complete without archiving.');
  return { itemId: id, title, account: config.account, messages: [...messages].map(([id, threadId]) => ({ id, threadId })) };
}
