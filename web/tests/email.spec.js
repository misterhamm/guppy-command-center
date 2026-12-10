import { test, expect } from '@playwright/test';

const gmail = id => `https://mail.google.com/mail/u/test@example.com/#all/${id}`;
const canonicalGmail = id => `https://mail.google.com/mail/?authuser=test%40example.com#all/${id}`;
const task = { id: 'email-task', name: 'Reply to fixture sender', status: 'Not Started', dueISO: '2026-12-09', priority: 'SOON', personal: true, done: false, area: 'Family', notes: 'Source details', link: gmail('abc') };
const item = (id, bucket, extra = {}) => ({ id, bucket, title: `Fixture ${id}`, reason: `Why ${id} matters`, sender: 'Fixture Sender', dueISO: '', updatedAt: '2026-12-08T12:00:00Z', sources: [{ url: gmail(id), label: 'Open in Gmail' }], task: null, ...extra });
function review() {
  const now = new Date().toISOString();
  return { source: 'email-review', reviewedAt: now, scanStart: now, scanEnd: now, pending: false, items: [
    item('action1', 'action', { title: task.name, dueISO: task.dueISO, task: { id: task.id, title: task.name, status: task.status }, sources: [{ url: gmail('abc') }] }),
    ...Array.from({ length: 6 }, (_, n) => item(`read${n}`, 'read')),
    item('waiting', 'waiting'), item('optional', 'optional'),
    item('completed', 'action', { title: 'Completed should stay hidden', task: { id: 'closed-task', status: 'Not Started' } }),
    item('hold', 'hold', { title: 'Marketing should stay hidden' })
  ] };
}
async function signIn(page) {
  await page.goto('/');
  await page.getByLabel('Username', { exact: true }).fill('chris');
  await page.getByLabel('Password', { exact: true }).fill('browser-test-only');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
}
async function arrange(page, data = review()) {
  const calls = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) calls.push([request.method(), new URL(request.url()).pathname]); });
  await page.route('**/api/tasks', route => route.fulfill({ json: { source: 'test-fixture', tasks: [task, { ...task, id: 'closed-task', name: 'Closed task', done: true, status: 'Cancelled' }] } }));
  await page.route('**/api/email-review', route => route.fulfill({ json: data }));
  return calls;
}
for (const width of [1360, 820, 390, 320]) {
  test(`curated overview, Email tab and Gmail-linked to-do at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const calls = await arrange(page);
    await signIn(page);
    const overview = page.getByRole('region', { name: 'Important email', exact: true });
    await expect(overview.locator('article')).toHaveCount(6);
    await expect(overview.getByText('Last reviewed', { exact: false })).toBeVisible();
    await expect(overview.locator('article').first().getByRole('link', { name: 'Open in Gmail' })).toHaveAttribute('href', canonicalGmail('abc'));
    await overview.getByRole('button', { name: 'View all email' }).click();
    const full = page.getByRole('region', { name: 'Email review', exact: true });
    await expect(full.locator('article')).toHaveCount(9);
    if (width < 900) await expect(page.getByText('+', { exact: true })).toHaveCount(0);
    for (const label of ['Action needed', 'Worth reading', 'Waiting', 'Optional']) await expect(full.getByRole('region', { name: label, exact: true })).toBeVisible();
    await expect(full.getByText('Completed should stay hidden')).toHaveCount(0);
    await expect(full.getByText('Marketing should stay hidden')).toHaveCount(0);
    await expect(full.getByRole('link', { name: 'Open in Gmail' })).toHaveCount(9);
    await full.getByRole('button', { name: 'Already in To-do' }).click();
    await expect(page.getByText('Edit task', { exact: true })).toBeVisible();
    const editorLink = page.getByRole('link', { name: 'Open in Gmail' }).last();
    await expect(editorLink).toHaveAttribute('href', canonicalGmail('abc'));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(calls.some(([, path]) => path === '/api/gmail')).toBe(false);
    expect(calls.filter(([method, path]) => method !== 'GET' && !path.startsWith('/api/auth/'))).toEqual([]);
    expect(errors).toEqual([]);
  });
}
test.describe('Android touch navigation', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' });
  test('Gmail taps navigate to the account-selected message from overview, Email and To-do', async ({ page, context }) => {
    await arrange(page);
    // Simulate only the external navigation boundary, not Gmail's signed-in UI.
    await context.route('https://mail.google.com/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Gmail navigation boundary fixture</h1>' }));
    await signIn(page);
    async function tapAndVerify(link) {
      const popupReady = page.waitForEvent('popup');
      await link.tap();
      const popup = await popupReady;
      await popup.waitForLoadState('domcontentloaded');
      expect(popup.url()).toBe(canonicalGmail('abc'));
      expect(new URL(popup.url()).searchParams.get('authuser')).toBe('test@example.com');
      expect(new URL(popup.url()).hash).toBe('#all/abc');
      await popup.close();
    }
    await tapAndVerify(page.getByRole('region', { name: 'Important email', exact: true }).getByRole('link', { name: 'Open in Gmail' }).first());
    await page.getByRole('button', { name: 'Email', exact: true }).tap();
    await tapAndVerify(page.getByRole('region', { name: 'Action needed', exact: true }).getByRole('link', { name: 'Open in Gmail' }));
    await page.getByRole('button', { name: /^To-do/ }).tap();
    await tapAndVerify(page.getByRole('link', { name: 'Open in Gmail' }).first());
    await expect(page.getByText('Edit task', { exact: true })).toHaveCount(0);
  });
});

test('Gmail links are available directly on To-do rows and local completion removes email card', async ({ page }) => {
  await arrange(page); await signIn(page);
  await page.getByRole('button', { name: /^To-do/ }).click();
  const row = page.locator('.hover-row').filter({ hasText: task.name });
  await expect(row.getByRole('link', { name: 'Open in Gmail' })).toHaveAttribute('href', canonicalGmail('abc'));
  await page.route('**/api/tasks/email-task', route => route.fulfill({ json: { task: { ...task, done: true, status: 'Done' } } }));
  await row.getByRole('checkbox').click();
  await page.getByRole('button', { name: 'Email', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Action needed', exact: true }).locator('article')).toHaveCount(0);
});
test('email review is private before sign-in and after logout', async ({ page }) => {
  await page.goto('/');
  expect((await page.request.get('/api/email-review')).status()).toBe(401);
  await signIn(page);
  expect((await page.request.get('/api/email-review')).status()).toBe(200);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  expect((await page.request.get('/api/email-review')).status()).toBe(401);
  await expect(page.getByRole('region', { name: 'Important email', exact: true })).toHaveCount(0);
});
test('unavailable review is not an empty inbox and does not break tasks', async ({ page }) => {
  await arrange(page);
  await page.route('**/api/email-review', route => route.fulfill({ status: 503, json: { error: 'Unavailable' } }));
  await signIn(page);
  const overview = page.getByRole('region', { name: 'Important email', exact: true });
  await expect(overview).toContainText('Email review unavailable');
  await expect(overview).toContainText('does not mean your inbox is clear');
  await expect(page.getByText('Reply to fixture sender').first()).toBeVisible();
});
test('stale, pending and multi-source findings are explicit; unsafe links never render', async ({ page }) => {
  const data = review(); data.reviewedAt = '2020-01-01T13:00:00Z'; data.pending = true;
  data.items[0].sources.push({ url: gmail('related') }, { url: 'javascript:alert(1)' });
  await arrange(page, data); await signIn(page);
  const overview = page.getByRole('region', { name: 'Important email', exact: true });
  await expect(overview).toContainText('over 36 hours old');
  await expect(overview).toContainText('unfinished run');
  await expect(overview.getByRole('link', { name: 'Related email 2' })).toHaveAttribute('href', canonicalGmail('related'));
  await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
});
test('empty curated list explicitly distinguishes historical backlog', async ({ page }) => {
  await arrange(page, { ...review(), items: [] }); await signIn(page);
  await expect(page.getByRole('region', { name: 'Important email', exact: true })).toContainText('not an all-clear for unreviewed inbox history');
});

test('Overview shows available curated items without padding when fewer than six remain',async({page})=>{
 const data=review();data.items=data.items.slice(0,2);await arrange(page,data);await signIn(page);await expect(page.getByRole('region',{name:'Important email',exact:true}).locator('article')).toHaveCount(2);
});

test('Overview does not offer a redundant See all link when all six curated items are already visible',async({page})=>{
 const data=review();data.items=data.items.slice(0,6);await arrange(page,data);await signIn(page);const overview=page.getByRole('region',{name:'Important email',exact:true});await expect(overview.locator('article')).toHaveCount(6);await expect(overview.locator('.email-more')).toHaveCount(0);
});
