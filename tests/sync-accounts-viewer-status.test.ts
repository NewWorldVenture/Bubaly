import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import en from '@/lib/i18n/messages/en-US.json';

type AccountFixture = {
  user_id: string; family_id: string; provider: string; sync_status: string;
  sync_direction: string; last_synced_at: string | null; external_id: string;
};
const state = vi.hoisted(() => ({
  rows: [] as AccountFixture[],
  error: false,
  filters: [] as Array<[keyof AccountFixture, string]>,
  fields: '',
}));
const format = vi.hoisted(() => vi.fn(() => 'Dec 12 fixture local time'));

vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => ({
    active: { familyId: 'family-one', family: { timezone: 'America/New_York' } },
    user: { id: 'viewer' },
  }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createServer: async () => ({
    from: (table: string) => {
      expect(table).toBe('sync_accounts');
      const query = {
        select(fields: string) { state.fields = fields; return query; },
        eq(field: keyof AccountFixture, value: string) {
          state.filters.push([field, value]);
          return query;
        },
        then(resolve: (result: unknown) => unknown) {
          return resolve(state.error
            ? { data: null, error: { message: 'synthetic read failure' } }
            : { data: state.rows.filter((r) => state.filters.every(([key, value]) => r[key] === value)), error: null });
        },
      };
      return query;
    },
  }),
}));
vi.mock('@/lib/i18n/server', () => ({
  getTranslations: async () => (key: keyof typeof en) => en[key],
}));
vi.mock('@/lib/utils/format-server', () => ({
  getFormat: async (zone: string) => {
    expect(zone).toBe('America/New_York');
    return { fmtDate: format };
  },
}));

import SyncAccountsPage from '@/app/(app)/dashboard/sync/accounts/page';

function account(overrides: Partial<AccountFixture> = {}): AccountFixture {
  return {
    user_id: 'viewer', family_id: 'family-one', provider: 'google', sync_status: 'pending',
    sync_direction: 'two_way', last_synced_at: null, external_id: 'fixture-private@example.test',
    ...overrides,
  };
}

describe('connected calendar accounts summary', () => {
  beforeEach(() => {
    state.rows = []; state.filters = []; state.error = false; state.fields = '';
    format.mockClear();
  });
  afterEach(() => vi.restoreAllMocks());

  it('uses only the viewer and active family and never selects or renders provider identity', async () => {
    state.rows = [
      account({ user_id: 'other-member', last_synced_at: '2026-12-12T12:00:00Z' }),
      account({ family_id: 'different-family', provider: 'microsoft' }),
    ];
    const html = renderToStaticMarkup(await SyncAccountsPage());
    expect(state.filters).toEqual([['family_id', 'family-one'], ['user_id', 'viewer']]);
    // metadata is read only to leave read-only linked accounts off this page.
    expect(state.fields).toBe('provider, sync_status, sync_direction, last_synced_at, metadata');
    expect(html).not.toContain('fixture-private@example.test');
    expect(html.match(/>Not connected</g)).toHaveLength(3);
    for (const path of ['google', 'microsoft', 'apple']) {
      expect(html).toContain(`href="/dashboard/sync/accounts/${path}"`);
    }
  });

  it('distinguishes a connected account from completion of its first sync', async () => {
    state.rows = [account()];
    const html = renderToStaticMarkup(await SyncAccountsPage());
    expect(html).toContain('>Connected<');
    expect(html).toContain('two-way · Not synced yet');
    expect(format).not.toHaveBeenCalled();
  });

  it('flags attention even with another usable account, without conflating sync settings', async () => {
    state.rows = [
      account({ sync_status: 'error' }),
      account({ sync_status: 'synced', sync_direction: 'import', last_synced_at: '2026-12-12T12:00:00Z' }),
    ];
    const html = renderToStaticMarkup(await SyncAccountsPage());
    expect(html).toContain('Needs attention');
    expect(html).toContain('>Manage ');
    expect(html).not.toContain('Last synced');
  });

  it('describes the stored direction and a verified last-sync timestamp in the family zone', async () => {
    const lastSync = '2026-12-12T12:00:00Z';
    state.rows = [account({ sync_status: 'synced', sync_direction: 'import', last_synced_at: lastSync })];
    const html = renderToStaticMarkup(await SyncAccountsPage());
    expect(html).toContain('Import only · Last synced Dec 12 fixture local time');
    expect(format).toHaveBeenCalledWith(lastSync, 'MMM d, yyyy h:mm a');
  });

  it('shows a recoverable read failure instead of saying no accounts are connected', async () => {
    state.error = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const html = renderToStaticMarkup(await SyncAccountsPage());
    expect(html).toContain('Refresh connected accounts');
    expect(html).not.toContain('>Not connected<');
  });
});
