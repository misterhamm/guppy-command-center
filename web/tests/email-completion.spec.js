import { test, expect } from '@playwright/test';

const task = { id: 'linked-task', name: 'Reply to sender', status: 'Not Started', done: false, dueISO: '2026-12-09', priority: 'SOON', personal: true, area: 'Family', notes: '', link: 'https://mail.google.com/mail/?authuser=test%40example.com#all/abc' };
const email = (key, bucket) => ({ id: `queue:${key}`, title: `Notice ${key}`, bucket, reason: 'Selected by triage', updatedAt: '2026-12-08T12:00:00Z', sources: [{ url: task.link }], task: null });
async function setup(page) {
  let tasks = [{ ...task }];
  let review = { source: 'test-fixture', reviewedAt: new Date().toISOString(), scanStart: null, scanEnd: null, pending: false, items: [
    { ...email('action', 'action'), id: 'task:action', title: task.name, task: { id: task.id, title: task.name, status: task.status } },
    ...Array.from({ length: 6 }, (_, n) => email(`read${n}`, 'read')), email('waiting', 'waiting'), email('optional', 'optional')
  ] };
  const writes = [];
  await page.route('**/api/tasks', route => route.fulfill({ json: { tasks, source: 'test-fixture' } }));
  await page.route('**/api/email-review', route => route.fulfill({ json: review }));
  await page.route('**/api/email-review/complete', route => {
    const { id } = route.request().postDataJSON(); writes.push({ method: route.request().method(), id });
    const item = review.items.find(i => i.id === id);
    review = { ...review, items: review.items.filter(i => i.id !== id) };
    if (item.task) tasks = tasks.map(t => ({ ...t, done: true, status: 'Done' }));
    return route.fulfill({ json: { ok: true, id, kind: item.task ? 'task' : 'queue', ...(item.task ? { task: tasks[0] } : {}) } });
  });
  await page.goto('/');
  await page.getByLabel('Username', { exact: true }).fill('chris');
  await page.getByLabel('Password', { exact: true }).fill('browser-test-only');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Important email', exact: true }).locator('article')).toHaveCount(5);
  return { writes, snapshot: () => structuredClone(review) };
}
for (const width of [1360, 390, 320]) {
  test(`check-off in both views persists and completes the existing to-do at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { writes } = await setup(page);
    const overview = page.getByRole('region', { name: 'Important email', exact: true });
    await overview.getByRole('button', { name: 'Mark to-do done: Reply to sender', exact: true }).click();
    await expect(overview.getByText(task.name, { exact: true })).toHaveCount(0);
    await overview.getByRole('button', { name: 'Check off email: Notice read0', exact: true }).click();
    await expect(overview.getByText('Notice read0', { exact: true })).toHaveCount(0);
    await overview.getByRole('button', { name: 'View all email' }).click();
    const full = page.getByRole('region', { name: 'Email review', exact: true });
    await expect(full.getByText(task.name, { exact: true })).toHaveCount(0);
    await expect(full.getByText('Notice read0', { exact: true })).toHaveCount(0);
    await full.getByRole('button', { name: 'Check off email: Notice waiting', exact: true }).click();
    await full.getByRole('button', { name: 'Check off email: Notice optional', exact: true }).click();
    await expect(full.getByRole('region', { name: 'Waiting', exact: true }).locator('article')).toHaveCount(0);
    await expect(full.getByRole('region', { name: 'Optional', exact: true }).locator('article')).toHaveCount(0);
    await page.getByRole('button', { name: /^To-do/ }).click();
    await expect(page.getByText(task.name, { exact: true })).toHaveCount(0);
    await page.reload();
    await page.getByRole('button', { name: 'Email', exact: true }).click();
    for (const text of [task.name, 'Notice read0', 'Notice waiting', 'Notice optional']) await expect(page.getByText(text, { exact: true })).toHaveCount(0);
    expect(writes.map(x => x.id)).toEqual(['task:action', 'queue:read0', 'queue:waiting', 'queue:optional']);
    expect(writes.every(x => x.method === 'POST')).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
test('pending check-off disables repeated submission and failure keeps the item visible', async ({ page }) => {
  await setup(page);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let calls = 0;
  await page.route('**/api/email-review/complete', async route => {
    calls++; await gate;
    return route.fulfill({ status: 503, json: { error: 'Could not confirm check-off. Please retry.' } });
  });
  const button = page.getByRole('button', { name: 'Mark to-do done: Reply to sender', exact: true });
  await button.click();
  await expect(button).toBeDisabled();
  await expect(page.getByRole('region', { name: 'Important email', exact: true }).getByText(task.name, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Email', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Mark to-do done: Reply to sender', exact: true })).toBeDisabled();
  release();
  await expect(page.getByRole('alert')).toContainText('Could not confirm check-off');
  await expect(page.getByRole('button', { name: 'Mark to-do done: Reply to sender', exact: true })).toBeEnabled();
  expect(calls).toBe(1);
  await page.getByRole('button', { name: /^To-do/ }).click();
  await expect(page.getByText(task.name, { exact: true })).toBeVisible();
});
test('an unconfirmed success response cannot hide an open task', async ({ page }) => {
  await setup(page);
  await page.route('**/api/email-review/complete', route => route.fulfill({ json: { ok: true, id: 'task:action', kind: 'task', task } }));
  await page.getByRole('button', { name: 'Mark to-do done: Reply to sender', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Completion was not confirmed');
  await expect(page.getByRole('button', { name: 'Mark to-do done: Reply to sender', exact: true })).toBeVisible();
});

test('a stale refresh response cannot resurrect a confirmed check-off', async ({ page }) => {
  const { snapshot } = await setup(page);
  const old = snapshot();
  let release, requested;
  const gate = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { requested = resolve; });
  await page.route('**/api/email-review', async route => { requested(); await gate; return route.fulfill({ json: old }); });
  await page.getByText('↻ Refresh now', { exact: true }).click();
  await started;
  const overview = page.getByRole('region', { name: 'Important email', exact: true });
  await overview.getByRole('button', { name: 'Check off email: Notice read0', exact: true }).click();
  await expect(overview.getByText('Notice read0', { exact: true })).toHaveCount(0);
  release();
  await expect(page.getByText('Refreshed ✓', { exact: true })).toBeVisible();
  await expect(overview.getByText('Notice read0', { exact: true })).toHaveCount(0);
});
