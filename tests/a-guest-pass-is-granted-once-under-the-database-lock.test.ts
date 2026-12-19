import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The guest pass is free product: the migration is what keeps it to one per
// family, one per account, and within the sharer's allowance. These checks pin
// the parts of it a later edit could quietly loosen — the client write paths,
// the definer function's search path and grants, the lock taken before the
// count, the bounds on the settings, and the reasons the app knows how to read.
const raw = readFileSync('supabase/migrations/20261218161000_guest_passes.sql', 'utf8');
const sql = raw.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n');
const core = readFileSync('lib/referrals/guest-passes-core.ts', 'utf8');

const fnStart = sql.indexOf('create or replace function public.redeem_guest_pass(');
const fnBody = sql.slice(fnStart, sql.indexOf('$fn$;', fnStart));

describe('guest_pass_redemptions table', () => {
  it('exists with row level security on', () => {
    expect(sql).toContain('create table if not exists public.guest_pass_redemptions');
    expect(sql).toContain('alter table public.guest_pass_redemptions enable row level security');
  });

  it('is one pass per family and one per referral', () => {
    expect(sql).toMatch(/referral_id\s+uuid unique references public\.referrals\(id\)/);
    expect(sql).toMatch(/referred_family_id\s+uuid unique references public\.families\(id\)/);
    expect(sql).toMatch(/trial_days\s+integer not null check \(trial_days between 1 and 30\)/);
  });

  it('has a family-scoped read policy and no client write policy', () => {
    expect(sql).toMatch(/create policy guest_pass_redemptions_select on public\.guest_pass_redemptions\s+for select to authenticated/);
    expect(sql).not.toMatch(/create policy \w+ on public\.guest_pass_redemptions\s+for (insert|update|delete|all)/);
    const policies = [...sql.matchAll(/create policy (\w+) on public\.guest_pass_redemptions\s+for (\w+)/g)].map((m) => m[2]);
    expect(policies).toEqual(['select']);
  });

  it('grants clients no write, and anon nothing at all', () => {
    expect(sql).toContain('revoke insert, update, delete, truncate on table public.guest_pass_redemptions from public, anon, authenticated');
    expect(sql).toContain('revoke all on table public.guest_pass_redemptions from anon');
    const grants = [...sql.matchAll(/grant ([\w, ]+) on table public\.guest_pass_redemptions to ([\w, ]+);/g)];
    for (const [, privileges, roles] of grants) {
      if (/\b(anon|authenticated|public)\b/.test(roles)) {
        expect(privileges.trim(), roles).toBe('select');
        expect(roles).not.toMatch(/\banon\b|\bpublic\b/);
      }
    }
  });
});

describe('redeem_guest_pass', () => {
  it('is a definer function with an empty search path', () => {
    expect(fnStart).toBeGreaterThan(-1);
    const header = fnBody.slice(0, fnBody.indexOf('$fn$'));
    expect(header).toContain('returns jsonb');
    expect(header).toContain('security definer');
    expect(header).toContain("set search_path = ''");
  });

  it('can be run by the service role only', () => {
    const signature = 'public.redeem_guest_pass(uuid, uuid, integer, integer)';
    expect(sql).toContain(`revoke all on function ${signature} from public, anon, authenticated;`);
    const grants = [...sql.matchAll(/grant execute on function public\.redeem_guest_pass\([^)]*\) to ([\w, ]+);/g)].map((m) => m[1].trim());
    expect(grants).toEqual(['service_role']);
  });

  it('takes the per-sharer advisory lock before it counts or checks anything that the lock guards', () => {
    const lock = fnBody.indexOf('pg_advisory_xact_lock(');
    expect(lock).toBeGreaterThan(-1);
    expect(fnBody).toContain("hashtextextended('guest_pass:' || v_ref.referrer_family_id::text, 0)");
    const count = fnBody.indexOf('select count(*) into v_used');
    const alreadyUsed = fnBody.indexOf("'already_used'");
    const accountUsed = fnBody.indexOf("'account_already_used'");
    const insert = fnBody.indexOf('insert into public.guest_pass_redemptions');
    for (const later of [count, alreadyUsed, accountUsed, insert]) {
      expect(later).toBeGreaterThan(lock);
    }
    expect(insert).toBeGreaterThan(count);
    // A transaction-scoped lock, so it can never be left held.
    expect(fnBody).not.toMatch(/pg_advisory_lock\(|pg_advisory_unlock/);
  });

  it('bounds the settings it is handed: trial 1..30 days, pass count 0..20', () => {
    expect(fnBody).toMatch(/p_passes_per_family is null or p_passes_per_family < 0 or p_passes_per_family > 20/);
    expect(fnBody).toMatch(/p_trial_days is null or p_trial_days < 1 or p_trial_days > 30/);
  });

  it('adds the days to the trial the family has, counted from now at the earliest', () => {
    expect(fnBody).toContain('greatest(v_family.trial_ends_at, now()) + make_interval(days => p_trial_days)');
  });

  it('answers exactly the refusals the app reads (GuestPassRefusal)', () => {
    const sqlReasons = new Set([...fnBody.matchAll(/'reason',\s*'(\w+)'/g)].map((m) => m[1]));
    const union = core.slice(core.indexOf('export type GuestPassRefusal'), core.indexOf(';', core.indexOf('export type GuestPassRefusal')));
    const tsReasons = new Set([...union.matchAll(/\|\s*'(\w+)'/g)].map((m) => m[1]));
    expect(tsReasons.size).toBeGreaterThan(5);
    // 'failed' is the app's own answer when the database could not be asked.
    tsReasons.delete('failed');
    expect([...sqlReasons].sort()).toEqual([...tsReasons].sort());
  });

  it('changes no existing row except the guest family trial end', () => {
    expect(sql).not.toMatch(/\b(drop table|drop column|delete from|truncate public)\b/i);
    const updates = [...sql.matchAll(/update public\.(\w+) set (\w+)/g)].map((m) => `${m[1]}.${m[2]}`);
    expect(updates).toEqual(['families.trial_ends_at']);
  });
});
