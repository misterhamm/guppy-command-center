// Task grouping/sorting rules shared by the desktop and mobile layouts.

import { dueMeta, endOfWeekISO } from './dates.js';
import { LIFE_AREAS, URGENT_PRIORITIES, normalizeLifeArea } from './logic.js';

export const taskLate = (t, todayISO) => dueMeta(t.dueISO, todayISO).late;
export const taskDueToday = (t, todayISO) => !!t.dueISO && t.dueISO === todayISO;
export const taskDueThisWeek = (t, todayISO) => !!t.dueISO && t.dueISO > todayISO && t.dueISO <= endOfWeekISO(todayISO);
const vis = t => !t.done || t.justDone;
const PR_RANK = { ASAP: 0, HIGH: 1, NOW: 2, MEDIUM: 3, SOON: 4, SOMEDAY: 5 };
const priorityRank = t => PR_RANK[String(t.priority || 'SOON').toUpperCase()] ?? PR_RANK.SOON;

export function openTasksByImportance(tasks, todayISO) {
  const dueKey = t => t.dueISO || '9999-12-31';
  const bucket = t => {
    if (taskLate(t, todayISO) > 0) return 0;
    if (taskDueToday(t, todayISO)) return 1;
    if (URGENT_PRIORITIES.includes(String(t.priority || '').toUpperCase())) return 2;
    if (taskDueThisWeek(t, todayISO)) return 3;
    return 4;
  };
  return tasks.filter(t => !t.done).slice().sort((a, b) => {
    const ba = bucket(a), bb = bucket(b);
    if (ba !== bb) return ba - bb;
    const da = dueKey(a).localeCompare(dueKey(b));
    if (da) return da;
    return priorityRank(a) - priorityRank(b) || (a.sort ?? 0) - (b.sort ?? 0);
  });
}

export function nextGoodMove(tasks, todayISO) {
  return openTasksByImportance(tasks, todayISO)[0] || null;
}

export function lifeAreaSummaries(tasks, todayISO) {
  const open = tasks.filter(t => !t.done);
  return LIFE_AREAS.map(area => {
    const raw = open.filter(t => normalizeLifeArea(t.area) === area);
    const overdue = raw.filter(t => taskLate(t, todayISO) > 0).length;
    const dueToday = raw.filter(t => taskDueToday(t, todayISO)).length;
    const dueThisWeek = raw.filter(t => taskDueThisWeek(t, todayISO)).length;
    const urgent = raw.filter(t => URGENT_PRIORITIES.includes(String(t.priority || '').toUpperCase())).length;
    const attention = raw.filter(t => taskLate(t, todayISO) > 0 || taskDueToday(t, todayISO) || URGENT_PRIORITIES.includes(String(t.priority || '').toUpperCase())).length;
    return {
      area,
      raw,
      openCount: raw.length,
      attention,
      overdue,
      dueToday,
      dueThisWeek,
      urgent,
      next: openTasksByImportance(raw, todayISO)[0] || null
    };
  });
}

// Overview: overdue-first triage (confirmed deviation from the brief order),
// then the rest of the week so a clear day doesn't read as a clear week.
export function todayGroups(tasks, todayISO) {
  const overdue = tasks.filter(t => vis(t) && taskLate(t, todayISO) > 0);
  const dueToday = tasks.filter(t => vis(t) && taskLate(t, todayISO) === 0 && taskDueToday(t, todayISO));
  const thisWeek = tasks
    .filter(t => vis(t) && taskLate(t, todayISO) === 0 && taskDueThisWeek(t, todayISO))
    .sort((a, b) => a.dueISO.localeCompare(b.dueISO));
  const high = tasks.filter(t => vis(t) && taskLate(t, todayISO) === 0 && !taskDueToday(t, todayISO) && !taskDueThisWeek(t, todayISO) && URGENT_PRIORITIES.includes(t.priority));
  return [
    { key: 'od', label: 'Overdue', red: true, raw: overdue },
    { key: 'td', label: 'Due today', red: false, raw: dueToday },
    { key: 'wk', label: 'Later this week', red: false, raw: thisWeek },
    { key: 'hi', label: 'High priority', red: false, raw: high }
  ].filter(g => g.raw.length).map(g => ({ ...g, count: g.raw.filter(t => !t.done).length }));
}

export function taskCounts(tasks, todayISO) {
  const open = tasks.filter(t => !t.done);
  const odCount = open.filter(t => taskLate(t, todayISO) > 0).length;
  const tdCount = open.filter(t => taskDueToday(t, todayISO)).length;
  const attention = tasks.filter(t => vis(t) && (taskLate(t, todayISO) > 0 || taskDueToday(t, todayISO) || URGENT_PRIORITIES.includes(t.priority))).length;
  return { open, odCount, tdCount, attention };
}

// To-do list: filter chips → grouped overdue/today/upcoming, sorted by bucket,
// then priority rank, then stable seed order.
export function todoGroups(tasks, filter, showCompleted, todayISO, P) {
  const prRank = t => (P.PR[t.priority] || P.PR.SOON).rank;
  const bucket = t => (taskLate(t, todayISO) > 0 ? 0 : taskDueToday(t, todayISO) ? 1 : 2);
  let filtered = tasks.filter(t => !t.done);
  if (filter === 'today') filtered = filtered.filter(t => taskDueToday(t, todayISO));
  if (filter === 'overdue') filtered = filtered.filter(t => taskLate(t, todayISO) > 0);
  if (filter === 'work') filtered = filtered.filter(t => !t.personal);
  if (filter === 'personal') filtered = filtered.filter(t => t.personal);
  if (filter && filter.startsWith('area:')) filtered = filtered.filter(t => normalizeLifeArea(t.area) === filter.slice(5));
  // Upcoming sorts by due date (undated last); overdue/today by priority
  const dueKey = t => t.dueISO || '9999-12-31';
  filtered = filtered.slice().sort((a, b) => {
    const ba = bucket(a), bb = bucket(b);
    if (ba !== bb) return ba - bb;
    if (ba === 2) { const d = dueKey(a).localeCompare(dueKey(b)); if (d) return d; }
    return prRank(a) - prRank(b) || (a.sort ?? 0) - (b.sort ?? 0);
  });
  const defs = [
    { b: 0, label: 'OVERDUE', red: true },
    { b: 1, label: 'DUE TODAY', red: false },
    { b: 2, label: 'UPCOMING', red: false }
  ];
  const groups = defs
    .map(g => ({ ...g, raw: filtered.filter(t => bucket(t) === g.b) }))
    .filter(g => g.raw.length)
    .map(g => ({ ...g, count: g.raw.length }));
  const completed = tasks.filter(t => t.done);
  if (showCompleted && completed.length) {
    groups.push({ b: 3, label: 'COMPLETED', red: false, raw: completed, count: completed.length });
  }
  return { groups, completed };
}

export const TODO_EMPTY_LINES = {
  personal: 'No personal tasks — nice.',
  overdue: 'Nothing overdue. Clean slate.',
  today: 'Nothing due today.',
  work: 'No open work tasks.',
  all: 'Nothing open. Enjoy it.'
};
