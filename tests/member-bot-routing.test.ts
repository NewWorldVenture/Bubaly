import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};

/** A small in-memory stand-in for the query builder calls this module makes. */
function query(table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  let patch: Row | null = null;
  let upserted: Row | null = null;
  let conflict: string[] = [];
  const rows = () => (tables[table] ??= []);
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => { filters.push(row => row[column] === value); return builder; },
    in: (column: string, values: unknown[]) => { filters.push(row => values.includes(row[column])); return builder; },
    ilike: (column: string, pattern: string) => {
      const exact = pattern.replace(/\\(.)/g, '$1').toLowerCase();
      filters.push(row => String(row[column]).toLowerCase() === exact);
      return builder;
    },
    limit: () => builder,
    order: () => builder,
    update: (value: Row) => { patch = value; return builder; },
    upsert: (value: Row, options?: { onConflict?: string }) => {
      upserted = value;
      conflict = (options?.onConflict ?? '').split(',').filter(Boolean);
      return builder;
    },
    then(resolve: (value: { data: unknown; error: null }) => void) {
      const incoming: Row | null = upserted;
      if (incoming) {
        // Postgres treats nulls as distinct, so a key with a null never conflicts.
        const keyed = conflict.length > 0 && conflict.every(column => incoming[column] != null);
        const duplicate = keyed && rows().some(row => conflict.every(column => row[column] === incoming[column]));
        if (duplicate) return resolve({ data: [], error: null });
        const id = `${table}-${rows().length + 1}`;
        rows().push({ id, ...incoming });
        return resolve({ data: [{ id }], error: null });
      }
      const matched = rows().filter(row => filters.every(test => test(row)));
      if (patch) for (const row of matched) Object.assign(row, patch);
      resolve({ data: matched, error: null });
    },
  };
  return builder;
}
const admin = { from: (table: string) => query(table) } as never;

import { routeMemberBotMessage } from '@/lib/contact-center/member-bots';

const identity = (row: Row) => ({
  id: 'identity-1', family_id: 'family-1', member_id: 'member-1', kind: 'email',
  address: 'smith+dan@bubaly.com', provider: 'bubaly-mail', provider_ref: null, status: 'provisioning', ...row,
});
const email = (to: string, providerRef = 'm-1') =>
  routeMemberBotMessage(admin, { channel: 'email', to, from: 'coach@example.com', subject: 'Practice', body: 'Moved to 5pm', providerRef });

beforeEach(() => { for (const key of Object.keys(tables)) delete tables[key]; });

describe("mail to a member's bot", () => {
  it('leaves family addresses to the family routing', async () => {
    expect(await email('smith@bubaly.com')).toEqual({ kind: 'none' });
  });

  it("files into that member's private inbox and confirms the address on first delivery", async () => {
    tables.member_bot_identities = [identity({})];
    const routed = await email('Dan <Smith+Dan@bubaly.com>');
    expect(routed).toMatchObject({ kind: 'filed', memberId: 'member-1', familyId: 'family-1', inserted: true });
    expect(tables.member_bot_inbox).toHaveLength(1);
    expect(tables.member_bot_inbox[0]).toMatchObject({ member_id: 'member-1', to_addr: 'smith+dan@bubaly.com', subject: 'Practice' });
    expect(tables.member_bot_identities[0]).toMatchObject({ status: 'active' });
    expect(tables.member_bot_identities[0].confirmed_at).toBeTruthy();
    expect(tables.family_inbox_messages).toBeUndefined();
  });

  it('files a redelivered message once', async () => {
    tables.member_bot_identities = [identity({ status: 'active', provider_ref: 'x', confirmed_at: 'then' })];
    await email('smith+dan@bubaly.com', 'same');
    const again = await email('smith+dan@bubaly.com', 'same');
    expect(again).toMatchObject({ kind: 'filed', inserted: false });
    expect(tables.member_bot_inbox).toHaveLength(1);
  });

  it('drops an unknown or demo member address instead of giving it to the family', async () => {
    expect(await email('smith+nobody@bubaly.com')).toEqual({ kind: 'dropped', reason: 'unknown_member_address' });
    tables.member_bot_identities = [identity({ status: 'demo', provider: 'demo' })];
    expect(await email('smith+dan@bubaly.com')).toEqual({ kind: 'dropped', reason: 'demo' });
    expect(tables.member_bot_inbox).toBeUndefined();
  });

  it('never routes a released address', async () => {
    tables.member_bot_identities = [identity({ status: 'released' })];
    expect(await email('smith+dan@bubaly.com')).toEqual({ kind: 'dropped', reason: 'unknown_member_address' });
  });
});

describe('reporting up to the Chief of Staff', () => {
  it("reports who wrote to which member's bot, and never what they said", async () => {
    tables.member_bot_identities = [identity({ status: 'active', provider_ref: 'x', confirmed_at: 'then' })];
    await email('smith+dan@bubaly.com');
    expect(tables.chief_of_staff_reports).toHaveLength(1);
    const report = tables.chief_of_staff_reports[0];
    expect(report).toMatchObject({
      family_id: 'family-1', member_id: 'member-1', inbox_id: tables.member_bot_inbox[0].id,
      channel: 'email', from_addr: 'coach@example.com',
    });
    expect(report).not.toHaveProperty('subject');
    expect(report).not.toHaveProperty('body');
  });

  it('reports a redelivered message once', async () => {
    tables.member_bot_identities = [identity({ status: 'active', provider_ref: 'x', confirmed_at: 'then' })];
    await email('smith+dan@bubaly.com', 'same');
    await email('smith+dan@bubaly.com', 'same');
    expect(tables.chief_of_staff_reports).toHaveLength(1);
  });

  it('files a report that an earlier delivery lost', async () => {
    tables.member_bot_identities = [identity({ status: 'active', provider_ref: 'x', confirmed_at: 'then' })];
    await email('smith+dan@bubaly.com', 'same');
    tables.chief_of_staff_reports = [];
    await email('smith+dan@bubaly.com', 'same');
    expect(tables.member_bot_inbox).toHaveLength(1);
    expect(tables.chief_of_staff_reports).toHaveLength(1);
    expect(tables.chief_of_staff_reports[0].inbox_id).toBe(tables.member_bot_inbox[0].id);
  });

  it('reports nothing for mail that reached no member bot', async () => {
    await email('smith+nobody@bubaly.com');
    expect(tables.chief_of_staff_reports).toBeUndefined();
  });
});

describe("texts to a member's bot", () => {
  it('are not looked up at all while no phone provider is set up', async () => {
    tables.member_bot_identities = [identity({ kind: 'phone', address: '+12015550123', status: 'active' })];
    const routed = await routeMemberBotMessage(admin, { channel: 'sms', to: '+12015550123', from: '+15555550100', body: 'hi', providerRef: 'SM1' });
    expect(routed).toEqual({ kind: 'none' });
  });
});
