import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { FAMILY_EMAIL_MIN_PLAN_LEVEL, FULL_ACCESS_LEVEL, planLevel } from '@/lib/constants/plans';
import { POST } from '@/app/api/contact-center/email/route';
import { createInMemorySupabase } from './helpers/in-memory-supabase';

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => state.db }));
vi.mock('@/lib/contact-center/concierge', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/contact-center/concierge')>(),
  runConcierge: vi.fn(async () => ({ intent: 'other', summary: 'Received', reply: 'Received' })),
}));
vi.mock('@/lib/server/email', () => ({ sendEmail: vi.fn() }));
vi.mock('@/lib/guardian/twilio', () => ({ sendSms: vi.fn() }));

type DB = SupabaseClient<Database>;
const FAMILY = 'family-1';
let db: ReturnType<typeof createInMemorySupabase<DB>>;

function seedFamily(plan: string | null, family: Record<string, unknown> = {}) {
  db = createInMemorySupabase<DB>({
    uniques: { family_inbox_messages: [['channel', 'provider_ref']] },
    defaults: { family_inbox_messages: { status: 'new', ai_handled: false } },
  });
  db.seed('families', [{ id: FAMILY, name: 'Test household', timezone: 'UTC', ...family }]);
  db.seed('family_contact_channels', [{ family_id: FAMILY, email_local: 'household', ai_concierge_enabled: false }]);
  if (plan) db.seed('subscriptions', [{ family_id: FAMILY, plan, status: 'active' }]);
  state.db = db;
}

async function deliver() {
  const form = new FormData();
  form.set('to', 'household@bubaly.com');
  form.set('from', 'teacher@school.test');
  form.set('subject', 'Parents evening');
  form.set('text', 'Thursday at 5pm.');
  form.set('Message-Id', 'gate-1');
  return POST(new NextRequest('http://localhost/api/contact-center/email', {
    method: 'POST', headers: { 'x-inbound-secret': 'test-secret' }, body: form,
  }));
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubEnv('CONTACT_CENTER_INBOUND_SECRET', 'test-secret');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

/**
 * The family @bubaly.com address is every family's.
 *
 * It used to be Family+ (and, before 2026-09-13, Family+ on the SCREEN only:
 * onboarding provisioned every tier and the inbound webhook had no check). One
 * plan (owner's rule, 2026-12-18) gives every family everything, so the line is
 * FULL_ACCESS_LEVEL, which every family that is not locked resolves to. A family
 * whose trial ended unpaid is still below it: the lock, not a plan.
 *
 * These pin the three places that must agree, and the constant they agree
 * through.
 */
const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

const PAGE = 'app/(app)/dashboard/contact-center/page.tsx';
const ONBOARDING = 'app/onboarding/actions.ts';
const WEBHOOK = 'app/api/contact-center/email/route.ts';

describe('family email is every family\'s, stated in one place', () => {
  it('sets the entitlement at the full access level every unlocked family has', () => {
    expect(FAMILY_EMAIL_MIN_PLAN_LEVEL).toBe(FULL_ACCESS_LEVEL);
    // The billing slug no longer decides it: an unlocked family on any plan
    // resolves to FULL_ACCESS_LEVEL (tests/entitlement.test.ts).
    expect(planLevel('plus')).toBe(FAMILY_EMAIL_MIN_PLAN_LEVEL);
  });

  it('gates all three surfaces through the shared constant, not a literal', () => {
    for (const file of [PAGE, ONBOARDING, WEBHOOK]) {
      expect(read(file)).toContain('FAMILY_EMAIL_MIN_PLAN_LEVEL');
    }
    expect(read(PAGE)).not.toMatch(/requirePlanLevel\(\s*2\s*\)/);
  });

  it('provisions through the same check, so a locked family gets no new address', () => {
    const source = read(ONBOARDING);
    expect(source).toContain('resolveFamilyPlanLevel');
    expect(source).toMatch(/planLevelForFamily\s*>=\s*FAMILY_EMAIL_MIN_PLAN_LEVEL/);
  });

  it('checks the inbound webhook', () => {
    const source = read(WEBHOOK);
    expect(source).toMatch(/familyPlanLevel\s*<\s*FAMILY_EMAIL_MIN_PLAN_LEVEL/);
    expect(source).toContain("skipped: 'plan'");
  });

  it('answers 503 — never 200 — when the plan itself cannot be read', () => {
    // resolveFamilyPlanLevel throws on a failed subscription read, and an
    // unreadable plan is NOT an unentitled family. A 200 would tell the
    // provider the message was handled, so there would be no retry and no copy
    // of it anywhere.
    const source = read(WEBHOOK);
    const guard = /catch \(error\) \{\s*console\.error\('\[contact-center\] email plan read failed', error\);\s*return new NextResponse\('Contact Center temporarily unavailable', \{ status: 503 \}\);/;
    expect(source).toMatch(guard);
  });

  // ---------------------------------------------------------------------------
  // The cases above read SOURCE. These drive the actual route.
  // ---------------------------------------------------------------------------

  it('files an inbound message for a family with no subscription (grandfathered)', async () => {
    seedFamily(null);

    const response = await deliver();

    expect((await response.json()).skipped).toBeUndefined();
    expect(db.table('family_inbox_messages')).toHaveLength(1);
  });

  it('files it for a family still on the old Family Basic plan', async () => {
    seedFamily('basic');

    const response = await deliver();

    expect((await response.json()).skipped).toBeUndefined();
    expect(db.table('family_inbox_messages')).toHaveLength(1);
  });

  it('files the message for a Family+ household', async () => {
    seedFamily('plus');

    const response = await deliver();
    const body = await response.json();

    expect(body.skipped).toBeUndefined();
    expect(db.table('family_inbox_messages')).toHaveLength(1);
  });

  it('still refuses a family whose trial ended unpaid — the lock is unchanged', async () => {
    seedFamily(null, { trial_ends_at: '2020-01-01T00:00:00.000Z' });

    const response = await deliver();

    expect(await response.json()).toMatchObject({ skipped: 'plan' });
    expect(db.table('family_inbox_messages')).toHaveLength(0);
  });

  it('keeps provisioning unable to fail onboarding', () => {
    // The plan read throws, and it now sits inside the provisioning block. That
    // block must still be wrapped, or a subscription blip turns a completed
    // signup into a retry.
    const source = read(ONBOARDING);
    const block = source.slice(source.indexOf('const planLevelForFamily'));
    const wrapped = source.slice(0, source.indexOf('const planLevelForFamily')).lastIndexOf('try {');
    expect(wrapped).toBeGreaterThan(-1);
    expect(block).toContain("console.error('[onboarding] family email provisioning failed'");
    expect(block.slice(0, block.indexOf('}'))).not.toContain('return');
  });
});
