// Rendering and local task-status reconciliation only; never classify inbox mail.
export const EMAIL_GROUPS = [
  ['action', 'Action needed'], ['read', 'Worth reading'], ['waiting', 'Waiting'], ['optional', 'Optional']
];
export const isClosedTask = task => !!(task?.done || task?.archived || ['done', 'cancelled', 'canceled', 'complete', 'completed'].includes(String(task?.status || '').trim().toLowerCase()));
const taskKey = value => String(value || '').replaceAll('-', '');
export function safeGmailUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'mail.google.com' && !url.username && !url.password && !url.port && url.pathname.startsWith('/mail/') ? value : null;
  } catch { return null; }
}
// Older triage sources use /u/email-address/, which Google returns as 404.
// Keep the original provenance untouched; select the account through authuser
// only when rendering the outbound link. Preserve the exact message fragment.
export function gmailHref(value) {
  if (!safeGmailUrl(value)) return null;
  const url = new URL(value);
  const match = url.pathname.match(/^\/mail\/u\/([^/]+)\/?$/);
  if (!match) return value;
  let account;
  try { account = decodeURIComponent(match[1]); } catch { return null; }
  if (!/^[^@\s/]+@[^@\s/]+$/.test(account)) return value;
  url.pathname = '/mail/';
  url.searchParams.set('authuser', account);
  return url.href;
}
export function taskEmailSources(task, review) {
  const urls = [task?.link, ...(String(task?.notes || '').match(/https:\/\/mail\.google\.com\/[^\s<>\])]+/g) || [])];
  for (const item of review?.items || []) {
    if (item.task && taskKey(item.task.id) === taskKey(task?.id)) urls.push(...(item.sources || []).map(source => source.url));
  }
  return [...new Set(urls.filter(safeGmailUrl))].map((url, index) => ({ url, label: index ? `Related email ${index + 1}` : 'Open in Gmail' }));
}
export function visibleEmails(review, tasks) {
  const current = new Map(tasks.map(task => [taskKey(task.id), task]));
  return (review?.items || []).filter(item => EMAIL_GROUPS.some(([key]) => key === item.bucket)).flatMap(item => {
    if (!item.task) return [item];
    const live = current.get(taskKey(item.task.id));
    if (!live || isClosedTask(live)) return [];
    return [{ ...item, title: live.name, dueISO: live.dueISO || '', task: { ...item.task, title: live.name, status: live.status } }];
  }).sort((a, b) => {
    const order = EMAIL_GROUPS.findIndex(([key]) => key === a.bucket) - EMAIL_GROUPS.findIndex(([key]) => key === b.bucket);
    if (order) return order;
    if (a.bucket === 'action' && a.dueISO !== b.dueISO) return (a.dueISO || '9999').localeCompare(b.dueISO || '9999');
    return (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0) || a.title.localeCompare(b.title);
  });
}
