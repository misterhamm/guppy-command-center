import { config as dotenv } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Load .env from the server directory regardless of the process cwd
dotenv({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '.env') });

import express from 'express';
import { TZ } from './tz.js';
import { buildEventMatcher } from './matcher.js';
import { buildTasks, buildProjects, buildCalendar } from './mockData.js';
import * as notion from './sources/notion.js';
import * as gcal from './sources/gcal.js';
import * as gmail from './sources/gmail.js';
import { readEmailReview } from './sources/email-review.js';
import { emailCompletionHandler } from './email-completion.js';
import { createEmailArchiveRouter } from './email-archive-router.js';
import { createChatRouter } from './chat-router.js';
import { createVoiceTestRouter } from './voice-test.js';
import { calendarWeekStart, trimCalendarCache } from './calendar-range.js';
import { createFileAuth } from './auth.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback'); // only the local Caddy proxy is trusted
app.get('/healthz', (_req, res) => res.json({ ok: true })); // loopback deploy probe, no integration details
app.use('/api', createFileAuth(undefined, { secure: process.env.CC_INSECURE_LOCAL !== 'true' }));
app.use('/api/guppy/voice-test', createVoiceTestRouter());
app.use('/api/guppy', createChatRouter());
app.use(express.json({ limit: '8mb' })); // logo uploads arrive as base64 data URLs

// Short TTL cache so the client's 2–5 min polling (and StrictMode double
// fetches) don't hammer Notion/Google. Writes invalidate the tasks cache.
const CACHE_MS = 45000;
const cache = new Map();
const inFlight = new Map();
const cacheRevision = new Map();
function invalidate(key) {
  cache.delete(key);
  cacheRevision.set(key, (cacheRevision.get(key) || 0) + 1);
  inFlight.delete(key);
}
async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  if (inFlight.has(key)) return inFlight.get(key);
  const revision = cacheRevision.get(key) || 0;
  const pending = Promise.resolve().then(fn).then(value => {
    if ((cacheRevision.get(key) || 0) === revision) {
      cache.set(key, { at: Date.now(), value });
      if (key.startsWith('calendar:')) trimCalendarCache(cache);
    }
    return value;
  }).finally(() => { if (inFlight.get(key) === pending) inFlight.delete(key); });
  inFlight.set(key, pending);
  return pending;
}

// In-memory state for the mock source. Real sources bypass this — Notion is the
// source of truth once wired.
let tasks = buildTasks();
let projects = buildProjects();
const OPTIONAL_TASK_FIELDS = [
  'area', 'energy', 'estimate', 'context',
  'scheduledStart', 'scheduledEnd', 'googleEventId', 'calendarMode',
  'opportunity', 'opportunityId', 'opportunityIds'
];
const optionalTaskFields = body => Object.fromEntries(OPTIONAL_TASK_FIELDS.filter(k => k in body).map(k => [k, body[k]]));

app.get('/api/health', (_req, res) => res.json({ ok: true, sources: { notion: notion.configured(), gcal: gcal.configured(), gmail: gmail.configured(), guppy: 'native-gateway' } }));

app.get('/api/tasks', async (_req, res) => {
  if (notion.configured()) {
    try { return res.json({ tasks: await cached('tasks', () => notion.getTasks()), source: 'notion' }); }
    catch (e) { console.error('[notion] getTasks failed:', e.message); return res.status(502).json({ error: String(e.message || e) }); }
  }
  res.json({ tasks, source: 'mock' });
});

app.post('/api/tasks', async (req, res) => {
  const b = req.body || {};
  if (!b.name || typeof b.name !== 'string') return res.status(400).json({ error: 'name required' });
  if (notion.configured()) {
    try { const task = await notion.createTask(b); invalidate('tasks'); return res.json({ task, source: 'notion' }); }
    catch (e) { console.error('[notion] createTask failed:', e.message); return res.status(502).json({ error: String(e.message || e) }); }
  }
  const task = {
    id: 'n' + Date.now(),
    name: b.name.trim(),
    client: b.personal ? '' : (b.client || ''),
    project: b.personal ? '' : (b.project || ''),
    dueISO: b.dueISO || '',
    priority: (b.priority || 'SOON').toUpperCase(),
    personal: !!b.personal,
    done: false,
    sort: 99,
    status: 'Not Started',
    notes: b.notes || '',
    ...optionalTaskFields(b)
  };
  tasks.push(task);
  res.json({ task, source: 'mock' });
});

