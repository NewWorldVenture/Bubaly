// components/modules/intelligence-module.tsx — the Intelligence Network
// consent screen at /dashboard/intelligence. Its controls: the error state's
// "Try again", the master "Join the network" switch, one switch per consent
// scope, and the link to the public benchmarks (shown only while they are
// published). Every switch is the module's own Toggle button.
//
// The real IntelligenceModule (and the real ErrorState it renders), driven on
// tests/helpers/module-harness.tsx against the in-memory database. Leaving and
// a contributing scope's switch-off go through the real server action
// (app/(app)/dashboard/intelligence/actions.ts); only its session read and
// server clients are stubbed at the module boundary.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, click, has, nodes, render, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/page-header', async () => ({ PageHeader: (await import('./helpers/module-harness')).ui.PageHeader }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES: messages, translate: tr } = await import('@/lib/i18n/messages');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => tr(messages, key, params) };
});
vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => ({
    user: { id: h.app.userId, email: null },
    active: { familyId: h.app.familyId, role: (h.app as { role?: string }).role ?? 'parent', member: { id: 'member-1' }, family: { timezone: 'UTC' } },
  }),
}));
vi.mock('@/lib/supabase/server', async () => {
  const { clientFor } = await import('./helpers/module-harness');
  return { createServer: async () => clientFor(h), createServiceClient: () => clientFor(h) };
});

const { IntelligenceModule } = await import('@/components/modules/intelligence-module');

const FAMILY = '0f0f0f0f-0000-4000-8000-000000000001';
const JOIN = 'Join the network';
const TIMING = 'Timing patterns';
const BENCHMARKS = 'Gentle benchmarks';
const SUGGESTIONS = 'Crowd-rated suggestions';
const SAVED = 'Preferences saved';
const PRIVATE = 'Currently private — your household’s data isn’t being used, and you don’t receive network insights.';
const CONTRIBUTING = 'You’re contributing anonymized patterns and can see network insights.';
const LOAD_ERROR = 'Could not load intelligence preferences. Refresh and try again.';
const LEFT = 'Left the network. Your data is no longer used and your stored contribution is deleted.';

let db: InMemorySupabase;

const screen = (props: Record<string, unknown> = {}) => render(h.hooks, createElement(IntelligenceModule, props));
const stored = () => db.table('network_consent').find((r) => r.family_id === FAMILY);
const checked = (tree: ReturnType<typeof screen>, name: string) => byName(tree, name).props['aria-checked'];

function seedConsent(row: Record<string, unknown>) {
  db.seed('network_consent', [{
    id: 'consent-1', family_id: FAMILY, consented_by: 'user-1', consented_at: '2026-10-01T00:00:00.000Z', ...row,
  }]);
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ uniques: { network_consent: [['family_id']], network_contributions: [['family_id']], app_settings: [['key']] } });
  h.db = db;
  h.rows = {};
  h.readErrors = {};
  h.refreshes = [];
  h.fault = null;
  h.calls = [];
  h.toasts = { success: [], error: [] };
  Object.assign(h.app, { familyId: FAMILY, userId: 'user-1', role: 'parent' });
  h.app.members = [{ id: 'member-1', user_id: 'user-1', display_name: 'Ada', role: 'parent', is_active: true }];
});

