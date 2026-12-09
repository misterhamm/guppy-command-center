import { test, expect } from '@playwright/test';
const origin = 'http://127.0.0.1:8799';
async function signIn(page) {
  await page.goto('/');
  await page.getByLabel('Username', { exact: true }).fill('chris');
  await page.getByLabel('Password', { exact: true }).fill('browser-test-only');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
}
async function openChat(page) {
  await page.getByRole('button', { name: 'Open GUPPI chat', exact: true }).click();
  await expect(page.getByText('Connected · conversation saved', { exact: true })).toBeVisible();
}
test.beforeEach(async ({ page }) => {
  await signIn(page);
  expect((await page.request.post('/api/__test/chat/reset', { headers: { origin } })).status()).toBe(200);
});
for (const width of [1360, 390, 320]) {
  test(`chat streams and preserves history after refresh at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
    await openChat(page);
    const input = page.getByRole('textbox', { name: 'Message GUPPI' });
    await input.fill('hello from browser');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Streaming fixture', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
    await expect(page.getByText('Saved fixture reply: hello from browser', { exact: false })).toBeVisible();
    await expect(input).toBeEmpty();
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    expect(await page.locator('.guppy-conversation').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const sendBox = await page.getByRole('button', { name: 'Send', exact: true }).boundingBox();
    expect(sendBox.x).toBeGreaterThanOrEqual(0); expect(sendBox.x + sendBox.width).toBeLessThanOrEqual(width);
    expect(sendBox.y).toBeGreaterThanOrEqual(0); expect(sendBox.y + sendBox.height).toBeLessThanOrEqual(width === 320 ? 568 : 900);
    await page.reload();
    await openChat(page);
    await expect(page.getByText('Saved fixture reply: hello from browser', { exact: false })).toBeVisible();
    expect(await page.evaluate(() => Object.entries(localStorage).filter(([key,value]) => /chat|guppy|token|session/i.test(key) || value.includes('hello from browser')))).toEqual([]);
    const stored = await (await page.request.get('/api/__test/chat/state')).json();
    expect(stored.context.view).toBe(width <= 820 ? 'chat' : 'today');
    await page.getByRole('button', { name: 'Close GUPPI chat', exact: true }).click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Message GUPPI' })).toHaveCount(0);
    expect((await page.request.get('/api/guppy/chat')).status()).toBe(401);
  });
}

test('chat supplies Email as the current dashboard view', async ({ page }) => {
  await page.getByRole('button', { name: 'Email', exact: true }).click();
  await openChat(page);
  await page.getByRole('textbox', { name: 'Message GUPPI' }).fill('email-view-context-check');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Saved fixture reply: email-view-context-check', { exact: false })).toBeVisible();
  const stored = await (await page.request.get('/api/__test/chat/state')).json();
  expect(stored.context.view).toBe('email');
});

test('chat appears in two tabs and disconnect/reconnect restores the same saved conversation', async ({ page, context }) => {
  await openChat(page);
  const other = await context.newPage(); await other.goto('/'); await openChat(other);
  await page.getByRole('textbox', { name: 'Message GUPPI' }).fill('two-tab message');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(other.getByText('Saved fixture reply: two-tab message', { exact: false })).toBeVisible();
  await page.request.post('/api/__test/chat/disconnect', { headers: { origin } });
  await expect(page.getByRole('alert')).toContainText('Reconnecting');
  await expect(page.getByText('Connected · conversation saved', { exact: true })).toBeVisible({ timeout: 12000 });
  await expect(page.getByText('Saved fixture reply: two-tab message', { exact: false })).toBeVisible();
});

test('approval waits for an explicit allow-once or deny, never offers permanent permission', async ({ page }) => {
  await openChat(page);
  await page.getByRole('textbox', { name: 'Message GUPPI' }).fill('request-approval');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const approval = page.getByRole('region', { name: 'Action approval' });
  await expect(approval).toBeVisible();
  await expect(approval.getByText('fixture-read-only-command', { exact: true })).toBeVisible();
  await expect(approval.getByRole('button', { name: /always|permanent/i })).toHaveCount(0);
  await approval.getByRole('button', { name: 'Deny', exact: true }).click();
  await expect(page.getByText('Fixture answer received: deny', { exact: false })).toBeVisible();
});

test('clarification buttons submit a real answer and free-text is available', async ({ page }) => {
  await openChat(page);
  await page.getByRole('textbox', { name: 'Message GUPPI' }).fill('request-clarification');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const question = page.getByRole('region', { name: 'Question from GUPPI' });
  await expect(question.getByLabel('Or type your answer')).toBeVisible();
  await question.getByRole('button', { name: 'Calendar', exact: true }).click();
  await expect(page.getByText('Fixture answer received: Calendar', { exact: false })).toBeVisible();
});

test('Stop interrupts the active turn and restores the composer', async ({ page }) => {
  await openChat(page);
  await page.getByRole('textbox', { name: 'Message GUPPI' }).fill('long request');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.getByText('Stopped by you.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
});

test('a failed submission preserves the draft and does not create a fabricated assistant reply', async ({ page }) => {
  await openChat(page);
  await page.route('**/api/guppy/chat', route => route.request().method() === 'POST' ? route.abort() : route.continue());
  await page.getByRole('textbox', { name: 'Message GUPPI' }).fill('keep my draft');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Unable to confirm delivery');
  await expect(page.getByRole('textbox', { name: 'Message GUPPI' })).toHaveValue('keep my draft');
  await expect(page.locator('.guppy-message')).toHaveCount(0);
});

test('mobile composer stays visible with a short viewport and larger text', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 420 });
  await page.evaluate(() => localStorage.setItem('cc-text-scale', '1.2'));
  await page.reload(); await openChat(page);
  const input = page.getByRole('textbox', { name: 'Message GUPPI' });
  await input.fill('short viewport');
  const box = await page.getByRole('button', { name: 'Send', exact: true }).boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(420);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Saved fixture reply: short viewport', { exact: false })).toBeVisible();
});

test('multiline messages render as text, not HTML or executable markup', async ({ page }) => {
  await openChat(page);
  const input = page.getByRole('textbox', { name: 'Message GUPPI' });
  await input.fill('first line'); await input.press('Shift+Enter'); await input.press('End');
  await input.fill('first line\n<img src=x onerror="window.chatXss=true">');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Saved fixture reply: first line', { exact: false })).toBeVisible();
  expect(await page.evaluate(() => window.chatXss)).toBeUndefined();
  await expect(page.locator('.guppy-message img')).toHaveCount(0);
});
