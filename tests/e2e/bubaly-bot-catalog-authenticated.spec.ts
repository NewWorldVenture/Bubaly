import { expect, test } from '@playwright/test';
import { authCookieName, closeWithoutSnapshot, createOwnedAccount, readSession, requireLocalOrigin } from './helpers/durable-session';

const familyPath = '/dashboard/agents';
const catalogPath = '/dashboard/agents?view=bots';
const adminPath = '/admin/ai-activity?view=bots';
const browserKeysOff = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'RESEND_API_KEY', 'SENDGRID_API_KEY', 'TWILIO_ACCOUNT_SID'] as const;

test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.skip(process.env.E2E_DURABLE_SESSION !== '1', 'Requires an owned disposable Auth store.');

test('an ordinary family member can browse the hierarchy but cannot open the platform catalog', async ({ browser, baseURL }, info) => {
  // One real disposable account and normal Next form submission. Resize the
  // same signed-in browser to check 320px without creating additional users.
  test.skip(info.project.name !== 'chromium', 'Desktop and 320px run together in Chromium.');
  test.setTimeout(120_000);
  const app = requireLocalOrigin(baseURL);
  const provider = requireLocalOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
  if (browserKeysOff.some(key => process.env[key])) throw new Error('Disable external providers for this fixture.');

  const account = await createOwnedAccount(provider, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '');
  try {
    const context = await browser.newContext({
      locale: 'en-US', timezoneId: 'UTC', viewport: { width: 1280, height: 800 }, serviceWorkers: 'block',
    });
    try {
      await context.route('**/*', route =>
        [app, provider].includes(new URL(route.request().url()).origin)
          ? route.continue() : route.abort('blockedbyclient'));
      await context.routeWebSocket('**/*', route => {
        const url = new URL(route.url());
        url.protocol = url.protocol === 'ws:' ? 'http:' : 'https:';
        if ([app, provider].includes(url.origin)) route.connectToServer();
        else void route.close();
      });
      const page = await context.newPage();
      await page.goto(`${app}/login?redirect=${familyPath}`, { waitUntil: 'domcontentloaded' });
      try {
        await page.locator('input[name="email"]').fill(account.email);
        await page.locator('input[name="password"]').fill(account.password);
      } catch { throw new Error('Could not fill the owned fixture’s sign-in form.'); }
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page).toHaveURL(`${app}${familyPath}`, { timeout: 60_000 });
      const session = readSession(await context.cookies(), authCookieName(provider));
      expect(session.user.id === account.userId, 'Expected the owned household session').toBe(true);

      await page.getByRole('link', { name: 'Bubaly Bots', exact: true }).click();
      await expect(page).toHaveURL(`${app}${catalogPath}`);
      await expect(page.getByRole('heading', { name: 'Bubaly Bots', exact: true })).toBeVisible();
      const hierarchy = page.getByRole('region', { name: 'Family bot hierarchy' });
      await expect(hierarchy.getByText('Family Administrator', { exact: true })).toBeVisible();
      const chief = hierarchy.locator('summary').first();
      const chiefDetails = chief.locator('..');
      await expect(chiefDetails).not.toHaveAttribute('open', '');
      await chief.focus();
      await expect(chief).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(chiefDetails).toHaveAttribute('open', '');
      await expect(chiefDetails.getByText('Coordinates household role bots and returns one result to the family.')).toBeVisible();
      await page.keyboard.press('Space');
      await expect(chiefDetails).not.toHaveAttribute('open', '');

      await page.setViewportSize({ width: 320, height: 780 });
      await expect(hierarchy).toBeVisible();
      await expect(page.getByRole('region', { name: 'Personal bots' })).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
      await expect(page.getByText('This catalog shows bot roles, not an inventory of live bots. Editing and recreation are not available here.')).toBeVisible();
      await page.locator(`a[href="${familyPath}"]`).filter({ hasText: /^Back$/ }).click();
      await expect(page).toHaveURL(`${app}${familyPath}`);
      await page.goto(`${app}${adminPath}`, { waitUntil: 'domcontentloaded' });
      await expect(page).toHaveURL(`${app}/dashboard`);
      await expect(page.getByRole('heading', { name: 'Bubaly Bots', exact: true })).toHaveCount(0);
    } finally { await closeWithoutSnapshot(context); }
  } finally { await account.dispose(); }
});
