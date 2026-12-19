import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { expect, test } from '@playwright/test';
import type { Database } from '../../lib/database.types';
import { createOwnedAccount, requireLocalOrigin } from './helpers/durable-session';

const REQUEST = 'Add two cartons of oat milk to the grocery list for Saturday';
const enabled = process.env.E2E_AUTHENTICATED === '1' && process.env.AI_PROVIDER_STUB === '1'
  && process.env.E2E_PROVIDER_STUB === '1';

test.use({ locale: 'en-US', trace: 'off', screenshot: 'off', video: 'off', serviceWorkers: 'block' });

test('Ask Bubaly persists and verifies one grocery item and replays the same receipt', async ({ page, baseURL }) => {
  test.skip(!enabled, 'Requires the disposable authenticated CI stack and scripted provider.');
  test.setTimeout(120_000);
  const app = requireLocalOrigin(baseURL);
  const database = requireLocalOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  const admin = createClient<Database>(database, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: (input, init) => fetch(input, { ...init, redirect: 'error' }) },
  });

  const account = await createOwnedAccount(database, serviceKey);
  try {
    const items = async () => {
      const { data, error } = await admin.from('grocery_items')
        .select('id,name,quantity,is_checked,created_by,source_meal_id,list_id')
        .eq('family_id', account.familyId);
      if (error) throw new Error('Could not read the fixture grocery list.');
      return data;
    };
    expect(await items()).toEqual([]);

    const login = await page.goto(`${app}/login?redirect=/dashboard`);
    expect(login?.ok()).toBe(true);
    await page.locator('input[name="email"]').fill(account.email);
    await page.locator('input[name="password"]').fill(account.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL((url) => url.origin === app && url.pathname === '/dashboard', { timeout: 60_000 });

    // Exercise the real Ask UI and API. The UI does not yet supply a replay
    // key, so attach only the documented key to its one real outgoing request.
    const key = randomUUID();
    const requestUrl = `${app}/api/ai/requests`;
    await page.route(requestUrl, (route) => route.continue({
      headers: { ...route.request().headers(), 'idempotency-key': key },
    }), { times: 1 });
    await page.getByRole('textbox', { name: 'How can I help your family?' }).fill(REQUEST);
    const response = page.waitForResponse((res) => res.url() === requestUrl && res.request().method() === 'POST');
    // The hero bar's own button: the shell has others with this name (the
    // orb, the raised tab, the sheet's title).
    await page.locator('#main-content').getByRole('button', { name: 'Ask Bubaly', exact: true }).click();
    const accepted = await response;
    expect(accepted.status()).toBe(202);
    const first = await accepted.json();
    expect(first).toMatchObject({ outcome: 'plan', requestId: expect.any(String), planId: expect.any(String), runId: expect.any(String) });
    expect(first.redirect).toBe(`/dashboard/concierge/runs/${first.runId}`);

    await expect.poll(async () => {
      const { data, error } = await admin.from('family_automation_runs').select('state,request_id,plan_id')
        .eq('id', first.runId).eq('family_id', account.familyId).single();
      if (error) throw new Error('Could not read the fixture run.');
      return data;
    }, { timeout: 60_000 }).toEqual({ state: 'completed', request_id: first.requestId, plan_id: first.planId });

    const rows = await items();
    expect(rows).toEqual([{
      id: expect.any(String), name: 'Oat milk', quantity: '2 cartons', is_checked: false,
      created_by: account.userId, source_meal_id: null, list_id: expect.any(String),
    }]);
    const item = rows[0];
    const steps = await admin.from('ai_plan_steps').select('id,tool_name,step_type,status')
      .eq('family_id', account.familyId).eq('plan_id', first.planId);
    expect(steps.error).toBeNull();
    // Saturday remained context; the persisted plan did not schedule anything.
    expect(steps.data).toEqual([{ id: expect.any(String), tool_name: 'groceries.addItems', step_type: 'act', status: 'completed' }]);
    const stepId = steps.data![0].id;

    const receipts = async () => {
      const { data, error } = await admin.from('ai_tool_calls').select('id,request_id,plan_step_id,state,attempt,outputs')
        .eq('family_id', account.familyId).eq('run_id', first.runId).eq('tool_name', 'groceries.addItems');
      if (error) throw new Error('Could not read the fixture tool receipts.');
      return data;
    };
    const calls = await receipts();
    expect(calls).toMatchObject([{
      id: expect.any(String), request_id: first.requestId, plan_step_id: stepId, state: 'succeeded', attempt: 1,
      outputs: { verified: true, result: { list_id: item.list_id, added: [{ id: item.id }] } },
    }]);

    const events = await admin.from('ai_run_events').select('request_id,step_id,event_type,tool_name,payload')
      .eq('family_id', account.familyId).eq('run_id', first.runId).eq('step_id', stepId).eq('event_type', 'step_completed');
    expect(events.error).toBeNull();
    expect(events.data).toMatchObject([{
      request_id: first.requestId, step_id: stepId, event_type: 'step_completed',
      tool_name: 'groceries.addItems', payload: { tool_call_id: calls[0].id, verified: true },
    }]);

    // Replay the identical UI payload against the same origin and same normal
    // cookie session; the admin fixture client is never used for either POST.
    const replayed = await page.request.post(requestUrl, {
      data: accepted.request().postDataJSON(),
      headers: { 'idempotency-key': key },
      maxRedirects: 0,
    });
    expect(replayed.status()).toBe(200);
    const replay = await replayed.json();
    expect(replay).toMatchObject({ requestId: first.requestId, runId: first.runId, planId: first.planId, redirect: first.redirect });
    expect(await items()).toEqual(rows);
    expect(await receipts()).toEqual(calls);

    await expect(page).toHaveURL(`${app}${first.redirect}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Add oat milk to the family grocery list.' })).toBeVisible();
    await page.reload();
    await expect(page.getByText(/^1 of 1 step complete$/).first()).toBeVisible();
  } finally {
    await account.dispose();
  }
});
