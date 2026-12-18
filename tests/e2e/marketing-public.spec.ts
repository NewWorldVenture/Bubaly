import { expect, test } from '@playwright/test';
import { navigatePublicHome } from './helpers/public-home-navigation';

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await navigatePublicHome(page);
  const rejectCookies = page.getByRole('button', { name: 'Reject non-essential', exact: true });
  if (await rejectCookies.isVisible()) await rejectCookies.click();
});

// The slow page gets a context of its OWN, and that is the whole of this note.
//
// It used to be `context.newPage()`, sharing the context — and therefore the
// HTTP cache — with the page `beforeEach` has already loaded `/` on. A script
// served from that warm cache never reaches the network layer, so the route
// below is never invoked and `heldScripts` stays 0:
//
//   [pixel] the mobile menu becomes usable when its client code is ready
//   expect(received).toBeGreaterThan(expected)   Expected: > 0   Received: 0
//
// which reads as "the page shipped no JavaScript" and is really "the hold never
// engaged". It has failed this way on `main` too, on [ipad], so it is not one
// branch's problem; it is a warm cache deciding whether the test tests anything.
//
// A fresh context is cold, so every `/_next/static/*.js` request goes through
// the route. Nothing else changes: the scripts are still held, and every
// assertion below is the one that was there before.
test('the mobile menu becomes usable when its client code is ready', async ({ browser, baseURL }, testInfo) => {
  // The project's own `use` is carried over — userAgent, deviceScaleFactor,
  // isMobile and the rest — because `context.newPage()` used to inherit them
  // and a fresh context does not. The viewport is then overridden exactly as
  // `setViewportSize` used to, so the only difference from before is the cold
  // cache.
  //
  // Service workers are blocked in that context too (Audit C1-S9-62). The
  // production build registers `public/sw.js`, which claims clients and answers
  // script requests itself — and a request a service worker handles never
  // reaches `page.route`, so the hold would not engage however cold the cache.
  const slowContext = await browser.newContext({
    ...testInfo.project.use, baseURL, viewport: { width: 390, height: 844 }, serviceWorkers: 'block',
  });
  const slowPage = await slowContext.newPage();
  let releaseScripts!: () => void;
  const scriptsReady = new Promise<void>((resolve) => { releaseScripts = resolve; });
  let heldScripts = 0;
  await slowPage.route(/\/_next\/static\/.*\.js(?:\?.*)?$/, async (route) => {
    heldScripts += 1;
    await scriptsReady;
    await route.continue();
  });

  try {
    await slowPage.goto('/', { waitUntil: 'commit' });
    const toggle = slowPage.getByRole('button', { name: 'Toggle menu' });
    const navigation = slowPage.getByRole('navigation', { name: 'Mobile navigation' });
    await expect(toggle).toBeVisible();
    await expect.poll(() => heldScripts).toBeGreaterThan(0);
    await expect(toggle).toBeDisabled();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(navigation).toBeHidden();

    releaseScripts();
    await expect(toggle).toBeEnabled({ timeout: 15_000 });
    await toggle.focus();
    await expect(toggle).toBeFocused();
    await slowPage.keyboard.press('Enter');
    await expect(navigation).toBeVisible();
    await slowPage.keyboard.press('Escape');
    await expect(navigation).toBeHidden();
    await expect(toggle).toBeFocused();
  } finally {
    releaseScripts();
    await slowContext.close();
  }
});


