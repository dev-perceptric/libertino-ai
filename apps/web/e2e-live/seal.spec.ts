import { expect, test } from '@playwright/test';

// A real browser, the real chat page and Tinfoil's real hardware. The badge only says Sealed once the proof checks out.
test('the browser verifies the hardware', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('libertino.e2e-account', JSON.stringify({ userId: 'user_e2e', email: 'e2e@example.com', token: 'e2e-token' }));
    localStorage.setItem('libertino.age_ok', '1');
  });
  await page.goto('/chat/agent');
  await expect(page.locator('.seal-badge')).toHaveText('Sealed', { timeout: 45_000 });
});
