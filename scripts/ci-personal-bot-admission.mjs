// Read-only SQL verification against the existing owned disposable E2E stack.
// Requires the admission migration to have been staged at stack startup and
// signup confirmations enabled on that stack. Does not apply the migration.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { localOrigin, validateInvocation } from './ci-recurring-bill-anchor-fixture.mjs';

const env = process.env;
validateInvocation({ ...env, BUBALY_BILL_STACK_PHASE: 'install' }, process.platform, process.argv.slice(2));
assert.equal(env.BUBALY_PERSONAL_ADMISSION_E2E, '1', 'Disposable admission proof must be opted in');
const origin = localOrigin(env.NEXT_PUBLIC_SUPABASE_URL);
const run = `${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}`;
const marker = env.BUBALY_BILL_STACK_MARKER;
assert.match(marker ?? '', new RegExp(`^${run}:[0-9a-f-]{36}$`));
const receipt = JSON.parse(readFileSync(join(env.RUNNER_TEMP, `bubaly-bill-stack-${run}.json`), 'utf8'));
assert.equal(receipt.run, run);
assert.equal(marker, `${run}:${receipt.nonce}`);
assert.match(receipt.db ?? '', /^[a-f0-9]{64}$/);
const docker = (args, input) => {
  const out = spawnSync('docker', ['--config', join(env.RUNNER_TEMP, `bubaly-bill-docker-${run}`),
    '--host', 'unix:///var/run/docker.sock', ...args], {
    env: { PATH: env.PATH, HOME: env.RUNNER_TEMP }, input, timeout: 15_000, maxBuffer: 512_000, encoding: 'utf8',
  });
  assert.equal(out.status, 0, 'Disposable attestation command failed');
  return out.stdout.trim();
};
const ids = docker(['ps','-aq','--no-trunc','--filter','label=com.supabase.cli.project=bubaly']).split(/\s+/).sort();
assert.deepEqual(ids, receipt.ids, 'Captured stack identities changed');
for (const [port, names] of [['54321',['supabase_kong_bubaly']], ['54324',['supabase_inbucket_bubaly','supabase_mailpit_bubaly']]]) {
  const id = docker(['ps','-q','--no-trunc','--filter',`publish=${port}`]);
  assert.match(id, /^[a-f0-9]{64}$/);
  assert.ok(receipt.ids.includes(id));
  assert.ok(names.includes(docker(['inspect','--format','{{.Name}}',id]).slice(1)), 'Fixture port does not belong to the captured service');
}
const sql = statement => docker(['exec','-i','--user','postgres',receipt.db,'psql','-X','-w','-qAt',
  '--host','/var/run/postgresql','--port','5432','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-f','-'],
`BEGIN READ ONLY;\n${statement}\nCOMMIT;`);
assert.equal(sql('SELECT value FROM bill_e2e_private.marker;'), marker);
assert.equal(sql("SELECT count(*) FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND tgname='capture_bubaly_personal_bot_admission' AND tgenabled='O';"), '1');
const options = { auth: { persistSession: false, autoRefreshToken: false }, global: {
  fetch: (resource, init) => {
    assert.equal(new URL(resource).origin, origin, 'Refuse nonfixture Auth request');
    return fetch(resource, { ...init, redirect: 'error', signal: AbortSignal.timeout(12_000) });
  },
}};
assert.ok(env.NEXT_PUBLIC_SUPABASE_ANON_KEY && env.SUPABASE_SERVICE_ROLE_KEY);
const auth = () => createClient(origin, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, options).auth;
const admin = createClient(origin, env.SUPABASE_SERVICE_ROLE_KEY, options).auth.admin;
const idOk = id => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id);
const check = (result, label) => { assert.ok(!result.error, label); return result.data; };
const observe = id => {
  assert.ok(idOk(id));
  return JSON.parse(sql(`SELECT jsonb_build_object(
    'confirmed', EXISTS (SELECT 1 FROM auth.users WHERE id='${id}' AND email_confirmed_at IS NOT NULL),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('hold',held_for_child_setup,'stamp',first_observed_at))
    FROM bubaly_bot_private.personal_bot_admissions WHERE account_id='${id}'), '[]'::jsonb));`));
};
const password = randomBytes(32).toString('base64url') + 'aA0!';
const email = `admission-${randomUUID()}@example.test`;
const invitedEmail = `admission-invite-${randomUUID()}@example.test`;
const kidEmail = `admission-${randomUUID()}@kids.bubaly.app`;
const created = [];
const mailbox = async path => {
  const target = new URL(path, 'http://127.0.0.1:54324');
  assert.equal(target.origin, 'http://127.0.0.1:54324');
  const response = await fetch(target, { redirect: 'error', signal: AbortSignal.timeout(5_000) });
  assert.ok(response.ok, 'Disposable Mailpit request failed');
  const body = await response.text();
  assert.ok(body.length < 262_144, 'Disposable Mailpit response too large');
  return JSON.parse(body);
};
const owned = (message, recipient) => message?.To?.length === 1 && message.To[0].Address === recipient;
async function confirmationToken(recipient, type) {
  const end = Date.now() + 30_000;
  const seen = new Set();
  do {
    const summaries = (await mailbox('/api/v1/search?' + new URLSearchParams({ query: 'to:' + recipient, limit: '5' }))).messages;
    assert.ok(Array.isArray(summaries));
    for (const summary of summaries.slice(0, 5)) {
      if (!owned(summary, recipient) || seen.has(summary.ID)) continue;
      assert.match(summary.ID, /^[A-Za-z0-9_-]{1,128}$/);
      seen.add(summary.ID);
      const msg = await mailbox('/api/v1/message/' + summary.ID);
      assert.ok(owned(msg, recipient), 'Mailbox message not addressed only to this fixture');
      const text = [msg.Text, msg.HTML].filter(v => typeof v === 'string').join('\n').replace(/&(?:amp|#38|#x26);/gi, '&');
      const tokens = new Set();
      for (const value of text.match(/https?:\/\/[^\s<>"')]+/g) ?? []) {
        let link;
        try { link = new URL(value); } catch { continue; }
        if (link.origin === origin && link.pathname === '/auth/v1/verify' && !link.username && !link.password &&
          !link.hash && link.searchParams.getAll('type').length === 1 && link.searchParams.get('type') === type &&
          link.searchParams.getAll('token').length === 1 && /^[A-Za-z0-9_-]{8,192}$/.test(link.searchParams.get('token') ?? '')) {
          tokens.add(link.searchParams.get('token'));
        }
      }
      assert.ok(tokens.size <= 1, 'Ambiguous signup verification');
      if (tokens.size === 1) return [...tokens][0];
    }
    await new Promise(resolve => setTimeout(resolve, 400));
  } while (Date.now() < end);
  throw new Error('No signup confirmation delivered to the owned disposable mailbox');
}
let failure;
try {
  const user = check(await auth().signUp({ email, password }), 'GoTrue signup failed').user;
  assert.ok(idOk(user?.id) && user.email === email);
  created.push(user.id);
  assert.deepEqual(observe(user.id), { confirmed: false, rows: [] }, 'Require real pending signup; local email confirmation must be enabled');
  const verified = check(await auth().verifyOtp({ token_hash: await confirmationToken(email, 'signup'), type: 'signup' }), 'GoTrue signup confirmation failed');
  assert.equal(verified.user?.id === user.id, true);
  assert.ok(verified.session, 'GoTrue confirmation must issue a session');
  const initial = observe(user.id);
  assert.equal(initial.confirmed, true);
  assert.equal(initial.rows.length, 1);
  assert.equal(initial.rows[0].hold, false);
  assert.ok(initial.rows[0].stamp);
  assert.equal(check(await auth().signInWithPassword({ email, password }), 'Normal login failed').user?.id === user.id, true);
  assert.deepEqual(observe(user.id), initial, 'Repeated login cannot duplicate or replace the admission');
  const invite = check(await admin.inviteUserByEmail(invitedEmail), 'GoTrue fixture invitation failed').user;
  assert.ok(idOk(invite?.id) && invite.email === invitedEmail);
  created.push(invite.id);
  assert.deepEqual(observe(invite.id), { confirmed: false, rows: [] }, 'Unaccepted invitation must not be admitted');
  const invited = check(await auth().verifyOtp({ token_hash: await confirmationToken(invitedEmail, 'invite'), type: 'invite' }), 'GoTrue fixture invitation confirmation failed');
  assert.equal(invited.user?.id === invite.id, true);
  assert.ok(invited.session);
  assert.deepEqual(observe(invite.id).rows.map(row => row.hold), [false], 'Accepted invite gets one admission');
  const kid = check(await admin.createUser({ email: kidEmail, password, email_confirm: true,
    app_metadata: { bubaly_kid_login: true } }), 'Synthetic held-account creation failed').user;
  assert.ok(idOk(kid?.id) && kid.email === kidEmail);
  created.push(kid.id);
  assert.deepEqual(observe(kid.id).rows.map(row => row.hold), [true], 'Preconfirmed child must not be released');
  check(await admin.deleteUser(kid.id), 'Synthetic child rollback cleanup failed');
  created.pop();
  assert.deepEqual(observe(kid.id), { confirmed: false, rows: [] }, 'Deleted synthetic child must leave no admission');
} catch (error) {
  failure = error;
} finally {
  for (const id of created) {
    try { check(await admin.deleteUser(id), 'Fixture-only cleanup failed'); }
    catch (error) { failure ??= error; }
  }
}
if (failure) throw failure;
console.log('PASS real GoTrue signup confirmation, accepted invite and repeat login; preconfirmed child held and rollback candidate removed');
