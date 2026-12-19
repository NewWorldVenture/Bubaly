// saveGuestPassConfigAction (app/(app)/admin/marketing/referrals/actions.ts),
// called as every kind of caller, and the guest pass terms page.
//
// THE POLICY. A guest pass is real free time for a new family, and the pass
// count is how many of them each family may hand out. Both are a site-wide
// marketing setting in marketing_settings (key `guest_passes`), not family
// data: setGuestPassConfig is "admin only — the caller must be gated"
// (lib/referrals/guest-passes.ts), and the action gates with
// requireMarketingAdmin (lib/marketing/admin.ts), which throws for anyone but a
// super admin who has passed two-step. A number out of bounds is refused, never
// clamped, so an admin's typo cannot quietly become a different promotion.
//
// WHAT IS ASSERTED: the super admin's save writes exactly the new config and
// one audit row holding both the previous and next settings; out-of-range
// input is refused with nothing written; every other caller is refused with the
// gate's status and every table is unchanged. And the public terms page reads
// no database setting (it is cached; the numbers can change) and links /terms.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newAdminWorld, REFUSED_CALLERS, signInAs, snapshot, SUPER_ADMIN } from './helpers/admin-callers';
import type { InMemorySupabase } from './helpers/in-memory-supabase';

const h = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/supabase/server', async (importOriginal) =>
  (await import('./helpers/admin-callers')).supabaseServerModule(await importOriginal()));
vi.mock('next/cache', () => ({ revalidatePath: h.revalidatePath, revalidateTag: vi.fn() }));

const { saveGuestPassConfigAction } = await import('@/app/(app)/admin/marketing/referrals/actions');

const ID = 'ACTION-GUEST-PASSES';
const PREVIOUS = { enabled: false, passesPerFamily: 3, trialDays: 3 };
let db: InMemorySupabase;

const form = (fields: Partial<Record<'enabled' | 'passesPerFamily' | 'trialDays', string>> = {}) => {
  const fd = new FormData();
  const values = { enabled: 'on', passesPerFamily: '5', trialDays: '7', ...fields };
  for (const [key, value] of Object.entries(values)) if (value !== undefined) fd.set(key, value);
  return fd;
};

beforeEach(() => {
  h.revalidatePath.mockReset();
  db = newAdminWorld();
  db.seed('marketing_settings', [{ key: 'guest_passes', value: PREVIOUS, updated_by: null }]);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe(`${ID} saveGuestPassConfigAction`, () => {
  it(`${ID} a super admin sets the passes, and the audit row holds both sides`, async () => {
    signInAs({ kind: 'super_admin' });
    await saveGuestPassConfigAction(form());
    const next = { enabled: true, passesPerFamily: 5, trialDays: 7 };
    expect(db.table('marketing_settings')).toEqual([
      expect.objectContaining({ key: 'guest_passes', value: next, updated_by: SUPER_ADMIN.id }),
    ]);
    expect(db.table('marketing_audit_logs')).toEqual([expect.objectContaining({
      actor_id: SUPER_ADMIN.id, actor_email: SUPER_ADMIN.email, action: 'update', resource: 'guest_passes',
      metadata: { previous: PREVIOUS, next },
    })]);
    expect(h.revalidatePath).toHaveBeenCalledWith('/admin/marketing/referrals');
  });

  it(`${ID} an unticked box switches the program off and keeps the numbers`, async () => {
    signInAs({ kind: 'super_admin' });
    const fd = form();
    fd.delete('enabled');
    await saveGuestPassConfigAction(fd);
    expect(db.table('marketing_settings')).toEqual([
      expect.objectContaining({ key: 'guest_passes', value: { enabled: false, passesPerFamily: 5, trialDays: 7 } }),
    ]);
  });

  it(`${ID} the edges of each range are accepted`, async () => {
    signInAs({ kind: 'super_admin' });
    await saveGuestPassConfigAction(form({ passesPerFamily: '0', trialDays: '30' }));
    await saveGuestPassConfigAction(form({ passesPerFamily: '20', trialDays: '1' }));
    expect(db.table('marketing_settings')).toEqual([
      expect.objectContaining({ key: 'guest_passes', value: { enabled: true, passesPerFamily: 20, trialDays: 1 } }),
    ]);
  });

  it.each([
    ['too many passes', { passesPerFamily: '21' }],
    ['negative passes', { passesPerFamily: '-1' }],
    ['fractional passes', { passesPerFamily: '2.5' }],
    ['blank passes', { passesPerFamily: '' }],
    ['zero trial days', { trialDays: '0' }],
    ['too many trial days', { trialDays: '31' }],
    ['fractional trial days', { trialDays: '1.5' }],
    ['words for trial days', { trialDays: 'three' }],
  ])(`${ID} %s is refused, not clamped, and nothing is written`, async (_label, fields) => {
    signInAs({ kind: 'super_admin' });
    const before = snapshot(db);
    await expect(saveGuestPassConfigAction(form(fields))).rejects.toMatchObject({ digest: 'ACTION_REFUSED:invalid' });
    expect(snapshot(db)).toEqual(before);
    expect(h.revalidatePath).not.toHaveBeenCalled();
  });

  it.each(REFUSED_CALLERS)(`${ID} $label is refused and nothing is written`, async ({ caller, status }) => {
    signInAs(caller);
    const before = snapshot(db);
    await expect(saveGuestPassConfigAction(form())).rejects.toMatchObject({ name: 'MarketingAuthError', status });
    expect(snapshot(db)).toEqual(before);
    expect(h.revalidatePath).not.toHaveBeenCalled();
  });
});

describe(`${ID} the guest pass terms page`, () => {
  const source = readFileSync(join(__dirname, '..', 'app/(marketing)/terms/guest-passes/page.tsx'), 'utf8');
  const code = source.split('\n').filter((line) => !line.trimStart().startsWith('//')).join('\n');

  it(`${ID} reads no database setting, so a cached page never states a stale number`, () => {
    expect(code).not.toMatch(/@\/lib\/supabase|createServiceClient|createServer\(|\.from\(|\.rpc\(/);
    expect(code).not.toMatch(/@\/lib\/referrals|getGuestPass|GuestPassConfig|DEFAULT_GUEST_PASS_CONFIG/);
    expect(code).not.toMatch(/export const (dynamic|revalidate)/);
  });

  it(`${ID} links the main Terms of Service it adds to`, () => {
    expect(code).toContain('href="/terms"');
    expect(code).toContain('path="/terms/guest-passes"');
    expect(code).toContain("LEGAL_REVISED['/terms/guest-passes']");
  });

  it(`${ID} every string in its body is a catalogue key`, () => {
    const bodies = [...code.matchAll(/^\s+'([^']+)',$/gm)].map((m) => m[1]);
    expect(bodies.length).toBeGreaterThan(10);
    expect(bodies.filter((b) => !/^guestPassTerms\.[A-Za-z0-9]+$/.test(b))).toEqual([]);
  });
});