app.patch('/api/tasks/:id', async (req, res) => {
  if (notion.configured()) {
    try { const task = await notion.updateTask(req.params.id, req.body || {}); invalidate('tasks'); return res.json({ task, source: 'notion' }); }
    catch (e) { console.error('[notion] updateTask failed:', e.message); return res.status(502).json({ error: String(e.message || e) }); }
  }
  const t = tasks.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'not found' });
  const allowed = ['name', 'client', 'project', 'dueISO', 'priority', 'personal', 'done', 'status', 'notes', ...OPTIONAL_TASK_FIELDS];
  for (const k of allowed) if (k in (req.body || {})) t[k] = req.body[k];
  if ('done' in (req.body || {}) && !('status' in (req.body || {}))) t.status = t.done ? 'Done' : (t.status === 'Done' ? 'Not Started' : t.status);
  if ('status' in (req.body || {})) t.done = t.status === 'Done';
  res.json({ task: t, source: 'mock' });
});

// The internal `logo` field carries an expiring signed URL — never send it to
// the browser; the logos route serves cached bytes instead.
const stripLogo = p => { const { logo, ...rest } = p; return rest; };

// Delete (archive) a task; restore backs the toast Undo.
const mockDeleted = new Map();
app.delete('/api/tasks/:id', async (req, res) => {
  if (notion.configured()) {
    try { await notion.setTaskArchived(req.params.id, true); invalidate('tasks'); return res.json({ ok: true, source: 'notion' }); }
    catch (e) { console.error('[notion] archive failed:', e.message); return res.status(502).json({ error: String(e.message || e) }); }
  }
  const i = tasks.findIndex(x => x.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'not found' });
  mockDeleted.set(req.params.id, tasks[i]);
  tasks.splice(i, 1);
  res.json({ ok: true, source: 'mock' });
});

app.post('/api/tasks/:id/restore', async (req, res) => {
  if (notion.configured()) {
    try { await notion.setTaskArchived(req.params.id, false); invalidate('tasks'); return res.json({ ok: true, source: 'notion' }); }
    catch (e) { console.error('[notion] restore failed:', e.message); return res.status(502).json({ error: String(e.message || e) }); }
  }
  const t = mockDeleted.get(req.params.id);
  if (!t) return res.status(404).json({ error: 'not found' });
  mockDeleted.delete(req.params.id);
  tasks.push(t);
  res.json({ ok: true, source: 'mock' });
});

app.get('/api/projects', async (_req, res) => {
  if (notion.configured()) {
    try { return res.json({ projects: (await cached('projects', () => notion.getProjects())).map(stripLogo), source: 'notion' }); }
    catch (e) { console.error('[notion] getProjects failed:', e.message); return res.status(502).json({ error: String(e.message || e) }); }
  }
  res.json({ projects, source: 'mock' });
});

app.patch('/api/projects/:id', async (req, res) => {
  const b = req.body || {};
  if (notion.configured()) {
    try { const project = await notion.updateProject(req.params.id, b); cache.delete('projects'); return res.json({ project: stripLogo(project), source: 'notion' }); }
    catch (e) { console.error('[notion] updateProject failed:', e.message); return res.status(502).json({ error: String(e.message || e) }); }
  }
  const p = projects.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: 'not found' });
  if (b.status) p.status = b.status;
  if ('statusText' in b) p.statusText = b.statusText;
  if ('concernsText' in b) p.concerns = String(b.concernsText || '').split(/\n+/).map(s => s.trim()).filter(Boolean).map(text => ({ text, tone: 'mute' }));
  res.json({ project: p, source: 'mock' });
});

// Client-name shorthands (e.g. BSG → Bridgespan Group), managed in Notion via
// the Companies "Aliases" property.
app.get('/api/aliases', async (_req, res) => {
  if (notion.configured()) {
    try { return res.json({ aliases: await cached('aliases', () => notion.getClientAliases()), source: 'notion' }); }
    catch (e) { console.error('[notion] getClientAliases failed:', e.message); return res.json({ aliases: {}, source: 'error' }); }
  }
  res.json({ aliases: {}, source: 'mock' });
});

