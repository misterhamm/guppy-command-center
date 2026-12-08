import { test, expect } from '@playwright/test';

const origin = 'http://127.0.0.1:8799';
const original = 'browser-test-only';
const replacement = 'a-new-browser-test-passphrase';
async function signIn(page, password = original) {
  await page.goto('/');
  await page.getByLabel('Username', { exact: true }).fill('chris');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
}
async function openForm(page) {
  await page.getByRole('button', { name: 'Change password', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Change password' })).toBeVisible();
}
async function fillForm(page, current = original, next = replacement, confirm = next) {
  await page.getByLabel('Current password', { exact: true }).fill(current);
  await page.getByLabel('New password', { exact: true }).fill(next);
  await page.getByLabel('Confirm new password', { exact: true }).fill(confirm);
}

test.afterEach(async ({ request }) => {
  // The shared loopback fixture only: restore known test credentials even when
  // an assertion fails after a successful change. Never touches production.
  const login = await request.post('/api/auth/login', { headers: { origin }, data: { username: 'chris', password: replacement } });
  if (login.status() === 200) {
    const reset = await request.post('/api/auth/password', { headers: { origin }, data: { currentPassword: replacement, newPassword: original, confirmPassword: original } });
    expect(reset.status()).toBe(200);
  }
});

for (const width of [1360, 390, 320]) {
  test(`password form is accessible, cancellable and overflow-safe at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
    await signIn(page);
    await openForm(page);
    await expect(page.getByLabel('Current password', { exact: true })).toBeFocused();
    await expect(page.getByLabel('New password', { exact: true })).toHaveAttribute('autocomplete', 'new-password');
    expect(await page.getByRole('dialog').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.getByRole('button', { name: 'Show current password', exact: true }).click();
    await expect(page.getByLabel('Current password', { exact: true })).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Change password', exact: true })).toBeFocused();
    await openForm(page);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  });
}

test('mismatch, short password, byte limit and wrong current password show useful errors', async ({ page }) => {
  await signIn(page);
  await openForm(page);
  await fillForm(page, original, 'short');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByRole('alert')).toContainText('at least 15');
  await fillForm(page, original, '🔒'.repeat(19));
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByRole('alert')).toContainText('72 UTF-8 bytes');
  await fillForm(page, original, replacement, 'not-the-same');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByRole('alert')).toContainText('do not match');
  await fillForm(page, 'incorrect-current');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByRole('alert')).toHaveText('Current password is incorrect');
  await expect(page.getByLabel('Current password', { exact: true })).toBeEmpty();
  await expect(page.getByRole('dialog')).toBeVisible();
});

for (const width of [1360, 390]) {
  test(`password change signs out all tabs and allows new-password login at ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page);
    const other = await context.newPage();
    await other.goto('/');
    await expect(other.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
    await openForm(page);
    await fillForm(page);
    await page.getByRole('button', { name: 'Update password' }).click();
    await expect(page.getByText('Password changed. Sign in with your new password.', { exact: true })).toBeVisible();
    await expect(other.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect((await page.request.get('/api/tasks')).status()).toBe(401);
    await page.getByLabel('Username', { exact: true }).fill('chris');
    await page.getByLabel('Password', { exact: true }).fill(original);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('Incorrect username or password');
    await page.getByLabel('Password', { exact: true }).fill(replacement);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
    expect(await page.evaluate(() => Object.entries(localStorage).filter(([key, value]) => /password|token|session/i.test(key) || value.includes('a-new-browser-test-passphrase')))).toEqual([]);
  });
}

test('network failure does not falsely claim the password stayed unchanged', async ({ page }) => {
  await signIn(page);
  await openForm(page);
  await fillForm(page);
  await page.route('**/api/auth/password', route => route.abort());
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByRole('alert')).toContainText('Unable to confirm');
  await expect(page.getByRole('button', { name: 'Update password' })).toBeEnabled();
});

test('focus during password change cannot restore the previous session', async ({ page }) => {
  await signIn(page);
  await openForm(page);
  await fillForm(page);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/api/auth/password', async route => { await gate; await route.continue(); });
  await page.getByRole('button', { name: 'Update password' }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled();
  release();
  await expect(page.getByText('Password changed. Sign in with your new password.', { exact: true })).toBeVisible();
  await page.waitForTimeout(100);
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});
