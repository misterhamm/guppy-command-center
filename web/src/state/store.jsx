import React, { createContext, useContext, useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { api } from '../api/client.js';
import { useGuppyChat } from './guppy.js';
import { useCalendarNavigation } from './calendar-navigation.js';
import { visibleEmails, isClosedTask } from '../lib/email.js';
import { THEMES } from '../lib/themes.js';
import { localTodayISO, nowMinutes, addDays, nextMonday, fmtShort, dueMeta, endOfWeekISO } from '../lib/dates.js';
import { reconcileRadarOrder, clientsMap, parseQuickAdd, URGENT_PRIORITIES, LIFE_AREAS, ENERGY_LEVELS, ESTIMATES, CONTEXTS, normalizeLifeArea } from '../lib/logic.js';

const StoreCtx = createContext(null);
export const useStore = () => useContext(StoreCtx);

const POLL_MS = 3 * 60 * 1000;
// Temporary personal-mode switch. Project UI/data stays in the codebase, but is
// hidden and not fetched while client/project work is not relevant.
const PROJECTS_ENABLED = false;

function initialTheme() {
  let theme = null;
  try { theme = localStorage.getItem('cc-theme'); } catch (e) { /* private mode */ }
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return theme;
}

function applyThemeDom(theme) {
  document.documentElement.dataset.theme = theme;
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', theme === 'dark' ? '#12100C' : '#F7F5F1');
}

const EMPTY_QA = { category: PROJECTS_ENABLED ? 'Work' : 'Personal', name: '', client: '', project: '', area: 'Other', dueISO: '', priority: 'Soon', notes: '', noteOpen: false, error: false };

// Text size: uniform zoom keeps the design's proportions while scaling type.
// Defaults to 110% (per Chris — progressive lenses).
const TEXT_SCALES = [1, 1.1, 1.2];
function initialTextScale() {
  try {
    const v = parseFloat(localStorage.getItem('cc-text-scale'));
    if (TEXT_SCALES.includes(v)) return v;
  } catch (e) { /* private mode */ }
  return 1.1;
}

export function StoreProvider({ children }) {
  const [ready, setReady] = useState(false);
  const [theme, setThemeState] = useState(initialTheme);
  const [view, setView] = useState(() => { try { const saved=JSON.parse(localStorage.getItem('cc-mobile-view')); return window.matchMedia('(max-width: 820px)').matches && saved?.view === 'chat' ? 'chat' : 'today'; } catch { return 'today'; } });
  const [tasks, setTasks] = useState([]);
  const [emailReview, setEmailReview] = useState(null);
  const [emailError, setEmailError] = useState(false);
  const [emailLoading, setEmailLoading] = useState(true);
  const [emailCompleting, setEmailCompleting] = useState({});
  const [emailCompletionErrors, setEmailCompletionErrors] = useState({});
  const [emailArchiveActions, setEmailArchiveActions] = useState([]);
  const [emailArchiveHistoryError, setEmailArchiveHistoryError] = useState(false);
  const [emailArchiveBusy, setEmailArchiveBusy] = useState({});
  const [emailArchiveErrors, setEmailArchiveErrors] = useState({});
  const emailBusyRef = useRef(new Set());
  const emailMutationRevision = useRef(0);
  const emailItems = useMemo(() => visibleEmails(emailReview, tasks), [emailReview, tasks]);
  const [projects, setProjects] = useState([]);
  const [calendar, setCalendar] = useState({ this: [], next: [] });
  const [calendarLoading,setCalendarLoading]=useState(true),[calendarError,setCalendarError]=useState(false);
  const [radarOrder, setRadarOrder] = useState([]);
  const [todayISO, setTodayISO] = useState(localTodayISO);
  const [nowMin, setNowMin] = useState(nowMinutes);
  const [syncedAt, setSyncedAt] = useState(null);
  const [outage, setOutage] = useState(null); // 'notion' | 'gcal' | null
  const [toast, setToast] = useState(null);
  // { clients: {name: url}, projects: {projectId: url} } — project wins
  const [logos, setLogos] = useState({ clients: {}, projects: {} });
  const [aliases, setAliases] = useState({});
  const [qa, setQa] = useState(EMPTY_QA);
  const guppy = useGuppyChat({ view, openTasks: tasks.filter(task => !task.done).length, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });

  const tasksRef = useRef(tasks); tasksRef.current = tasks;
  const toastTimer = useRef(null);
  const justDoneTimer = useRef(null);

  const P = THEMES[theme];

  // ---- theme ----
  useEffect(() => { applyThemeDom(theme); }, [theme]);
  const setTheme = useCallback(t => {
    setThemeState(t);
    try { localStorage.setItem('cc-theme', t); } catch (e) { /* ignore */ }
  }, []);

  // ---- text size ----
  // Zoom #root and divide its height by the scale so the zoomed shell is
  // exactly one viewport tall — no double scrollbars, mobile bottom bar stays
  // pinned. (Zooming <html> made 100vh overshoot the viewport by the scale.)
  const [textScale, setTextScaleState] = useState(initialTextScale);
  useEffect(() => {
    const root = document.getElementById('root');
    if (!root) return;
    root.style.zoom = textScale;
    root.style.height = `calc(100vh / ${textScale})`;
    root.style.height = `calc(100dvh / ${textScale})`; // ignored where dvh unsupported
    return () => { root.style.zoom = ''; root.style.height = ''; };
  }, [textScale]);
  const cycleTextScale = useCallback(() => {
    setTextScaleState(cur => {
      const next = TEXT_SCALES[(TEXT_SCALES.indexOf(cur) + 1) % TEXT_SCALES.length];
      try { localStorage.setItem('cc-text-scale', String(next)); } catch (e) { /* ignore */ }
      return next;
    });
  }, []);

  // ---- clock ----
  useEffect(() => {
    const iv = setInterval(() => { setTodayISO(localTodayISO()); setNowMin(nowMinutes()); }, 30000);
    return () => clearInterval(iv);
  }, []);

  // ---- toasts ----
  const showToast = useCallback((msg, actionLabel, action, durationMs) => {
    clearTimeout(toastTimer.current);
    setToast({ msg, actionLabel: actionLabel || '', action: action || null });
    toastTimer.current = setTimeout(() => setToast(null), durationMs ?? (actionLabel ? 5000 : 2400));
  }, []);
  const dismissToast = useCallback(() => { clearTimeout(toastTimer.current); setToast(null); }, []);

  // ---- data fetch ----
  const refresh = useCallback(async ({ silent } = {}) => {
    let notionOk = true, gcalOk = true;
    setCalendarLoading(true);
    const emailRevision = emailMutationRevision.current;
    const [tRes, pRes, cRes, eRes, aRes] = await Promise.allSettled([
      api.getTasks(),
      PROJECTS_ENABLED ? api.getProjects() : Promise.resolve({ projects: [] }),
      api.getCalendar(),
      api.getEmailReview(),
      api.getEmailArchiveActions()
    ]);
    const canApplyEmail = emailRevision === emailMutationRevision.current && emailBusyRef.current.size === 0;
    if (canApplyEmail) {
      if (eRes.status === 'fulfilled') { setEmailReview(eRes.value); setEmailError(false); }
      else setEmailError(true);
      if (aRes.status === 'fulfilled') { setEmailArchiveActions(aRes.value.actions); setEmailArchiveHistoryError(false); }
      else setEmailArchiveHistoryError(true);
    }
    setEmailLoading(false);
    if (tRes.status === 'fulfilled') {
      // keep local optimistic flags (justDone, syncFailed) across polls
      setTasks(prev => !canApplyEmail ? prev : tRes.value.tasks.map(nt => {
        const old = prev.find(x => x.id === nt.id);
        return old ? { ...nt, justDone: old.justDone, syncFailed: old.syncFailed } : nt;
      }));
    } else notionOk = false;
    if (PROJECTS_ENABLED) {
      if (pRes.status === 'fulfilled') {
        const projs = pRes.value.projects.filter(p => p.status !== 'Complete');
        setProjects(projs);
        let saved = null;
        try { saved = JSON.parse(localStorage.getItem('cc-radar-order') || 'null'); } catch (e) { /* ignore */ }
        setRadarOrder(cur => reconcileRadarOrder(saved && saved.length ? saved : (cur.length ? cur : null), projs, localTodayISO()));
      } else notionOk = false;
    } else {
      setProjects([]);
      setRadarOrder([]);
    }
    if (cRes.status === 'fulfilled') setCalendar(cRes.value.weeks);
    else gcalOk = false;
    setCalendarLoading(false);setCalendarError(!gcalOk);
    if (PROJECTS_ENABLED) {
      api.getLogos().then(r => setLogos(r.logos)).catch(() => { /* logos are cosmetic */ });
      api.getAliases().then(r => setAliases(r.aliases)).catch(() => { /* shorthand only */ });
    } else {
      setLogos({ clients: {}, projects: {} });
      setAliases({});
    }
    setOutage(!notionOk ? 'notion' : !gcalOk ? 'gcal' : null);
    if (notionOk && gcalOk) setSyncedAt(Date.now());
    setReady(true);
    if (!silent && notionOk && gcalOk) showToast('Refreshed ✓');
  }, [showToast]);

  useEffect(() => {
    refresh({ silent: true });
    const iv = setInterval(() => refresh({ silent: true }), POLL_MS);
    return () => clearInterval(iv);
  }, [refresh]);

  const calendarNavigation=useCalendarNavigation({calendar,todayISO,loading:calendarLoading,error:calendarError,refresh});

  // minutes-ago ticker for the sync label
  const [, forceTick] = useState(0);
  useEffect(() => { const iv = setInterval(() => forceTick(x => x + 1), 60000); return () => clearInterval(iv); }, []);
  const syncedAgo = syncedAt ? Math.max(0, Math.round((Date.now() - syncedAt) / 60000)) : null;

  // ---- task writes (optimistic, write back, flag failures) ----
  const patchLocal = useCallback((id, patch) => {
    setTasks(s => s.map(t => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const openArchiveHistory = useCallback(() => {
    setView('email');
    window.dispatchEvent(new Event('cc-reveal-workspace'));
    requestAnimationFrame(() => {
      const history = document.querySelector('.email-archive-history');
      if (history) { history.open = true; history.scrollIntoView({ block: 'center' }); }
      else document.querySelector('.email-archive-status')?.scrollIntoView({ block: 'center' });
    });
  }, []);
  const upsertArchiveAction = useCallback(action => {
    setEmailArchiveActions(prev => [action, ...prev.filter(row => row.operationId !== action.operationId)].filter((row,index) => index < 10 || row.needsAttention || row.canRetry || row.status === 'undo_partial'));
  }, []);
  const runEmailArchiveAction = useCallback(async (action, mode) => {
    const key = 'archive:' + action.operationId;
    if (emailBusyRef.current.has(key)) return;
    emailBusyRef.current.add(key); emailMutationRevision.current++;
    setEmailArchiveBusy(prev => ({ ...prev, [action.operationId]: true }));
    setEmailArchiveErrors(prev => ({ ...prev, [action.operationId]: '' }));
    try {
      const result = await (mode === 'undo' ? api.undoEmailArchive(action.operationId) : api.retryEmailArchive(action.operationId));
      if (!result.archiveAction?.operationId) throw new Error('Archive result could not be confirmed');
      upsertArchiveAction(result.archiveAction);
      if (result.ok) {
        if (result.task && isClosedTask(result.task)) patchLocal(result.task.id, { ...result.task, justDone: false, syncFailed: false });
        setEmailReview(prev => prev ? { ...prev, items: prev.items.filter(item => item.id !== result.id) } : prev);
      }
      const updated = result.archiveAction;
      if (mode === 'undo' && updated.status === 'undone') showToast('Restored to Inbox. Completion unchanged.', '', undefined, 8000);
      else if (mode === 'retry' && updated.status === 'archived') showToast('Email archive verified', updated.canUndo ? 'Undo archive' : '', updated.canUndo ? () => runEmailArchiveAction(updated, 'undo') : undefined, 8000);
      else showToast('Archive needs attention', 'Review', openArchiveHistory, 8000);
    } catch (error) {
      setEmailArchiveErrors(prev => ({ ...prev, [action.operationId]: error.message || 'Action could not be confirmed' }));
    } finally {
      emailMutationRevision.current++; emailBusyRef.current.delete(key);
      setEmailArchiveBusy(prev => ({ ...prev, [action.operationId]: false }));
    }
  }, [patchLocal, showToast, upsertArchiveAction, openArchiveHistory]);

  // Do not hide an email obligation until the server verifies durable completion.
  const completeEmail = useCallback(async (item, archive = false) => {
    if (emailBusyRef.current.has(item.id)) return false;
    emailBusyRef.current.add(item.id);
    emailMutationRevision.current++;
    setEmailCompleting(prev => ({ ...prev, [item.id]: true }));
    setEmailCompletionErrors(prev => ({ ...prev, [item.id]: '' }));
    try {
      const result = await (archive ? api.archiveEmailItem(item.id) : api.completeEmailItem(item.id));
      if (!result.ok || result.id !== item.id || result.kind !== (item.task ? 'task' : 'queue') || (item.task && (result.task?.id !== item.task.id || !isClosedTask(result.task)))) throw new Error('Completion was not confirmed. Please refresh before retrying.');
      if (archive && !result.archiveAction?.operationId) throw new Error('Archive status was not confirmed. Check recent actions before retrying.');
      if (result.task) patchLocal(result.task.id, { ...result.task, justDone: false, syncFailed: false });
      setEmailReview(prev => prev ? { ...prev, items: prev.items.filter(entry => entry.id !== item.id) } : prev);
      if (archive) {
        upsertArchiveAction(result.archiveAction);
        const action = result.archiveAction;
        const message = action.status === 'archived' ? (action.archivedCount ? 'Completed and archived linked email' : 'Completed. Linked email was already out of Inbox.') : 'Completed, but archive is incomplete. See recent actions.';
        if (action.status === 'archived') showToast(message, action.canUndo ? 'Undo archive' : '', action.canUndo ? () => runEmailArchiveAction(action, 'undo') : undefined, 8000);
        else showToast('Archive needs attention', 'Review', openArchiveHistory, 8000);
      } else showToast(result.kind === 'task' ? 'To-do completed' : 'Email checked off');
      return true;
    } catch (error) {
      setEmailCompletionErrors(prev => ({ ...prev, [item.id]: error.message || 'Could not confirm check-off. Please try again.' }));
      return false;
    } finally {
      emailMutationRevision.current++;
      emailBusyRef.current.delete(item.id);
      setEmailCompleting(prev => ({ ...prev, [item.id]: false }));
    }
  }, [patchLocal, showToast, upsertArchiveAction, runEmailArchiveAction, openArchiveHistory]);

  const writeTask = useCallback(async (id, patch) => {
    patchLocal(id, { ...patch, syncFailed: false });
    try {
      await api.patchTask(id, patch);
      patchLocal(id, { syncFailed: false });
      return true;
    } catch (e) {
      patchLocal(id, { syncFailed: true });
      return false;
    }
  }, [patchLocal]);

  const toggleTask = useCallback(async (id) => {
    const t = tasksRef.current.find(x => x.id === id);
    if (!t) return;
    if (!t.done) {
      patchLocal(id, { done: true, justDone: true, status: 'Done' });
      clearTimeout(justDoneTimer.current);
      justDoneTimer.current = setTimeout(() => patchLocal(id, { justDone: false }), 3000);
      const ok = await writeTask(id, { done: true });
      if (ok) showToast('Marked done', 'Undo', () => { patchLocal(id, { done: false, justDone: false, status: t.status === 'Done' ? 'Not Started' : t.status }); writeTask(id, { done: false }); });
      else showToast("Couldn't reach Notion — kept locally", 'Retry', () => retryTask(id));
    } else {
      patchLocal(id, { done: false, justDone: false, status: 'Not Started' });
      writeTask(id, { done: false });
    }
  }, [patchLocal, writeTask, showToast]);

  const retryTask = useCallback(async (id) => {
    const t = tasksRef.current.find(x => x.id === id);
    if (!t) return;
    const ok = await writeTask(id, {
      done: t.done,
      name: t.name,
      dueISO: t.dueISO,
      priority: t.priority,
      status: t.status,
      notes: t.notes,
      client: t.client,
      project: t.project,
      personal: t.personal,
      area: normalizeLifeArea(t.area),
      energy: t.energy || '',
      estimate: t.estimate || '',
      context: t.context || [],
      scheduledStart: t.scheduledStart || '',
      scheduledEnd: t.scheduledEnd || '',
      googleEventId: t.googleEventId || '',
      calendarMode: t.calendarMode || ''
    });
    showToast(ok ? 'Saved to Notion ✓' : 'Still unreachable — will keep retrying');
  }, [writeTask, showToast]);

  // Delete = archive in Notion; Undo restores it.
  const deleteTask = useCallback(async (id) => {
    const t = tasksRef.current.find(x => x.id === id);
    if (!t) return;
    setTasks(s => s.filter(x => x.id !== id));
    try {
      await api.deleteTask(id);
      showToast('Task deleted', 'Undo', async () => {
        setTasks(s => [...s, t]);
        try { await api.restoreTask(id); } catch (e) { patchLocal(id, { syncFailed: true }); }
      });
    } catch (e) {
      setTasks(s => [...s, t]);
      showToast("Couldn't reach Notion — task kept");
    }
  }, [patchLocal, showToast]);

  const snoozeTask = useCallback((id, iso, label) => {
    const t = tasksRef.current.find(x => x.id === id);
    const prev = t ? t.dueISO : '';
    writeTask(id, { dueISO: iso });
    showToast('Snoozed to ' + label, 'Undo', () => writeTask(id, { dueISO: prev }));
  }, [writeTask, showToast]);

  // Save from the edit drawer/sheet. Returns 'saved' | 'failed'.
  const saveTask = useCallback(async (d) => {
    const patch = {
      name: d.name, priority: d.priority, dueISO: d.dueISO,
      status: d.status, notes: d.notes, done: d.status === 'Done',
      area: normalizeLifeArea(d.area),
      energy: d.energy || '',
      estimate: d.estimate || '',
      context: d.context || [],
      scheduledStart: d.scheduledStart || '',
      scheduledEnd: d.scheduledEnd || '',
      googleEventId: d.googleEventId || '',
      calendarMode: d.calendarMode || ''
    };
    if (PROJECTS_ENABLED) {
      patch.personal = d.personal;
      patch.client = d.personal ? '' : d.client;
      patch.project = d.personal ? '' : d.project;
    }
    try {
      await api.patchTask(d.id, patch);
      patchLocal(d.id, { ...patch, syncFailed: false });
      return 'saved';
    } catch (e) {
      return 'failed';
    }
  }, [patchLocal]);

  // ---- project edits (status / concerns / status text → Notion) ----
  const saveProject = useCallback(async (d) => {
    const patch = { status: d.status, statusText: d.statusText, concernsText: d.concernsText };
    try {
      const res = await api.patchProject(d.id, patch);
      setProjects(s => {
        const next = s.map(p => (p.id === d.id ? res.project : p)).filter(p => p.status !== 'Complete');
        return next;
      });
      return 'saved';
    } catch (e) {
      return 'failed';
    }
  }, []);

  const uploadLogo = useCallback(async (projectId, file) => {
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(file);
    });
    const res = await api.uploadLogo(projectId, dataUrl);
    setLogos(s => ({ ...s, projects: { ...s.projects, [projectId]: res.url } }));
  }, []);

  // Project logo wins over the client's company icon
  const logoFor = useCallback(p => logos.projects[p.id] || logos.clients[p.client] || '', [logos]);

  // ---- quick add ----
  const clients = useMemo(() => PROJECTS_ENABLED ? clientsMap(projects, tasks) : {}, [projects, tasks]);

  const effectiveQa = useCallback(() => {
    const parsed = parseQuickAdd(qa.name, clients, todayISO, aliases);
    return {
      parsed,
      client: PROJECTS_ENABLED ? (qa.client || parsed.client) : '',
      project: PROJECTS_ENABLED ? (qa.project || (qa.client ? '' : parsed.project)) : '',
      area: normalizeLifeArea(qa.area),
      dueISO: qa.dueISO || parsed.dueISO,
      priority: qa.priority !== 'Soon' ? qa.priority : (parsed.priority || 'Soon'),
      name: parsed.detected.length && parsed.cleanName ? parsed.cleanName : qa.name
    };
  }, [qa, clients, todayISO, aliases]);

  const qaSet = useCallback(patch => setQa(s => ({ ...s, ...patch })), []);
  const qaReset = useCallback(() => setQa(EMPTY_QA), []);
  const qaPrefill = useCallback(({ client = '', project = '', area = 'Other' }) => {
    setQa(PROJECTS_ENABLED ? { ...EMPTY_QA, category: 'Work', client, project, area } : { ...EMPTY_QA, area });
  }, []);

  // Returns true when the task was accepted (form can close).
  const qaAdd = useCallback(() => {
    const eff = effectiveQa();
    const workTask = PROJECTS_ENABLED && qa.category === 'Work';
    if (!eff.name.trim() || (workTask && !eff.client)) {
      qaSet({ error: true });
      return false;
    }
    const prio = eff.priority.toUpperCase();
    const body = {
      name: eff.name.trim(),
      client: workTask ? eff.client : '',
      project: workTask ? eff.project : '',
      dueISO: eff.dueISO || '',
      priority: prio,
      personal: PROJECTS_ENABLED ? qa.category === 'Personal' : true,
      area: eff.area,
      notes: qa.notes
    };
    const dm = dueMeta(body.dueISO, todayISO);
    const dueThisWeek = !!body.dueISO && body.dueISO > todayISO && body.dueISO <= endOfWeekISO(todayISO);
    const landsOnOverview = dm.isToday || dm.late > 0 || dueThisWeek || URGENT_PRIORITIES.includes(prio);
    const tempId = 'tmp' + Date.now();
    setTasks(s => [...s, { id: tempId, ...body, done: false, justDone: false, sort: 99, status: 'Not Started' }]);
    qaReset();
    api.createTask(body)
      .then(res => setTasks(s => s.map(t => (t.id === tempId ? { ...res.task, justDone: false } : t))))
      .catch(() => setTasks(s => s.map(t => (t.id === tempId ? { ...t, syncFailed: true } : t))));
    if (view === 'today' && !landsOnOverview) {
      showToast(
        body.dueISO ? `Added ✓ — due ${dm.label}, it lives in To-do` : 'Added ✓ — no due date, so it lives in To-do',
        'View in To-do',
        () => setView('todo')
      );
    } else {
      showToast('Added ✓ — saved to Notion');
    }
    return true;
  }, [effectiveQa, qa, todayISO, view, qaReset, qaSet, showToast]);

  // ---- radar order ----
  const persistOrder = useCallback(order => {
    try { localStorage.setItem('cc-radar-order', JSON.stringify(order)); } catch (e) { /* ignore */ }
    setRadarOrder(order);
  }, []);

  const moveProjectTo = useCallback((fromId, toId) => {
    if (fromId === toId) return;
    setRadarOrder(cur => {
      const order = cur.slice();
      const fi = order.indexOf(fromId), ti = order.indexOf(toId);
      if (fi < 0 || ti < 0) return cur;
      order.splice(fi, 1); order.splice(ti, 0, fromId);
      try { localStorage.setItem('cc-radar-order', JSON.stringify(order)); } catch (e) { /* ignore */ }
      return order;
    });
  }, []);

  const moveProjectBy = useCallback((id, dir) => {
    setRadarOrder(cur => {
      const order = cur.slice();
      const i = order.indexOf(id), j = i + dir;
      if (i < 0 || j < 0 || j >= order.length) return cur;
      order.splice(i, 1); order.splice(j, 0, id);
      try { localStorage.setItem('cc-radar-order', JSON.stringify(order)); } catch (e) { /* ignore */ }
      return order;
    });
  }, []);

  const orderedProjects = useMemo(() => {
    const byId = {}; projects.forEach(p => { byId[p.id] = p; });
    return radarOrder.map(id => byId[id]).filter(Boolean);
  }, [projects, radarOrder]);

  // ---- derived task helpers ----
  const late = useCallback(t => dueMeta(t.dueISO, todayISO).late, [todayISO]);
  const isDueToday = useCallback(t => !!t.dueISO && t.dueISO === todayISO, [todayISO]);
  const visible = useCallback(t => !t.done || t.justDone, []);

  const value = {
    ready, theme, setTheme, P,
    projectsEnabled: PROJECTS_ENABLED,
    lifeAreas: LIFE_AREAS, energyLevels: ENERGY_LEVELS, estimates: ESTIMATES, contexts: CONTEXTS,
    textScale, cycleTextScale,
    view, setView,
    tasks, projects, orderedProjects, calendar, clients, calendarLoading,calendarError,...calendarNavigation,
    emailReview, emailError, emailLoading, emailItems,
    completeEmail, emailCompleting, emailCompletionErrors,
    emailArchiveActions, emailArchiveHistoryError, emailArchiveBusy, emailArchiveErrors, runEmailArchiveAction, openArchiveHistory,
    todayISO, nowMin,
    tomorrowISO: addDays(todayISO, 1), nextMonISO: nextMonday(todayISO), nextWeekISO: addDays(todayISO, 7),
    fmtShort,
    syncedAgo, outage, refresh,
    toast, showToast, dismissToast,
    toggleTask, retryTask, snoozeTask, saveTask, deleteTask,
    saveProject, uploadLogo, logos, logoFor, aliases,
    qa, qaSet, qaReset, qaPrefill, qaAdd, effectiveQa,
    radarOrder, moveProjectTo, moveProjectBy, persistOrder,
    guppy,
    late, isDueToday, visible
  };

  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}
