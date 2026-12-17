import { test, expect } from '@playwright/test';
import { runtimeFixture } from './helpers/bubaly-runtime-fixture';
import { randomBytes } from 'node:crypto';

/** Requires a disposable native fixture. No admin confirmation or synthetic bot response. */
test('original signup confirmation owns one private runtime bot and persists Studio', async ({ page, request }, info) => {
  const fixture = runtimeFixture();
  await expect.poll(async()=> {
    try { return (await request.get('http://127.0.0.1:15470/ready')).ok(); } catch { return false; }
  },{timeout:90_000}).toBe(true);
  if(process.env.BUBALY_APP_SHA) expect(await request.get('/api/build-info',{timeout:60_000}).then(r=>r.json())).toEqual({revision:process.env.BUBALY_APP_SHA});
  const email = `bbi-${info.project.name}-${Date.now()}@synthetic.test`;
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Bubaly Bot');
  const cta = page.getByRole('link', { name: 'Create your Bubaly Bot', exact: true }).first();
  await expect(cta).toBeInViewport();
  await cta.click();
  await page.getByRole('button', { name: 'Continue with email', exact: true }).click();
  await page.locator('[name=fullName]').fill('Synthetic Integration Tester');
  await page.locator('[name=email]').fill(email);
  await page.locator('[name=password]').fill(randomBytes(20).toString('hex') + 'Aa1!');
  await page.locator('form button[type=submit]').click();
  await expect(page.getByRole('heading', { name: 'Check your email', exact: true })).toBeVisible({ timeout: 45_000 });
  let messageId = '';
  await expect.poll(async () => {
    const inbox = await request.get('http://127.0.0.1:15425/api/v1/messages').then(r => r.json());
    messageId = inbox.messages.find((m: { ID: string; To: { Address: string }[] }) => m.To.some(to => to.Address === email))?.ID ?? '';
    return !!messageId;
  }).toBe(true);
  const mail = await request.get(`http://127.0.0.1:15425/api/v1/message/${messageId}`).then(r => r.json());
  const original = mail.HTML.match(/href="([^"]*\/auth\/v1\/verify[^"]*)"/)?.[1]?.replaceAll('&amp;', '&');
  expect(original).toBeTruthy();
  // Lose the first real setup acknowledgement after the native create commits.
  // Retrying must reconcile the existing runtime bot, never manufacture UI success.
  await page.route('**/api/bot/setup', async route => {
    await expect(page.getByText('Setting up your private bot…',{exact:true})).toBeVisible();
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await route.fulfill({status:503,json:{state:'retry'}});
  }, {times:1});
  await page.goto(original!, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/onboarding(?:\?|$)/, { timeout: 90_000 });
  await expect(page.getByRole('button', {name:'Retry bot setup',exact:true})).toBeVisible({timeout:45_000});
  await page.getByRole('button', {name:'Retry bot setup',exact:true}).click();
  await expect(page.getByText('Your Bubaly Bot is ready.', { exact: true })).toBeVisible({ timeout: 45_000 });
  console.log(info.project.name, 'confirmed account and ready native bot');
  const first = await page.request.get('/api/bot/studio').then(r => r.json());
  expect(first.runtimeBotId).toBeTruthy();
  await page.getByRole('link', { name: 'Open Bot Studio', exact: true }).click();
  await page.getByLabel('Bot name', { exact: true }).fill(`Pip ${info.project.name}`);
  await page.getByRole('button', { name: 'Save appearance', exact: true }).click();
  await expect(page.getByText('Appearance saved for your personal bot.', { exact: true })).toBeVisible();
  const saved = await page.request.get('/api/bot/studio').then(r => r.json());
  expect(saved.runtimeBotId).toBe(first.runtimeBotId);
  expect(saved.revision).not.toEqual(first.revision);
  await page.reload({waitUntil:'domcontentloaded'});
  await expect(page.getByLabel('Bot name', { exact: true })).toHaveValue(`Pip ${info.project.name}`);
  const reopened = await page.request.get('/api/bot/studio').then(r => r.json());
  expect(reopened.runtimeBotId).toBe(saved.runtimeBotId);
  expect(reopened.revision).toEqual(saved.revision);
  console.log(info.project.name, 'Studio saved and reopened with same bot and revision');
  const [account] = await fixture.sql(15, 'select id from auth.users where email=$1', [email]);
  const bound = await fixture.sql(18, `select runtime_bot_id from bubaly_runtime.personal_binding where app_account_id=$1::uuid and phase='bound'`, [account.id]);
  expect(bound).toEqual([{ runtime_bot_id: first.runtimeBotId }]);
  expect((await fixture.sql(18,'select count(*)::int as count from bots b join bubaly_runtime.personal_binding p on b."userId"=p.runtime_user_id where p.app_account_id=$1::uuid',[account.id]))[0].count).toBe(1);
  await expect.poll(async()=> {
    const skip=page.getByRole('button',{name:'Skip for now',exact:true});
    if(await skip.isVisible()) await skip.click();
    return new URL(page.url()).pathname;
  },{timeout:45_000}).toBe('/onboarding');
  await expect(page.locator('#onboarding-step-title')).toBeVisible({timeout:30_000});
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  // Calendar, household details, invitations, and PIN remain optional.
  for (let i=0;i<4;i++) await page.getByRole('button', { name: /Skip/ }).last().click();
  await expect.poll(async()=> (await fixture.sql(15, 'select family_id from family_members where user_id=$1 and is_active', [account.id])).length, {timeout:45_000}).toBe(1);
  const [member] = await fixture.sql(15, 'select family_id from family_members where user_id=$1 and is_active', [account.id]);
  await fixture.sql(15, `insert into grocery_lists(family_id,name,created_by) values($1,'Groceries',$2)`, [member.family_id,account.id]);
  console.log(info.project.name, 'normal household setup completed');
  await fixture.control('allow-family', {familyId:member.family_id});
  await page.goto('/dashboard', {waitUntil:'domcontentloaded'});
  await expect(page.getByRole('textbox', {name:'How can I help your family?'})).toBeVisible({timeout:90_000});
  await fixture.control('hold-dispatch');
  await expect.poll(async()=> {
    const input=page.getByRole('textbox', {name:'How can I help your family?'});
    await input.fill('');
    await input.fill('Add two cartons of oat milk to the grocery list for Saturday');
    return page.getByRole('button', {name:'Ask Bubaly',exact:true}).isEnabled();
  },{timeout:45_000}).toBe(true);
  const received = page.waitForResponse(r=>new URL(r.url()).pathname==='/api/ai/requests' && r.request().method()==='POST', {timeout:60_000});
  await page.getByRole('button', {name:'Ask Bubaly',exact:true}).click();
  const accepted=await received;
  expect(accepted.status()).toBe(202);
  console.log(info.project.name, 'real Ask request accepted');
  const firstTask=await accepted.json();
  const body=accepted.request().postDataJSON();
  const key=accepted.request().headers()['idempotency-key'];
  expect(key).toBeTruthy();
  await expect.poll(async()=> (await request.get('http://127.0.0.1:15470/ready').then(r=>r.json())).dispatchObserved,{timeout:60_000}).toBe(true);
  const retry=async()=> {
    const r=await page.request.post('/api/ai/requests',{data:body,headers:{'idempotency-key':key}});
    expect(r.status()).toBe(200);expect(await r.json()).toMatchObject({requestId:firstTask.requestId,runId:firstTask.runId});
  };
  await retry();
  expect((await fixture.sql(18,'select count(*)::int as count from tasks where "botId"=$1',[first.runtimeBotId]))[0].count).toBe(1);
  expect((await fixture.sql(18,'select count(*)::int as count from bubaly_runtime.dispatch where runtime_bot_id=$1',[first.runtimeBotId]))[0].count).toBe(1);
  expect(await fixture.sql(15,'select id from grocery_items where family_id=$1',[member.family_id])).toHaveLength(0);
  console.log(info.project.name, 'in-flight retry retained one native task');
  await fixture.control('release-dispatch');
  await expect.poll(async()=> (await fixture.sql(15,'select state from family_automation_runs where id=$1',[firstTask.runId]))[0]?.state,{timeout:90_000}).toBe('completed');
  const receipts=()=>fixture.sql(18,'select d.task_id,d.receipt_hash,d.terminal_receipt,t.status from bubaly_runtime.dispatch d join tasks t on t.id=d.task_id where d.runtime_bot_id=$1',[first.runtimeBotId]);
  const terminal=await receipts();
  expect(terminal).toHaveLength(1);expect(terminal[0].receipt_hash).toMatch(/^[a-f0-9]{64}$/);expect(terminal[0].status).toBe('completed');
  const effects=()=>fixture.sql(15,'select id,name,quantity,is_checked from grocery_items where family_id=$1',[member.family_id]);
  const effect=await effects();expect(effect).toEqual([{id:terminal[0].terminal_receipt.effect.id,name:'Oat milk',quantity:'2 cartons',is_checked:false}]);
  expect((await fixture.sql(15,`select count(*)::int as count from ai_tool_calls where run_id=$1 and state='succeeded'`,[firstTask.runId]))[0].count).toBe(1);
  await retry();expect(await receipts()).toEqual(terminal);expect(await effects()).toEqual(effect);
  expect((await fixture.sql(18,'select count(*)::int as count from tasks where "botId"=$1',[first.runtimeBotId]))[0].count).toBe(1);
  await expect(page.getByRole('heading',{level:1,name:'Add oat milk to the family grocery list.'})).toBeVisible({timeout:30_000});
  await info.attach('sanitized-result',{body:JSON.stringify({appRevision:process.env.BUBALY_APP_SHA,runtimeRevision:process.env.BUBALY_RUNTIME_SHA,botId:first.runtimeBotId,revision:reopened.revision,taskId:terminal[0].task_id,receiptHash:terminal[0].receipt_hash,effectId:effect[0].id,tasks:1,receipts:1,effects:1}),contentType:'application/json'});
});