app.get('/api/calendar', async (req, res) => {
  let weekStart;
  try {
    if (Object.keys(req.query).some(key => key !== 'weekStart')) throw new Error('Invalid calendar query');
    weekStart = calendarWeekStart(req.query.weekStart);
  } catch (error) { return res.status(400).json({ error: error.message }); }
  if (gcal.configured()) {
    try {
      let weeks = await cached('calendar:'+weekStart, () => gcal.getCalendar(weekStart));
      // Link events to clients/projects via names + Notion aliases
      if (notion.configured()) {
        try {
          const [projs, aliases] = await Promise.all([
            cached('projects', () => notion.getProjects()),
            cached('aliases', () => notion.getClientAliases())
          ]);
          const match = buildEventMatcher(projs, aliases);
          weeks = Object.fromEntries(Object.entries(weeks).map(([wk, days]) =>
            [wk, days.map(d => ({ ...d, events: d.events.map(match) }))]
          ));
        } catch (e) { console.error('[matcher] skipped:', e.message); }
      }
      return res.json({ weeks, source: 'gcal' });
    }
    catch (e) { console.error('[gcal] getCalendar failed:', e.message); return res.status(502).json({ error: String(e.message || e) }); }
  }
  res.json({ weeks: buildCalendar(weekStart), source: 'mock' });
});

// Curated scheduled-triage findings, not a new inbox scan.
app.get('/api/email-review', async (_req, res) => {
  try {
    if (!notion.configured()) return res.status(503).json({ error: 'Email review requires the live task source' });
    const currentTasks = await cached('tasks', () => notion.getTasks());
    return res.json(await readEmailReview(currentTasks));
  } catch (error) {
    console.error('[email-review] read failed:', error.message);
    return res.status(503).json({ error: 'Email review is unavailable. This is not an inbox all-clear.' });
  }
});

// A user click completes the existing obligation, never the underlying mailbox.
app.post('/api/email-review/complete', emailCompletionHandler({ available: notion.configured, invalidate: () => invalidate('tasks') }));

app.use('/api/email-review', createEmailArchiveRouter({ available: () => gmail.configured() && notion.configured(), invalidate: () => invalidate('tasks') }));

// Gmail inbox — read-only, personal OAuth token.
app.get('/api/gmail', async (_req, res) => {
  if (gmail.configured()) {
    try {
      const emails = await gmail.getInbox({ maxResults: 20 });
      return res.json({ emails, source: 'gmail' });
    } catch (e) {
      console.error('[gmail] getInbox failed:', e.message);
      return res.status(502).json({ error: String(e.message || e) });
    }
  }
  res.json({ emails: [], source: 'unconfigured' });
});

// ---- company logos ----
// Source of truth is Notion: logos live as page icons on the Companies
// database (set via the File Upload API). Notion serves file icons through
// expiring signed URLs, so the server keeps a local byte cache
// (server/uploads, gitignored) keyed by client + icon version and re-downloads
// when the icon changes. Without Notion configured, uploads just live in the
// local cache (mock mode).
import fs from 'node:fs';
import crypto from 'node:crypto';
const uploadsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'uploads');
const manifestPath = path.join(uploadsDir, 'manifest.json');
function readManifest() {
  try { return JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch (e) { return {}; }
}
function writeManifest(m) {
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify(m, null, 2));
}

const LOGO_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/svg+xml': 'svg', 'image/webp': 'webp', 'image/gif': 'gif' };
const extFor = ct => LOGO_TYPES[(ct || '').split(';')[0]] || 'png';
const slugFor = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'client';

function cacheLogo(clientName, version, buf, contentType) {
  fs.mkdirSync(uploadsDir, { recursive: true });
  const hash = crypto.createHash('md5').update(String(version)).digest('hex').slice(0, 8);
  const file = `${slugFor(clientName)}-${hash}.${extFor(contentType)}`;
  fs.writeFileSync(path.join(uploadsDir, file), buf);
  const manifest = readManifest();
  const prev = manifest[clientName];
  if (prev && prev.file !== file) { try { fs.unlinkSync(path.join(uploadsDir, prev.file)); } catch (e) { /* gone */ } }
  manifest[clientName] = { file, version: String(version) };
  writeManifest(manifest);
  return `/api/logos/file/${encodeURIComponent(file)}`;
}

