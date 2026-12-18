import { test, expect } from '@playwright/test';
import { randomBytes, randomUUID } from 'node:crypto';
import { runtimeFixture } from './helpers/bubaly-runtime-fixture';

// The real GoTrue admin DELETE used by the app's account rollback flow, not
// merely a superuser DELETE. Private fixture service credentials never enter a page.
test('account and family erasure cascade bot records without erasing another member', async ({ browserName }, info) => {
  const { admin, sql } = runtimeFixture();
  const users: string[] = [];
  const families: string[] = [];
  try {
    for (let i = 0; i < 2; i++) {
      const created = await admin.auth.admin.createUser({ email: `bbi-erasure-${randomUUID()}@synthetic.test`,
        password: randomBytes(24).toString('base64url') + 'Aa1!', email_confirm: true });
      expect(created.error).toBeNull();
      expect(created.data.user?.id).toBeTruthy();
      users.push(created.data.user!.id);
    }
    const [actor, survivor] = users;
    for (let i = 0; i < 2; i++) {
      const id = randomUUID(); families.push(id);
      const result = await admin.from('families').insert({ id, name: 'Synthetic erasure fixture', created_by: survivor });
      expect(result.error).toBeNull();
    }
    const [family, outside] = families;
    const member = await admin.from('family_members').upsert({ family_id: family, user_id: actor,
      role: 'parent', display_name: 'Synthetic departing member', is_active: true }, { onConflict: 'family_id,user_id' });
    expect(member.error).toBeNull();
    const actorKey = `erasure:${randomUUID()}`;
    const survivorKey = `erasure:${randomUUID()}`;
    const outsideKey = `erasure:${randomUUID()}`;
    const operations = await admin.from('bubaly_runtime_operations').insert([
      { operation_key: actorKey, family_id: family, actor_user_id: actor },
      { operation_key: survivorKey, family_id: family, actor_user_id: survivor },
      { operation_key: outsideKey, family_id: outside, actor_user_id: survivor },
    ].map(row => ({ ...row, run_id: randomUUID(), step_id: randomUUID(), operation: {}, operation_hash: 'a'.repeat(64) })));
    expect(operations.error).toBeNull();

    const removed = await admin.auth.admin.deleteUser(actor);
    expect(removed.error).toBeNull();
    expect(await sql(15, 'select id from auth.users where id=$1', [actor])).toHaveLength(0);
    expect(await sql(15, 'select account_id from bubaly_bot_private.personal_bot_admissions where account_id=$1', [actor])).toHaveLength(0);
    expect(await sql(15, 'select operation_key from bubaly_runtime_operations where actor_user_id=$1', [actor])).toHaveLength(0);
    expect(await sql(15, 'select operation_key from bubaly_runtime_operations where operation_key=$1', [survivorKey])).toHaveLength(1);
    expect(await sql(15, 'select id from families where id=$1', [family])).toHaveLength(1);
    expect(await sql(15, 'select id from family_members where family_id=$1 and user_id=$2', [family, survivor])).toHaveLength(1);

    const erased = await admin.from('families').delete().eq('id', family).select('id');
    expect(erased.error).toBeNull(); expect(erased.data).toHaveLength(1);
    expect(await sql(15, 'select operation_key from bubaly_runtime_operations where family_id=$1', [family])).toHaveLength(0);
    expect(await sql(15, 'select operation_key from bubaly_runtime_operations where operation_key=$1', [outsideKey])).toHaveLength(1);
    expect(await sql(15, 'select id from auth.users where id=$1', [survivor])).toHaveLength(1);
    expect(await sql(15, 'select account_id from bubaly_bot_private.personal_bot_admissions where account_id=$1', [survivor])).toHaveLength(1);
    await info.attach('sanitized-erasure-result', { body: JSON.stringify({ appRevision: process.env.BUBALY_APP_SHA,
      browser: browserName, accountDeletion: 'passed', familyDeletion: 'passed', otherMemberAndFamilyPreserved: true,
      operationRowsErased: true, survivingAccountAdmissionPreserved: true }), contentType: 'application/json' });
  } finally {
    for (const id of families) {
      const result = await admin.from('families').delete().eq('id', id);
      expect(result.error).toBeNull();
    }
    for (const id of users) {
      if ((await sql(15, 'select id from auth.users where id=$1', [id])).length) {
        expect((await admin.auth.admin.deleteUser(id)).error).toBeNull();
      }
    }
  }
});
