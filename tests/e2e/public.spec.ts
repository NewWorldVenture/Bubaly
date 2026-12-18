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
  await expect(page.getByRole('link', { name: /get started/i }).first()).toBeVisible();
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

// The homepage was rebuilt around the family office (#1251), which retired the
// Family of Bots band. Its sections are pinned by id: the office map, a sample
// day and everything Bubaly runs, each with its own visible heading, then the
// closing sign-up link, all without sideways scroll on every device project.
test('the family office homepage tells its story without horizontal overflow', async ({ page }) => {
  await navigatePublicHome(page);
  await expect(page.locator('h1').first()).toBeVisible();
  for (const id of ['how-it-works', 'a-day', 'everything']) {
    const section = page.locator(`section#${id}`);
    await expect(section, `#${id} is on the homepage`).toHaveCount(1);
    await section.scrollIntoViewIfNeeded();
    await expect(section.locator('h2').first()).toBeVisible();
    await expect(section.locator('h2').first()).not.toHaveText('');
  }
  await expect(page.locator('a[href="/signup"]').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth
    <= document.documentElement.clientWidth + 1)).toBe(true);
});
