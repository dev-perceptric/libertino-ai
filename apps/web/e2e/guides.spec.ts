import { expect, test } from '@playwright/test';

const SITE = 'http://libertino.localhost:3100';

test('an example copies its prompt, and the list loads no video', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const videos: string[] = [];
  page.on('request', (request) => { if (request.url().endsWith('.mp4')) videos.push(request.url()); });
  await page.goto(`${SITE}/examples`);
  await page.getByRole('button', { name: 'Videos' }).click();
  await expect(page.locator('.posts li[data-kind="video"]:visible').first()).toBeVisible();
  await expect(page.locator('.posts li:not([data-kind="video"]):visible')).toHaveCount(0);
  await page.getByRole('link', { name: /Perfume Ad/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Perfume Ad/);
  const prompt = page.locator('.prompt').first();
  await prompt.getByRole('button', { name: 'Copy prompt' }).click();
  await expect(prompt.getByRole('button')).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await prompt.locator('pre').textContent());
  expect(videos).toEqual([]);
});

test('the guide pages fit a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const address of ['/examples', '/examples/sneaker-ad', '/examples/coffee-bag-morning-light']) {
    await page.goto(SITE + address);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), address).toBeLessThanOrEqual(390);
  }
});
