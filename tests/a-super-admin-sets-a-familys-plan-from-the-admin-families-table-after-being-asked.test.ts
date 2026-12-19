// components/admin/set-plan-control.tsx — the plan select in each row of the
// Families tab of /admin/users (app/(app)/admin/users/page.tsx mounts one per
// family whose plan it could read). Picking another plan asks first, sets the
// family's subscription through adminSetFamilyPlanAction, shows the pick at
// once, says so in a toast and refreshes the table. A refusal is shown and the
// select goes back to the plan the family is still on.
//
// The real SetPlanControl, rendered with tests/helpers/module-harness.tsx, and
// behind it the REAL adminSetFamilyPlanAction (its role check, its messages,
// its audit row) writing to an in-memory database. So a pick is followed from
// the select to the subscriptions row and back to the screen. Stand-ins are
// only the boundaries: who is signed in, the database, the router, the toast,
// the browser's confirm, and React's hooks (slots, with a `useTransition` that
// is pending until the action settles, as React's is).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/lib/i18n/messages';
import { InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Result = { ok: true } | { ok: false; error: string };
type PlanInput = { familyId: string; plan: string };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const io = vi.hoisted(() => ({
  /** Who the server sees: a super admin, and one whose session proved its code. */
  superAdmin: true,
  assured: true,
  db: null as unknown as import('./helpers/in-memory-supabase').InMemorySupabase,
  /** A database call that fails: the table and the builder methods called on it. */
  fault: null as ((table: string, methods: string[]) => { message: string; code?: string } | null) | null,
  /** What React hands to the nearest error boundary: an action that threw. */
  crashed: [] as unknown[],
  confirm: vi.fn<(message: string) => boolean>(),
  refresh: vi.fn(),
  setPlan: vi.fn<(input: PlanInput) => Promise<Result>>(),
  revalidated: [] as string[],
}));

// `useTransition` as React runs an async action: the action starts at once,
// `pending` holds until its promise settles, and an action that throws goes to
// the error boundary. The shared harness's version is never pending, and this
// select is disabled on `pending`.
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [running, setRunning] = react.useState(0);
      return [running > 0, (action: () => unknown) => {
        setRunning((n) => n + 1);
        let work: unknown;
        try { work = action(); } catch (error) { work = Promise.reject(error); }
        void Promise.resolve(work)
          .catch((error: unknown) => { io.crashed.push(error); })
          .finally(() => setRunning((n) => n - 1));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: io.refresh }) }));
// The component's import of the action goes through a spy; the spy runs the
// real action (see `real` below) unless a case holds or breaks the request.
vi.mock('@/app/(app)/admin/actions', () => ({ adminSetFamilyPlanAction: (input: PlanInput) => io.setPlan(input) }));
// What the real action stands on.
vi.mock('@/lib/supabase/auth', () => ({
  isSuperAdmin: async () => io.superAdmin,
  getUser: async () => ({ id: 'a11ce000-0000-4000-8000-00000000ad01', email: 'ops@bubaly.test' }),
}));
vi.mock('@/lib/auth/super-admin-assurance', () => ({
  superAdminAssurance: async () => (io.assured ? { ok: true } : { ok: false, reason: 'needs_code' }),
}));
vi.mock('@/lib/supabase/server', async () => {
  const { withFaults } = await import('./helpers/in-memory-supabase');
  return {
    createServiceClient: () => withFaults(io.db, (table, calls) => io.fault?.(table, calls.map((call) => call.method)) ?? null),
  };
});
vi.mock('next/cache', () => ({ revalidatePath: (path: string) => { io.revalidated.push(path); } }));

const real = await vi.importActual<typeof import('@/app/(app)/admin/actions')>('@/app/(app)/admin/actions');
const { SetPlanControl } = await import('@/components/admin/set-plan-control');

const ADMIN = 'a11ce000-0000-4000-8000-00000000ad01';
const FAMILY = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const NEIGHBOURS = '3f2b8a10-5d4e-4c1b-9a77-0b6f2d9e4c11';
const NAME = 'The Okafors';

type Props = Parameters<typeof SetPlanControl>[0];
/** The control as the Families tab renders it for this family. */
const control = (over: Partial<Props> = {}) =>
  render(h.hooks, createElement(SetPlanControl, { familyId: FAMILY, familyName: NAME, currentPlan: 'basic', ...over }));