// Resolve one remote logo into a locally cached URL (or pass externals through)
async function resolveLogo(manifest, key, icon) {
  if (icon.kind === 'external') return icon.url;
  const hit = manifest[key];
  if (hit && hit.version === String(icon.version) && fs.existsSync(path.join(uploadsDir, hit.file))) {
    return `/api/logos/file/${encodeURIComponent(hit.file)}`;
  }
  try {
    const dl = await fetch(icon.url);
    if (!dl.ok) { console.error('[logos] download HTTP', dl.status, 'for', key); return null; }
    const buf = Buffer.from(await dl.arrayBuffer());
    return cacheLogo(key, icon.version, buf, dl.headers.get('content-type'));
  } catch (e) {
    console.error('[logos] cache download failed for', key, e.message);
    return null;
  }
}

// Two layers: per-project logos (Work Projects "Project Logo" files property)
// win over client logos (Companies page icons, managed in Notion).
app.get('/api/logos', async (_req, res) => {
  const manifest = readManifest();
  const clients = {};
  const projectLogos = {};
  if (notion.configured()) {
    try {
      const icons = await cached('logos', () => notion.getCompanyLogos());
      for (const icon of icons) {
        const url = await resolveLogo(manifest, 'client:' + icon.client, icon);
        if (url) clients[icon.client] = url;
      }
      const projs = await cached('projects', () => notion.getProjects());
      for (const p of projs) {
        if (!p.logo) continue;
        const url = await resolveLogo(manifest, 'project:' + p.id, p.logo);
        if (url) projectLogos[p.id] = url;
      }
      return res.json({ logos: { clients, projects: projectLogos }, source: 'notion' });
    } catch (e) {
      console.error('[notion] logo fetch failed:', e.message);
      // fall through to whatever is cached locally
    }
  }
  for (const [key, entry] of Object.entries(manifest)) {
    if (!fs.existsSync(path.join(uploadsDir, entry.file))) continue;
    const url = `/api/logos/file/${encodeURIComponent(entry.file)}`;
    if (key.startsWith('project:')) projectLogos[key.slice(8)] = url;
    else if (key.startsWith('client:')) clients[key.slice(7)] = url;
  }
  res.json({ logos: { clients, projects: projectLogos }, source: 'cache' });
});

app.get('/api/logos/file/:name', (req, res) => {
  const name = path.basename(req.params.name); // no traversal
  const file = path.join(uploadsDir, name);
  if (!fs.existsSync(file)) return res.status(404).end();
  res.sendFile(file);
});

// Upload a per-project logo — stored in Notion on the project's "Project
// Logo" files property. Client logos are managed in Notion directly.
app.post('/api/logos', async (req, res) => {
  const { projectId, dataUrl } = req.body || {};
  if (!projectId || !dataUrl) return res.status(400).json({ error: 'projectId and dataUrl required' });
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match || !LOGO_TYPES[match[1]]) return res.status(400).json({ error: 'unsupported image type' });
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length > 4 * 1024 * 1024) return res.status(400).json({ error: 'image too large (4MB max)' });
  if (notion.configured()) {
    try {
      await notion.uploadProjectLogo(projectId, buf, match[1], `project-logo.${LOGO_TYPES[match[1]]}`);
      cache.delete('projects');
      cache.delete('logos');
    } catch (e) {
      console.error('[notion] uploadProjectLogo failed:', e.message);
      return res.status(502).json({ error: String(e.message || e) });
    }
  }
  // cache the bytes we already have so the UI updates instantly
  const url = cacheLogo('project:' + projectId, Date.now(), buf, match[1]);
  res.json({ projectId, url: `${url}?v=${Date.now()}` });
});

const port = process.env.PORT || 8787;
app.use((error, _req, res, _next) => {
  console.error('[api]', error.message);
  const status = error.status >= 400 && error.status < 500 ? error.status : 500;
  res.status(status).json({ error: status === 413 ? 'Request is too large' : status === 400 ? 'Invalid request' : 'Unable to complete request. Please try again.' });
});
app.listen(port, '127.0.0.1', () => console.log(`Command Center API listening on http://localhost:${port} (tz: ${TZ}, sources: notion=${notion.configured()}, gcal=${gcal.configured()}, guppy=native-gateway)`));
