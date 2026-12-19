import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The home asset page (/dashboard/home/assets/[id]) shows each warranty as
// active, expiring or expired against "today". `composeAssetDetail` takes that
// day injected and falls back to the host's UTC date, and the page passed
// nothing, so a warranty's state turned over at Greenwich's midnight: an
// Auckland family saw a warranty that ends today as already expired from noon
// on, and a Los Angeles family saw yesterday's expiry still "expires today"
// until 5 pm. tests/server-midnight-is-not-the-familys-midnight.test.ts names
// the defect's place: "if a caller is passing nothing, the defect is at that
// caller". The page now hands the family's day key.

const loads = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const family = vi.hoisted(() => ({ timezone: 'Pacific/Auckland' as string | null }));

vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => ({}) }));
vi.mock('@/lib/supabase/auth', () => ({
  requirePlanLevel: async () => ({ active: { familyId: 'fam-1', family: { timezone: family.timezone } } }),
}));
vi.mock('@/lib/home/asset-detail', async (original) => ({
  ...(await original<typeof import('@/lib/home/asset-detail')>()),
  loadAssetDetail: async (_client: unknown, args: Record<string, unknown>) => {
    loads.push(args);
    return { status: 'not_found' };
  },
}));
vi.mock('@/components/app/app-not-found', () => ({ AppNotFound: () => null }));

const { default: AssetDetailPage } = await import('@/app/(app)/dashboard/home/assets/[id]/page');
const open = () => AssetDetailPage({ params: Promise.resolve({ id: 'asset-1' }) });

beforeEach(() => {
  loads.length = 0;
  family.timezone = 'Pacific/Auckland';
  vi.useFakeTimers({ toFake: ['Date'] });
  // 13:00 UTC on Friday 26 June is 01:00 on Saturday 27 June in Auckland.
  vi.setSystemTime(new Date('2026-06-26T13:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('the asset page reads warranties on the family\'s day', () => {
  it('hands the family\'s day to the asset read, not the server\'s', async () => {
    await open();
    expect(loads).toEqual([{ familyId: 'fam-1', assetId: 'asset-1', today: '2026-06-27' }]);
  });

  it('leaves the fallback to the helper when the family has no zone (control)', async () => {
    family.timezone = null;
    await open();
    expect(loads).toHaveLength(1);
    expect(loads[0].today).toBeUndefined();
  });
});