/** The one select, found by its accessible name. */
function planSelect(tree: ReactNode): Node {
  const selects = nodes(tree).filter((node) => node.type === 'select');
  expect(selects).toHaveLength(1);
  const select = byName(tree, `Plan for ${NAME}`, 'select');
  expect(select).toBe(selects[0]);
  return select;
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option');
/** What the closed select reads: the label of the one option its value picks. */
function shown(select: Node): string {
  const picked = options(select).filter((option) => option.props.value === select.props.value);
  expect(picked).toHaveLength(1);
  return text(picked[0]);
}
/** Choose from the list as a user can: only an option that is there and enabled. */
function choose(select: Node, plan: string): void {
  const offered = options(select).filter((option) => option.props.value === plan);
  expect(offered).toHaveLength(1);
  expect(offered[0].props.disabled ?? false).toBe(false);
  change(select, plan);
}
/** Choose, then wait for the server's answer and what the control does with it. */
async function pick(select: Node, plan: string): Promise<void> {
  choose(select, plan);
  await settle();
  // Every request the control has started, answered or failed.
  await Promise.allSettled(io.setPlan.mock.results.map((result) => result.value as Promise<Result>));
  await settle();
}
/** A request the case answers by hand, to look at the screen mid-flight. */
function held() {
  let answer!: (result: Result) => void;
  const promise = new Promise<Result>((resolve) => { answer = resolve; });
  io.setPlan.mockImplementation(() => promise);
  return { answer };
}

const subscriptions = (family: string) => io.db.table('subscriptions').filter((row) => row.family_id === family);
/** Put this family on another plan in the database, as it is before the page loads. */
function storedPlan(plan: string): void {
  const rows = subscriptions(FAMILY);
  expect(rows).toHaveLength(1);
  rows[0].plan = plan;
}
const snapshot = () => structuredClone(io.db.table('subscriptions'));

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  io.superAdmin = true;
  io.assured = true;
  io.fault = null;
  io.crashed = [];
  io.revalidated = [];
  io.db = new InMemorySupabase();
  // One row per family (migration 0285). This family's is a cancelled Family
  // Basic; the neighbours' is there to show a pick touches one family only.
  io.db.seed('subscriptions', [
    { id: 'sub-okafors', family_id: FAMILY, plan: 'basic', status: 'canceled', seats: 4 },
    { id: 'sub-neighbours', family_id: NEIGHBOURS, plan: 'plus_annual', status: 'active', seats: 6 },
  ]);
  io.confirm.mockReset().mockReturnValue(true);
  io.refresh.mockReset();
  io.setPlan.mockReset().mockImplementation((input) => real.adminSetFamilyPlanAction(input));
  vi.stubGlobal('window', { confirm: io.confirm });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the plan select on the admin Families table', () => {
  it('CONTROL-5389AAD75C05 is one enabled select named for its family, offering the five assignable plans and showing the plan the family is on', () => {
    const tree = control();
    const select = planSelect(tree);
    expect(select.props['aria-label']).toBe('Plan for The Okafors');
    expect(allByName(tree, /^Plan for /)).toHaveLength(1);
    expect(select.props.disabled).toBe(false);
    expect(options(select).map((option) => [option.props.value, text(option)])).toEqual([
      ['free', 'Free'],
      ['basic', 'Family Basic'],
      ['basic_annual', 'Family Basic (Annual)'],
      ['plus', 'Family+'],
      ['plus_annual', 'Family+ (Annual)'],
    ]);
    expect(shown(select)).toBe('Family Basic');

    // Another family's row is named for that family and shows its own plan.
    resetHookSlots(h.hooks);
    const theirs = control({ familyId: NEIGHBOURS, familyName: 'The Lindqvists', currentPlan: 'plus_annual' });
    const other = byName(theirs, 'Plan for The Lindqvists', 'select');
    expect(shown(other)).toBe('Family+ (Annual)');

    // A family with no subscription row is on Free (the page passes 'free').
    resetHookSlots(h.hooks);
    expect(shown(planSelect(control({ currentPlan: 'free' })))).toBe('Free');
  });

  it('CONTROL-5389AAD75C05 picking a plan asks first, saves it for that family only, shows it, says so and refreshes the table', async () => {
    const neighbours = structuredClone(subscriptions(NEIGHBOURS));
    await pick(planSelect(control()), 'plus');

    expect(io.confirm).toHaveBeenCalledTimes(1);
    expect(io.confirm).toHaveBeenCalledWith('Set The Okafors to Family+?');
    expect(io.setPlan).toHaveBeenCalledTimes(1);
    expect(io.setPlan).toHaveBeenCalledWith({ familyId: FAMILY, plan: 'plus' });

    // What was saved: the family's one row carries the plan and is active again.
    expect(subscriptions(FAMILY)).toHaveLength(1);
    expect(subscriptions(FAMILY)[0]).toMatchObject({ id: 'sub-okafors', plan: 'plus', status: 'active', seats: 4 });
    expect(subscriptions(NEIGHBOURS)).toEqual(neighbours);
    // …and who did it, from what.
    expect(io.db.table('audit_logs')).toHaveLength(1);
    expect(io.db.table('audit_logs')[0]).toMatchObject({
      family_id: FAMILY, actor_id: ADMIN, action: 'update', resource: 'subscriptions', resource_id: FAMILY,
      metadata: { plan: 'plus', previous_plan: 'basic', via: 'site_admin' },
    });
    expect(io.revalidated).toEqual(['/admin/subscriptions', '/admin/users']);

    // What the screen shows.
    const after = planSelect(control());
    expect(shown(after)).toBe('Family+');
    expect(after.props.disabled).toBe(false);
    expect(h.toasts.success).toEqual(['The Okafors → Family+']);
    expect(h.toasts.error).toEqual([]);
    expect(io.refresh).toHaveBeenCalledTimes(1);
    expect(io.crashed).toEqual([]);
  });

  it.each([
    ['free', 'Free'],
    ['basic_annual', 'Family Basic (Annual)'],
    ['plus', 'Family+'],
    ['plus_annual', 'Family+ (Annual)'],
  ])('CONTROL-5389AAD75C05 the %s option is a plan the server accepts: it is saved and shown as %s', async (plan, label) => {
    await pick(planSelect(control()), plan);
    expect(io.confirm).toHaveBeenCalledWith(`Set The Okafors to ${label}?`);
    expect(io.setPlan).toHaveBeenCalledWith({ familyId: FAMILY, plan });
    expect(subscriptions(FAMILY).map((row) => [row.plan, row.status])).toEqual([[plan, 'active']]);
    expect(shown(planSelect(control()))).toBe(label);
    expect(h.toasts).toEqual({ success: [`The Okafors → ${label}`], error: [] });
  });

  it('CONTROL-5389AAD75C05 the basic option moves a Family+ family down to Family Basic', async () => {
    storedPlan('plus');
    const select = planSelect(control({ currentPlan: 'plus' }));
    expect(shown(select)).toBe('Family+');
    await pick(select, 'basic');
    expect(io.confirm).toHaveBeenCalledWith('Set The Okafors to Family Basic?');
    expect(subscriptions(FAMILY).map((row) => [row.plan, row.status])).toEqual([['basic', 'active']]);
    expect(io.db.table('audit_logs')[0]).toMatchObject({ metadata: { plan: 'basic', previous_plan: 'plus' } });
    expect(shown(planSelect(control({ currentPlan: 'plus' })))).toBe('Family Basic');
  });

  it('CONTROL-5389AAD75C05 picking a plan for a family with no subscription yet creates its one active row', async () => {
    const NEWCOMERS = '5b1d2c3e-8f90-4a1b-b2c3-d4e5f6a7b8c9';
    const tree = control({ familyId: NEWCOMERS, familyName: 'The Newcomers', currentPlan: 'free' });
    const select = byName(tree, 'Plan for The Newcomers', 'select');
    expect(shown(select)).toBe('Free');
    expect(subscriptions(NEWCOMERS)).toEqual([]);

    await pick(select, 'basic_annual');
    expect(io.confirm).toHaveBeenCalledWith('Set The Newcomers to Family Basic (Annual)?');
    expect(io.setPlan).toHaveBeenCalledWith({ familyId: NEWCOMERS, plan: 'basic_annual' });
    expect(subscriptions(NEWCOMERS)).toHaveLength(1);
    expect(subscriptions(NEWCOMERS)[0]).toMatchObject({ family_id: NEWCOMERS, plan: 'basic_annual', status: 'active', seats: 1 });
    expect(io.db.table('audit_logs')[0]).toMatchObject({ family_id: NEWCOMERS, metadata: { plan: 'basic_annual', previous_plan: null } });

    const after = byName(control({ familyId: NEWCOMERS, familyName: 'The Newcomers', currentPlan: 'free' }), 'Plan for The Newcomers', 'select');
    expect(shown(after)).toBe('Family Basic (Annual)');
    expect(h.toasts).toEqual({ success: ['The Newcomers → Family Basic (Annual)'], error: [] });
  });

  it('CONTROL-5389AAD75C05 answering no to the question sends nothing and leaves the select on the plan the family has', async () => {
    io.confirm.mockReturnValue(false);
    const before = snapshot();
    await pick(planSelect(control()), 'free');

    expect(io.confirm).toHaveBeenCalledTimes(1);
    expect(io.confirm).toHaveBeenCalledWith('Set The Okafors to Free?');
    expect(io.setPlan).not.toHaveBeenCalled();
    expect(io.db.table('subscriptions')).toEqual(before);
    expect(io.db.table('audit_logs')).toEqual([]);
    const after = planSelect(control());
    expect(shown(after)).toBe('Family Basic');
    expect(after.props.disabled).toBe(false);
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(io.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-5389AAD75C05 choosing the plan the select already shows asks nothing and sends nothing', async () => {
    const before = snapshot();
    await pick(planSelect(control()), 'basic');
    expect(io.confirm).not.toHaveBeenCalled();
    expect(io.setPlan).not.toHaveBeenCalled();
    expect(io.db.table('subscriptions')).toEqual(before);
    expect(shown(planSelect(control()))).toBe('Family Basic');
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(io.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-5389AAD75C05 while a pick is being saved the select is disabled and shows the pick, and another change sends nothing', async () => {
    const request = held();
    choose(planSelect(control()), 'plus_annual');
    await settle();

    const during = planSelect(control());
    expect(during.props.disabled).toBe(true);
    expect(shown(during)).toBe('Family+ (Annual)');
    expect(io.setPlan).toHaveBeenCalledTimes(1);
    expect(io.setPlan).toHaveBeenCalledWith({ familyId: FAMILY, plan: 'plus_annual' });
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(io.refresh).not.toHaveBeenCalled();
    // A change event on the select as it now stands.
    change(during, 'free');
    await settle();
    expect(io.confirm).toHaveBeenCalledTimes(1);
    expect(io.setPlan).toHaveBeenCalledTimes(1);

    request.answer({ ok: true });
    await settle();
    const after = planSelect(control());
    expect(after.props.disabled).toBe(false);
    expect(shown(after)).toBe('Family+ (Annual)');
    expect(h.toasts).toEqual({ success: ['The Okafors → Family+ (Annual)'], error: [] });
    expect(io.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-5389AAD75C05 a pick by someone who is not a super admin is refused by the server: the refusal is shown, nothing is saved and the select goes back', async () => {
    io.superAdmin = false;
    const before = snapshot();
    await pick(planSelect(control()), 'plus');

    expect(io.confirm).toHaveBeenCalledTimes(1);
    expect(io.setPlan).toHaveBeenCalledWith({ familyId: FAMILY, plan: 'plus' });
    expect(h.toasts).toEqual({ success: [], error: ['Not authorized.'] });
    expect(io.db.table('subscriptions')).toEqual(before);
    expect(io.db.table('audit_logs')).toEqual([]);
    expect(io.revalidated).toEqual([]);
    expect(io.refresh).not.toHaveBeenCalled();
    const after = planSelect(control());
    expect(shown(after)).toBe('Family Basic');
    expect(after.props.disabled).toBe(false);
  });

  it('CONTROL-5389AAD75C05 a super admin who still owes a two-step code is told so, nothing is saved, and the same pick saves once the code is given', async () => {
    io.assured = false;
    const before = snapshot();
    await pick(planSelect(control()), 'free');
    expect(h.toasts).toEqual({ success: [], error: ['Enter your two-step code before using the admin console.'] });
    expect(io.db.table('subscriptions')).toEqual(before);
    expect(io.refresh).not.toHaveBeenCalled();
    const back = planSelect(control());
    expect(shown(back)).toBe('Family Basic');
    expect(back.props.disabled).toBe(false);

    io.assured = true;
    await pick(back, 'free');
    expect(io.confirm).toHaveBeenCalledTimes(2);
    expect(io.setPlan).toHaveBeenCalledTimes(2);
    expect(subscriptions(FAMILY).map((row) => [row.plan, row.status])).toEqual([['free', 'active']]);
    expect(shown(planSelect(control()))).toBe('Free');
    expect(h.toasts.success).toEqual(['The Okafors → Free']);
    expect(io.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-5389AAD75C05 a pick the server could not check against the family\'s subscription says so, creates no second row and puts the select back', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    io.fault = (table, methods) => (table === 'subscriptions' && methods.includes('maybeSingle') ? { message: 'connection reset by peer', code: '08006' } : null);
    const before = snapshot();
    await pick(planSelect(control()), 'plus');

    expect(io.setPlan).toHaveBeenCalledWith({ familyId: FAMILY, plan: 'plus' });
    expect(h.toasts).toEqual({ success: [], error: ['Could not check that just now. Refresh and try again.'] });
    expect(logged).toHaveBeenCalled();
    expect(io.db.table('subscriptions')).toEqual(before);
    expect(io.db.table('audit_logs')).toEqual([]);
    expect(io.refresh).not.toHaveBeenCalled();
    const after = planSelect(control());
    expect(shown(after)).toBe('Family Basic');
    expect(after.props.disabled).toBe(false);
  });

  it('CONTROL-5389AAD75C05 a pick whose request never reaches the server says the plan could not be changed, puts the select back, and can be made again', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    io.setPlan.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const before = snapshot();
    await pick(planSelect(control()), 'plus');

    expect(io.setPlan).toHaveBeenCalledWith({ familyId: FAMILY, plan: 'plus' });
    // Nothing went to the error boundary, which would replace the whole Users page.
    expect(io.crashed).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: ['Could not change the plan. Please try again.'] });
    expect(logged).toHaveBeenCalled();
    expect(io.db.table('subscriptions')).toEqual(before);
    expect(io.refresh).not.toHaveBeenCalled();
    const back = planSelect(control());
    expect(shown(back)).toBe('Family Basic');
    expect(back.props.disabled).toBe(false);

    await pick(back, 'plus');
    expect(io.setPlan).toHaveBeenCalledTimes(2);
    expect(subscriptions(FAMILY).map((row) => [row.plan, row.status])).toEqual([['plus', 'active']]);
    expect(shown(planSelect(control()))).toBe('Family+');
    expect(h.toasts.success).toEqual(['The Okafors → Family+']);
    expect(io.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['family', 'Family Basic'],
    ['family_annual', 'Family Basic (Annual)'],
  ])('CONTROL-5389AAD75C05 a family still on the older %s plan is shown as %s, not as Free, and can be moved down to Free', async (slug, label) => {
    storedPlan(slug);
    const select = planSelect(control({ currentPlan: slug }));
    expect(shown(select)).toBe(label);
    expect(options(select).map((option) => option.props.value)).toEqual(['free', 'basic', 'basic_annual', 'plus', 'plus_annual']);

    await pick(select, 'free');
    expect(io.confirm).toHaveBeenCalledWith('Set The Okafors to Free?');
    expect(io.setPlan).toHaveBeenCalledWith({ familyId: FAMILY, plan: 'free' });
    expect(subscriptions(FAMILY).map((row) => [row.plan, row.status])).toEqual([['free', 'active']]);
    expect(io.db.table('audit_logs')[0]).toMatchObject({ metadata: { plan: 'free', previous_plan: slug } });
    expect(shown(planSelect(control({ currentPlan: slug })))).toBe('Free');
    expect(h.toasts).toEqual({ success: ['The Okafors → Free'], error: [] });
  });

  it('CONTROL-5389AAD75C05 a family on a plan the list does not carry is shown under that plan, never as Free, and can be given one of the five', async () => {
    // `subscriptions.plan` is free text (0002: "free, family, family_plus").
    storedPlan('family_plus');
    const select = planSelect(control({ currentPlan: 'family_plus' }));
    expect(shown(select)).toBe('family_plus');
    // Its own plan is shown but cannot be picked: the server would refuse it.
    expect(options(select).map((option) => [option.props.value, option.props.disabled ?? false])).toEqual([
      ['family_plus', true], ['free', false], ['basic', false], ['basic_annual', false], ['plus', false], ['plus_annual', false],
    ]);

    await pick(select, 'free');
    expect(io.confirm).toHaveBeenCalledWith('Set The Okafors to Free?');
    expect(io.setPlan).toHaveBeenCalledWith({ familyId: FAMILY, plan: 'free' });
    expect(subscriptions(FAMILY).map((row) => [row.plan, row.status])).toEqual([['free', 'active']]);
    expect(io.db.table('audit_logs')[0]).toMatchObject({ metadata: { plan: 'free', previous_plan: 'family_plus' } });
    expect(shown(planSelect(control({ currentPlan: 'family_plus' })))).toBe('Free');
    // Once the table comes back with Free, the list is the five plans again.
    const refreshed = planSelect(control({ currentPlan: 'free' }));
    expect(shown(refreshed)).toBe('Free');
    expect(options(refreshed).map((option) => option.props.value)).toEqual(['free', 'basic', 'basic_annual', 'plus', 'plus_annual']);
  });

  it('CONTROL-5389AAD75C05 the select follows the plan a refreshed table brings, and a pick is then a change from that plan', async () => {
    expect(shown(planSelect(control({ currentPlan: 'basic' })))).toBe('Family Basic');
    // Someone else (another admin, a Stripe event) moved the family to Family+,
    // and a refresh of the table brought the new plan to this same control.
    storedPlan('plus');
    const refreshed = planSelect(control({ currentPlan: 'plus' }));
    expect(shown(refreshed)).toBe('Family+');

    // A refused pick goes back to the plan the server reports now.
    io.superAdmin = false;
    await pick(refreshed, 'free');
    expect(h.toasts.error).toEqual(['Not authorized.']);
    expect(shown(planSelect(control({ currentPlan: 'plus' })))).toBe('Family+');

    // Family Basic is a real change from Family+: it asks and it is saved.
    io.superAdmin = true;
    await pick(planSelect(control({ currentPlan: 'plus' })), 'basic');
    expect(io.confirm).toHaveBeenLastCalledWith('Set The Okafors to Family Basic?');
    expect(io.setPlan).toHaveBeenLastCalledWith({ familyId: FAMILY, plan: 'basic' });
    expect(subscriptions(FAMILY).map((row) => [row.plan, row.status])).toEqual([['basic', 'active']]);
    // The pick stands until the table comes back, and after.
    expect(shown(planSelect(control({ currentPlan: 'plus' })))).toBe('Family Basic');
    expect(shown(planSelect(control({ currentPlan: 'basic' })))).toBe('Family Basic');
  });

  it('CONTROL-5389AAD75C05 a pick that was saved does not come back over a plan the server reports later', async () => {
    await pick(planSelect(control({ currentPlan: 'basic' })), 'plus');
    expect(shown(planSelect(control({ currentPlan: 'basic' })))).toBe('Family+');
    // The refresh the control asked for arrives with the saved plan…
    expect(shown(planSelect(control({ currentPlan: 'plus' })))).toBe('Family+');
    // …and later the family is moved back to Family Basic somewhere else.
    storedPlan('basic');
    const later = planSelect(control({ currentPlan: 'basic' }));
    expect(shown(later)).toBe('Family Basic');
    expect(later.props.disabled).toBe(false);
  });

  it('CONTROL-5389AAD75C05 a pick the database refuses to write says the family plan was not updated, saves nothing and puts the select back', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    io.fault = (table, methods) => (table === 'subscriptions' && methods.includes('update') ? { message: 'connection reset by peer', code: '08006' } : null);
    const before = snapshot();
    await pick(planSelect(control()), 'plus');

    expect(io.setPlan).toHaveBeenCalledWith({ familyId: FAMILY, plan: 'plus' });
    expect(h.toasts).toEqual({ success: [], error: ['Could not update the family plan.'] });
    expect(logged).toHaveBeenCalled();
    expect(io.db.table('subscriptions')).toEqual(before);
    expect(io.db.table('audit_logs')).toEqual([]);
    expect(io.refresh).not.toHaveBeenCalled();
    const after = planSelect(control());
    expect(shown(after)).toBe('Family Basic');
    expect(after.props.disabled).toBe(false);
  });

  // The action's one message for a plan it could not write. It read "Could not
  // update the Family Wallet." in every language.
  it.each([
    ['en-US', 'Could not update the family plan.'],
    ['de-DE', 'Der Familientarif konnte nicht aktualisiert werden.'],
    ['es-ES', 'No se ha podido actualizar el plan familiar.'],
    ['fr-FR', 'Impossible de mettre à jour la formule familiale.'],
    ['it-IT', 'Impossibile aggiornare il piano famiglia.'],
    ['nl-NL', 'Kan het gezinsabonnement niet bijwerken.'],
    ['pt-PT', 'Não foi possível atualizar o plano familiar.'],
  ] as const)('the %s message for a plan that could not be updated names the family plan', (locale, sentence) => {
    expect(getMessages(locale)['actions.couldNotUpdateTheFamily']).toBe(sentence);
  });
});
