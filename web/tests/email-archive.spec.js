import { test, expect } from '@playwright/test';
const task = { id: 'linked-task', name: 'Reply to sender', done: false, status: 'Not Started', dueISO: '', priority: 'SOON', area: 'Family', personal: true, link: 'https://mail.google.com/mail/?authuser=test%40example.com#all/1111111111111111' };
async function setup(page, partial = false) {
  let tasks = [{ ...task }], actions = [];
  const rows = [{ id: 'task:action', title: task.name, bucket: 'action', task: { id: task.id, status: task.status } }, { id: 'queue:read', title: 'Read the notice', bucket: 'read', task: null }].map(item => ({ ...item, reason: 'Reviewed summary', sources: [{ url: task.link }], updatedAt: new Date().toISOString() }));
  let items = [...rows]; const calls = [];
  await page.route('**/api/tasks', r => r.fulfill({ json: { tasks, source: 'test-fixture' } }));
  await page.route('**/api/email-review', r => r.fulfill({ json: { source: 'test-fixture', items, reviewedAt: new Date().toISOString() } }));
  await page.route('**/api/email-review/archive-actions', r => r.fulfill({ json: { actions } }));
  await page.route('**/api/email-review/archive', r => {
    const { id } = r.request().postDataJSON(); calls.push(['archive', id]);
    const item = rows.find(row => row.id === id);
    items = items.filter(row => row.id !== id);
    if (item.task) tasks = tasks.map(t => ({ ...t, done: true, status: 'Done' }));
    const archiveAction = { operationId: (item.task ? 'a' : 'b').repeat(64), itemId: id, title: item.title, completed: true, status: partial ? 'partial' : 'archived', archivedCount: 1, skippedCount: 0, restoredCount: 0, failedCount: partial ? 1 : 0, canUndo: true, canRetry: partial, updatedAt: new Date().toISOString(), error: partial ? 'Completed, but some email archives could not be confirmed.' : '' };
    actions = [archiveAction, ...actions];
    return r.fulfill({ json: { ok: true, id, kind: item.task ? 'task' : 'queue', ...(item.task ? { task: tasks[0] } : {}), archiveAction } });
  });
  await page.route('**/api/email-review/archive/*/retry', r => {
    calls.push(['retry']);
    const archiveAction = { ...actions[0], status: 'archived', archivedCount: 2, canRetry: false, failedCount: 0, error: '' }; actions = [archiveAction];
    return r.fulfill({ json: { ok: true, id: archiveAction.itemId, kind: 'task', task: tasks[0], archiveAction } });
  });
  await page.route('**/api/email-review/archive/*/undo', r => {
    calls.push(['undo']);
    const archiveAction = { ...actions[0], status: 'undone', restoredCount: actions[0].archivedCount, archivedCount: 0, canUndo: false, canRetry: false, error: '' }; actions = [archiveAction];
    return r.fulfill({ json: { archiveAction } });
  });
  await page.goto('/');
  await page.getByLabel('Username', { exact: true }).fill('chris');
  await page.getByLabel('Password', { exact: true }).fill('browser-test-only');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Important email', exact: true }).locator('article')).toHaveCount(2);
  return calls;
}
for (const width of [1360, 390, 320]) {
  test(`separate Complete & archive plus durable Undo without reopening at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 }); const calls = await setup(page);
    const overview = page.getByRole('region', { name: 'Important email', exact: true });
    await expect(overview.getByRole('button', { name: 'Mark to-do done: Reply to sender', exact: true })).toBeVisible();
    await overview.getByRole('button', { name: 'Complete and archive: Reply to sender', exact: true }).click();
    await expect(overview.locator('article').filter({ hasText: task.name })).toHaveCount(0);
    await page.reload(); await page.getByRole('button', { name: 'Email', exact: true }).click();
    await page.locator('.email-archive-history > summary').click();
    const history = page.getByRole('region', { name: 'Recent archive actions', exact: true });
    await expect(history).toContainText('Completed. 1 archived');
    await history.getByRole('button', { name: 'Undo archive', exact: true }).click();
    await expect(history).toContainText('restored to Inbox. Completion unchanged.');
    await expect(history.getByRole('button', { name: 'Undo archive', exact: true })).toHaveCount(0);
    await page.getByRole('region', { name: 'Worth reading', exact: true }).getByRole('button', { name: 'Complete and archive: Read the notice', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Worth reading', exact: true }).locator('article')).toHaveCount(0);
    await page.getByRole('button', { name: /^To-do/ }).click();
    await expect(page.getByText(task.name, { exact: true })).toHaveCount(0);
    expect(calls).toEqual([['archive', 'task:action'], ['undo'], ['archive', 'queue:read']]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
test('completed but partial archive remains visible with Retry and Undo after reload', async ({ page }) => {
  const calls = await setup(page, true);
  await page.getByRole('button', { name: 'Complete and archive: Reply to sender', exact: true }).click();
  const overview = page.getByRole('region', { name: 'Important email', exact: true });
  await expect(overview.locator('article').filter({ hasText: task.name })).toHaveCount(0);
  await page.reload(); await page.getByRole('button', { name: 'Email', exact: true }).click();
  await page.locator('.email-archive-history > summary').click();
  const history = page.getByRole('region', { name: 'Recent archive actions', exact: true });
  await expect(history).toContainText('Completed, but some email archives could not be confirmed');
  await history.getByRole('button', { name: 'Retry archive', exact: true }).click();
  await expect(history).toContainText('Completed. 2 archived');
  expect(calls).toEqual([['archive', 'task:action'], ['retry']]);
});
test('archive failure before completion leaves the existing item available', async ({ page }) => {
  await setup(page);
  await page.route('**/api/email-review/archive', r => r.fulfill({ status: 409, json: { error: 'Exact source messages could not be verified. Use Complete without archiving.' } }));
  await page.getByRole('button', { name: 'Complete and archive: Reply to sender', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Exact source messages could not be verified');
  await expect(page.getByRole('button', { name: 'Mark to-do done: Reply to sender', exact: true })).toBeEnabled();
});
test('ordinary check-off still uses the completion-only endpoint', async ({ page }) => {
  const calls = await setup(page);
  await page.route('**/api/email-review/complete', r => r.fulfill({ json: { ok: true, id: 'queue:read', kind: 'queue' } }));
  await page.getByRole('button', { name: 'Check off email: Read the notice', exact: true }).click();
  expect(calls).toEqual([]);
  await expect(page.getByRole('region', { name: 'Important email', exact: true }).locator('article')).toHaveCount(1);
});