describe('the Intelligence Network consent screen', () => {
  it('CONTROL-BE9F9FA56E82 a failed read shows the error with a Try again button that re-reads and brings the screen back', async () => {
    seedConsent({ enabled: false, scopes: {} });
    h.readErrors.network_consent = 'network down';
    const failed = screen();
    expect(has(failed, LOAD_ERROR)).toBe(true);
    expect(allByName(failed, JOIN)).toEqual([]);

    const retry = byName(failed, 'Try again', 'button');
    await click(retry);
    expect(h.refreshes).toEqual(['network_consent']);

    const back = screen();
    expect(has(back, LOAD_ERROR)).toBe(false);
    expect(has(back, 'Intelligence Network')).toBe(true);
    expect(checked(back, JOIN)).toBe(false);
  });

  it('CONTROL-FDD7A1DC28B3 the Join the network switch joins a household with no consent row yet, and the screen says it is contributing once a contributing scope is on', async () => {
    const before = screen();
    expect(checked(before, JOIN)).toBe(false);
    expect(has(before, PRIVATE)).toBe(true);
    // No scope switches until the household is in.
    expect(allByName(before, BENCHMARKS)).toEqual([]);

    await click(byName(before, JOIN));
    expect(h.toasts).toEqual({ success: [SAVED], error: [] });
    expect(stored()).toMatchObject({ family_id: FAMILY, enabled: true, consented_by: 'user-1' });

    const joined = screen();
    expect(checked(joined, JOIN)).toBe(true);
    for (const scope of [TIMING, BENCHMARKS, SUGGESTIONS]) expect(checked(joined, scope)).toBe(false);
  });

  it('CONTROL-FDD7A1DC28B3 the Join the network switch rejoins from a stored row that is out, keeping its scopes', async () => {
    seedConsent({ enabled: false, scopes: { benchmarks: true } });
    await click(byName(screen(), JOIN));
    expect(stored()).toMatchObject({ enabled: true, scopes: { benchmarks: true } });
    const tree = screen();
    expect(checked(tree, JOIN)).toBe(true);
    expect(checked(tree, BENCHMARKS)).toBe(true);
    expect(has(tree, CONTRIBUTING)).toBe(true);
    expect(has(tree, 'Network insights')).toBe(true);
  });

  it('CONTROL-FDD7A1DC28B3 the Join the network switch, when on, leaves the network: consent off, contribution deleted, scopes hidden', async () => {
    seedConsent({ enabled: true, scopes: { benchmarks: true } });
    db.seed('network_contributions', [{ family_id: FAMILY, cohort_key: 'k', features: {}, metrics: { dinner_habit: 'often' }, scopes: { benchmarks: true } }]);
    const before = screen();
    expect(checked(before, JOIN)).toBe(true);
    expect(has(before, CONTRIBUTING)).toBe(true);

    await click(byName(before, JOIN));
    expect(h.toasts.error).toEqual([]);
    expect(h.toasts.success).toHaveLength(1);
    expect(h.toasts.success[0].startsWith(LEFT)).toBe(true);
    expect(stored()).toMatchObject({ enabled: false });
    expect(db.table('network_contributions')).toEqual([]);

    const after = screen();
    expect(checked(after, JOIN)).toBe(false);
    expect(has(after, PRIVATE)).toBe(true);
    expect(allByName(after, BENCHMARKS)).toEqual([]);
  });

  it('CONTROL-FDD7A1DC28B3 the Join the network switch is read-only for a member who may not consent', () => {
    Object.assign(h.app, { role: 'teen' });
    seedConsent({ enabled: true, scopes: { timing: true } });
    const tree = screen();
    expect(byName(tree, JOIN).props.disabled).toBe(true);
    expect(byName(tree, TIMING).props.disabled).toBe(true);
  });

  it('CONTROL-C8A9930B993B a scope switch turns a scope on, and the screen shows it on', async () => {
    seedConsent({ enabled: true, scopes: { timing: false } });
    const before = screen();
    expect(checked(before, SUGGESTIONS)).toBe(false);
    expect(has(before, PRIVATE)).toBe(true);

    await click(byName(before, BENCHMARKS));
    expect(h.toasts).toEqual({ success: [SAVED], error: [] });
    expect(stored()).toMatchObject({ enabled: true, scopes: { timing: false, benchmarks: true } });

    const after = screen();
    expect(checked(after, BENCHMARKS)).toBe(true);
    expect(checked(after, TIMING)).toBe(false);
    expect(has(after, CONTRIBUTING)).toBe(true);
  });

  it('CONTROL-C8A9930B993B a scope switch turns a non-contributing scope off without forgetting the contribution', async () => {
    seedConsent({ enabled: true, scopes: { timing: true, benchmarks: true } });
    db.seed('network_contributions', [{ family_id: FAMILY, cohort_key: 'k', features: {}, metrics: {}, scopes: { benchmarks: true } }]);
    await click(byName(screen(), TIMING));
    expect(h.toasts).toEqual({ success: [SAVED], error: [] });
    expect(stored()).toMatchObject({ scopes: { timing: false, benchmarks: true } });
    expect(db.table('network_contributions')).toHaveLength(1);
    const after = screen();
    expect(checked(after, TIMING)).toBe(false);
    expect(checked(after, BENCHMARKS)).toBe(true);
  });

  it('CONTROL-C8A9930B993B a scope switch turns the contributing benchmarks scope off through the withdrawal, and the screen goes private', async () => {
    seedConsent({ enabled: true, scopes: { benchmarks: true } });
    db.seed('network_contributions', [{ family_id: FAMILY, cohort_key: 'k', features: {}, metrics: {}, scopes: { benchmarks: true } }]);
    await click(byName(screen(), BENCHMARKS));
    expect(h.toasts.error).toEqual([]);
    expect(h.toasts.success).toHaveLength(1);
    expect(h.toasts.success[0].startsWith(SAVED)).toBe(true);
    expect(stored()).toMatchObject({ enabled: true, scopes: { benchmarks: false } });
    expect(db.table('network_contributions')).toEqual([]);
    const after = screen();
    expect(checked(after, BENCHMARKS)).toBe(false);
    expect(checked(after, JOIN)).toBe(true);
    expect(has(after, PRIVATE)).toBe(true);
  });

  it('CONTROL-C8A9930B993B a refused scope write is said, and the switch stays as stored', async () => {
    seedConsent({ enabled: true, scopes: {} });
    h.fault = (table, calls) => (table === 'network_consent' && calls.includes('update') ? { message: 'permission denied' } : null);
    await click(byName(screen(), TIMING));
    expect(h.toasts.success).toEqual([]);
    expect(h.toasts.error).toHaveLength(1);
    expect(stored()).toMatchObject({ scopes: {} });
    const after = screen();
    expect(checked(after, TIMING)).toBe(false);
    expect(byName(after, TIMING).props.disabled).toBe(false);
  });

  it('CONTROL-F71C5CAA69DD the public benchmarks link goes to /resources/benchmarks, and only while they are published', () => {
    const published = screen({ benchmarksPublished: true });
    const link = byName(published, 'See the public benchmarks', 'a');
    expect(link.props.href).toBe('/resources/benchmarks');
    expect(nodes(published).filter((n) => n.type === 'a')).toHaveLength(1);

    resetHookSlots(h.hooks);
    const unpublished = screen({ benchmarksPublished: false });
    expect(nodes(unpublished).filter((n) => n.type === 'a')).toEqual([]);
    expect(has(unpublished, 'See the public benchmarks')).toBe(false);
  });

  it('CONTROL-F2399BA6B633 each switch is a named type=button role=switch that reports its state and holds while a write is in flight', async () => {
    seedConsent({ enabled: true, scopes: { timing: true } });
    const tree = screen();
    const switches = nodes(tree).filter((n) => n.props.role === 'switch');
    expect(switches.map((n) => n.props['aria-label'])).toEqual([JOIN, TIMING, BENCHMARKS, SUGGESTIONS]);
    for (const toggle of switches) {
      expect(toggle.type).toBe('button');
      expect(toggle.props.type).toBe('button');
      expect(toggle.props.disabled).toBe(false);
    }
    expect(switches.map((n) => n.props['aria-checked'])).toEqual([true, true, false, false]);

    // A tap holds every switch until its write has landed.
    const pending = (byName(tree, SUGGESTIONS).props.onClick as () => Promise<void>)();
    const during = screen();
    const held: Node[] = nodes(during).filter((n) => n.props.role === 'switch');
    expect(held).toHaveLength(4);
    for (const toggle of held) expect(toggle.props.disabled).toBe(true);
    await pending;
    const after = screen();
    expect(checked(after, SUGGESTIONS)).toBe(true);
    for (const toggle of nodes(after).filter((n) => n.props.role === 'switch')) expect(toggle.props.disabled).toBe(false);
  });
});
