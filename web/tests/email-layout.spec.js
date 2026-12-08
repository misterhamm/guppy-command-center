import { test, expect } from '@playwright/test';

const url = 'https://mail.google.com/mail/?authuser=test%40example.com#all/abc';
const items = Array.from({ length: 4 }, (_, n) => ({ id: `queue:read${n}`, bucket: 'read', title: `Email subject ${n}`, sender: 'Example Sender <sender@example.com>', reason: 'A short explanation of why this message matters, without losing the original details.', updatedAt: new Date().toISOString(), dueISO: '', sources: [{ url }], task: null }));
for (const width of [1360, 900, 820, 390, 320]) {
  test(`Email uses full-width rows and Overview keeps cards at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/api/email-review', route => route.fulfill({ json: { source: 'test-fixture', reviewedAt: new Date().toISOString(), items } }));
    await page.goto('/');
    await page.getByLabel('Username', { exact: true }).fill('chris');
    await page.getByLabel('Password', { exact: true }).fill('browser-test-only');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const overview = page.getByRole('region', { name: 'Important email', exact: true });
    await expect(overview.locator('article')).toHaveCount(4);
    await expect(overview.locator('.email-row')).toHaveCount(0);
    await page.getByRole('button', { name: 'Email', exact: true }).click();
    const group = page.getByRole('region', { name: 'Worth reading', exact: true });
    await expect(group.locator('article.email-row')).toHaveCount(4);
    const boxes = await group.locator('article').evaluateAll(rows => rows.map(row => { const { x, y, width, height } = row.getBoundingClientRect(); return { x, y, width, height }; }));
    for (let i = 1; i < boxes.length; i++) {
      expect(Math.abs(boxes[i].x - boxes[0].x)).toBeLessThan(1);
      expect(Math.abs(boxes[i].width - boxes[0].width)).toBeLessThan(1);
      expect(boxes[i].y).toBeGreaterThanOrEqual(boxes[i - 1].y + boxes[i - 1].height);
    }
    const first = group.locator('article').first();
    await expect(first.getByRole('button', { name: 'Check off email: Email subject 0' })).toBeVisible();
    await expect(first.getByRole('link', { name: 'Open in Gmail' })).toBeVisible();
    await expect(first.getByText(items[0].reason, { exact: true })).toBeVisible();
    expect(await first.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (width >= 900) {
      const check = await first.locator('.email-check').boundingBox();
      const title = await first.getByRole('heading', { name: 'Email subject 0' }).boundingBox();
      const gmail = await first.getByRole('link', { name: 'Open in Gmail' }).boundingBox();
      expect(check.x + check.width).toBeLessThanOrEqual(title.x);
      expect(gmail.x).toBeGreaterThan(title.x);
      expect(gmail.x + gmail.width).toBeLessThanOrEqual(boxes[0].x + boxes[0].width + 1);
    }
  });
}
