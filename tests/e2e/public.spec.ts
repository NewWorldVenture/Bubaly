import { test, expect } from '@playwright/test';
import { PUBLIC_ROUTES } from './public-routes';
import { navigatePublicHome } from './helpers/public-home-navigation';

// Public marketing + auth routes must render without a database or session.
test.describe('public routes render', () => {
  for (const path of PUBLIC_ROUTES) {
    test(`GET ${path} → 200 with content`, async ({ page }) => {
      const res = await page.goto(path, { waitUntil: 'domcontentloaded' });
      expect(res, `no response for ${path}`).toBeTruthy();
      expect(res!.status(), `bad status for ${path}`).toBeLessThan(400);
      // Page has a visible heading (proves it rendered, not a blank error).
      await expect(page.locator('h1, h2').first()).toBeVisible();
    });
  }
});

test('homepage shows primary CTA and the theme toggle', async ({ page }) => {
  await navigatePublicHome(page);
  // The phone-only "Get started" pill is first in DOM order but hidden at
  // desktop width; the visible header CTA reads "Start free trial" (#1261).
  await expect(page.getByRole('banner').getByRole('link', { name: /get started|start free trial/i }).filter({ visible: true }).first()).toBeVisible();
  // Task 3: dark/light toggle is present on the homepage.
  await expect(page.getByRole('button', { name: /switch to (light|dark) mode/i })).toBeVisible();
});

test('pricing shows the billing period toggle', async ({ page }) => {
  await page.goto('/pricing');
  await expect(page.getByRole('button', { name: /^monthly$/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /^yearly$/i })).toBeVisible();
});

test('protected dashboard redirects anonymous users to login', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login/);
});

test('the family office map tells one clearly labeled story without horizontal overflow', async ({ page }) => {
  await navigatePublicHome(page);
  const section = page.getByRole('region', { name: 'One chief of staff. A whole team behind it.' });
  await expect(section).toBeVisible();
  await expect(section.getByRole('heading', { name: 'Bubaly Bot, your chief of staff', exact: true })).toBeVisible();
  await expect(section.getByRole('heading', { name: 'A personal bot for every member', exact: true })).toBeVisible();
  await expect(section.getByRole('heading', { name: 'Specialists on call', exact: true })).toBeVisible();
  await expect(section.getByText('Coming soon', { exact: true }).first()).toBeVisible();
  await expect(page.locator('a[href="/signup"]').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth
    <= document.documentElement.clientWidth + 1)).toBe(true);
});
