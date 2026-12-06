import { test, expect } from '@playwright/test';
import { FAKE_BLUETOOTH, dismissSplash } from './helpers.js';

// Safari with "Block all cookies", or a webview without storage: writes throw. The app must still start.
test('the app starts and drives when localStorage writes throw', async ({ context, page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await context.addInitScript(FAKE_BLUETOOTH);
  await context.addInitScript(() => { Storage.prototype.setItem = () => { throw new DOMException('blocked', 'SecurityError'); }; });
  await page.goto('/');
  await dismissSplash(page);
  await expect.poll(() => page.evaluate(() => window.__hybridxReady)).toBe(true);
  await page.click('#openConfig');
  await page.selectOption('#mode', 'real');
  await expect(page.locator('body')).toHaveClass(/\breal\b/);
  expect(errors).toEqual([]);
});
