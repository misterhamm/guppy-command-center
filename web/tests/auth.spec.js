import { test, expect } from '@playwright/test';

async function signIn(page, remember = false) {
  await page.goto('/');
  await page.getByLabel('Username', { exact: true }).fill('chris');
  await page.getByLabel('Password', { exact: true }).fill('browser-test-only');
  if (remember) await page.getByLabel('Remember me for 30 days').check();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
}

for (const viewport of [{ width: 1360, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
  test(`login, reload, logout and back navigation at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await signIn(page);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect(await page.evaluate(() => document.querySelector('#root').style.zoom)).toBe('');
    expect((await page.request.get('/api/tasks')).status()).toBe(401);
    await page.goto('/?back-test=1');
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test('wrong password shows an accessible error and reveal toggle works', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Username', { exact: true }).fill('chris');
  await page.getByLabel('Password', { exact: true }).fill('wrong');
  await page.getByRole('button', { name: 'Show password', exact: true }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Incorrect username or password');
  await expect(page.getByLabel('Password', { exact: true })).toBeEmpty();
});

test('remember me creates a persistent HttpOnly cookie, no tokens in localStorage', async ({ page, context }) => {
  await signIn(page, true);
  const cookie = (await context.cookies()).find(cookie => cookie.name === 'cc_session');
  expect(cookie.httpOnly).toBe(true);
  expect(cookie.sameSite).toBe('Strict');
  expect(cookie.expires).toBeGreaterThan(Date.now() / 1000 + 29 * 86400);
  expect(await page.evaluate(() => Object.entries(localStorage).filter(([key]) => /token|session|password/i.test(key)))).toEqual([]);
});

test('initial network failure shows retry rather than an unprotected dashboard', async ({ page }) => {
  await page.route('**/api/auth/session', route => route.abort());
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('Unable to reach');
  await page.unroute('**/api/auth/session');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('failed logout stays signed in and reports the failure', async ({ page }) => {
  await signIn(page);
  await page.route('**/api/auth/logout', route => route.abort());
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Sign out failed');
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
});

test('an unauthorized data response clears the dashboard', async ({ page, context }) => {
  await signIn(page);
  await context.clearCookies();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('logging out in another tab clears private UI in both tabs', async ({ page, context }) => {
  await signIn(page);
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  await other.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('a focus event during sign-in cannot cancel a successful login', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Username', { exact: true }).fill('chris');
  await page.getByLabel('Password', { exact: true }).fill('browser-test-only');
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/api/auth/login', async route => { await gate; await route.continue(); });
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(100);
  release();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
});

test('a rejected private data request removes the private UI', async ({ page }) => {
  await signIn(page);
  await page.route('**/api/tasks', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Sign in required' }) }));
  await page.getByText('↻ Refresh now', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('absolute client expiry returns to the login screen', async ({ page }) => {
  await page.route('**/api/auth/login', async route => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, expiresAt: Date.now() + 700 } });
  });
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('a temporary background connection failure does not log the user out', async ({ page }) => {
  await signIn(page);
  await page.route('**/api/auth/session', route => route.abort());
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
});

test('signed-out page shows a real login form and never fetches private data', async ({ page }) => {
  const privateRequests = [];
  page.on('request', req => { if (/\/api\/(tasks|calendar|projects)/.test(req.url())) privateRequests.push(req.url()); });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(page.getByLabel('Username', { exact: true })).toHaveAttribute('autocomplete', 'username');
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('autocomplete', 'current-password');
  expect(privateRequests).toEqual([]);
});