test('Get started reaches the welcome page before sign-in', async ({ page }) => {
  // The phone-only "Get started" pill comes first in DOM order but is hidden
  // at desktop width, so click the first visible header CTA to /welcome.
  await page.getByRole('banner').getByRole('link', { name: /get started|start free trial/i }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByRole('heading', { name: 'Welcome to Bubaly' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Get started', exact: true })).toHaveAttribute('href', '/signup');
});

test('each homepage feature leads to its existing detail card', async ({ page }) => {
  const links = page.getByRole('navigation', { name: 'Explore family tools' }).getByRole('link');
  await expect(links).toHaveCount(6);
  expect(await links.first().evaluate((node) => getComputedStyle(node).boxShadow)).toBe('none');
  const destinations = await links.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')!));
  expect(new Set(destinations).size).toBe(6);
  await links.first().click();
  await expect(page).toHaveURL(/\/features#smart-calendar$/);
  for (const destination of destinations) {
    await page.goto(destination);
    const card = page.locator(destination.slice(destination.indexOf('#')));
    await expect(card.getByRole('heading')).toBeVisible();
    await expect.poll(async () => (await card.boundingBox())?.y ?? -1).toBeGreaterThanOrEqual(56);
  }
});

test('kid sign-in has a labelled PIN and a usable visibility control', async ({ page }) => {
  await page.goto('/kid-login');
  const username = page.getByRole('textbox', { name: 'Username', exact: true });
  expect(await username.evaluate((node) => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(16);
  const pin = page.getByLabel('4-digit PIN', { exact: true });
  await pin.fill('1234');
  await expect(pin).toHaveAttribute('type', 'password');
  const show = page.getByRole('button', { name: 'Show PIN', exact: true });
  const target = await show.boundingBox();
  expect(target?.width).toBeGreaterThanOrEqual(44);
  expect(target?.height).toBeGreaterThanOrEqual(44);
  await show.click();
  await expect(pin).toHaveAttribute('type', 'text');
  await expect(pin).toHaveValue('1234');
  await page.getByRole('button', { name: 'Hide PIN', exact: true }).click();
  await expect(pin).toHaveAttribute('type', 'password');
  await expect(page).toHaveURL(/\/kid-login$/);
});

test('the mobile menu supports keyboard dismissal and returns focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const toggle = page.getByRole('button', { name: 'Toggle menu' });
  const navigation = page.getByRole('navigation', { name: 'Mobile navigation' });
  await expect(toggle).toBeVisible();
  await expect(toggle).toBeEnabled();
  await toggle.focus();
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(navigation).toBeVisible();
  const firstLink = navigation.getByRole('link', { name: 'What Bubaly handles', exact: true });
  expect(await firstLink.evaluate((node) => getComputedStyle(node).boxShadow)).toBe('none');
  await page.keyboard.press('Tab');
  await expect(firstLink).toBeFocused();
  expect(await firstLink.evaluate((node) => getComputedStyle(node).boxShadow)).not.toBe('none');
  await page.keyboard.press('Escape');
  await expect(navigation).toBeHidden();
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

test('mobile navigation closes after a route change and marks the current page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const toggle = page.getByRole('button', { name: 'Toggle menu' });
  const navigation = page.getByRole('navigation', { name: 'Mobile navigation' });
  await toggle.click();
  await navigation.getByRole('link', { name: 'What Bubaly handles', exact: true }).click();
  await expect(page).toHaveURL(/\/features$/);
  await expect(navigation).toBeHidden();
  await toggle.click();
  await expect(navigation.getByRole('link', { name: 'What Bubaly handles', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('mobile navigation stays usable on short screens and resets at desktop width', async ({ page }) => {
  // The panel is `max-h-[calc(100dvh-3.5rem-var(--safe-top))] overflow-y-auto`,
  // so the viewport decides its budget — but the CONTENT has to exceed that
  // budget for "it scrolls instead of clipping" to be worth proving. Measured
  // against the six-item MARKETING_NAV the content is 402px tall; at 400 the
  // budget is 344px, so it is ~58px over. (At 480 the budget is 424px and it
  // fits, which is exactly what happened when the nav dropped from seven items
  // to six.) If a future nav change puts the content back under budget, the
  // assertion below fails: shorten the viewport, do not delete the assertion.
  await page.setViewportSize({ width: 390, height: 400 });
  const toggle = page.getByRole('button', { name: 'Toggle menu' });
  const navigation = page.getByRole('navigation', { name: 'Mobile navigation' });
  await toggle.click();
  const panel = page.locator('#mobile-navigation');
  expect(
    await panel.evaluate((node) => node.scrollHeight > node.clientHeight),
    'the menu must be taller than its budget here, or scrolling to the CTA proves nothing',
  ).toBe(true);
  await navigation.getByRole('link', { name: 'Start free trial' }).scrollIntoViewIfNeeded();
  await expect(navigation.getByRole('link', { name: 'Start free trial' })).toBeInViewport();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

test('device permissions allow first-party tools but exclude third-party origins', async ({ page }) => {
  const report = await page.evaluate(() => {
    const policy = (document as Document & {
      featurePolicy: { allowsFeature: (feature: string, origin?: string) => boolean };
    }).featurePolicy;
    return ['camera', 'microphone', 'geolocation'].map((feature) => ({
      feature,
      ownOrigin: policy.allowsFeature(feature),
      otherOrigin: policy.allowsFeature(feature, 'https://example.com'),
    }));
  });
  expect(report).toEqual(['camera', 'microphone', 'geolocation'].map((feature) => ({
    feature, ownOrigin: true, otherOrigin: false,
  })));
});
