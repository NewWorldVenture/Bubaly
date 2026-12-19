// app/(app)/admin/wallet/admin-wallet-client.tsx — the body of /admin/wallet,
// the super-admin's oversight of the Family Wallet across every family. It
// shows four counts, the ledger volume and the latest wallet audit activity,
// and it has ONE kind of control: a switch per row of `feature_flags`. Pressing
// a switch calls adminToggleFeatureFlagAction(key, !enabled); the server writes
// the flag for the whole platform and audits it, a toast says so, and
// router.refresh() has the page read the flags again, which is what moves the
// switch.
//
// Everything on the path is REAL: the page (app/(app)/admin/wallet/page.tsx)
// with every read it makes, the client it renders, and the server action behind
// the switch, all against an InMemorySupabase. `router.refresh()` is modelled as
// what it is: the page function run again on the database as it is now. Only
// module boundaries are replaced: the service-role client, the signed-in admin
// and their session strength, next/cache, next/navigation, next/link, the two
// translators (the real en-US catalogue), the toast provider and React's hooks
// (slots, tests/helpers/module-harness.tsx).
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { formatCents } from '@/lib/wallet/ledger';
import { createInMemorySupabase, withFaults, type FaultCall, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Result = { ok: true } | { ok: false; error: string };
type Actions = typeof import('@/app/(app)/admin/actions');
type Assurance = { data: { currentLevel: string; nextLevel: string } | null; error: unknown };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  /** Whether the signed-in email is a super-admin's, as isSuperAdmin() answers. */
  superAdmin: true,
  /** How the session signed in, as Supabase reports it. */
  assurance: { data: { currentLevel: 'aal2', nextLevel: 'aal2' }, error: null } as Assurance,
  /** The real actions, behind the spy the switch calls. */
  real: null as unknown as Actions,
  toggle: vi.fn<(key: string, enabled: boolean) => Promise<Result>>(),
  revalidatePath: vi.fn<(path: string) => void>(),
  refresh: vi.fn<() => void>(),
}));

const ADMIN = { id: 'a1a1a1a1-0000-4000-8000-000000000001', email: 'owner@example.com' };

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: server.refresh, push: () => {}, replace: () => {} }),
  redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); },
  notFound: () => { throw new Error('NOT_FOUND'); },
}));
// The server side: the page's reads and the action's write share one database.
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: () => h.db,
  createServer: async () => ({
    auth: {
      getSession: async () => ({ data: { session: { access_token: 'synthetic-assurance-token' } }, error: null }),
      mfa: { getAuthenticatorAssuranceLevel: async () => server.assurance },
    },
  }),
  describeConfiguredServiceKey: () => null,
  serviceKeyRemedy: () => null,
}));
vi.mock('@/lib/supabase/auth', () => ({
  getUser: async () => ADMIN,
  isSuperAdmin: async () => server.superAdmin,
}));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES: messages } = await import('@/lib/i18n/messages');
  const { translate } = await import('@/lib/i18n/translate');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(messages, key, params) };
});
vi.mock('next/cache', () => ({ revalidatePath: server.revalidatePath, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));
vi.mock('@/app/(app)/admin/actions', async (original) => {
  server.real = await original<Actions>();
  return { ...server.real, adminToggleFeatureFlagAction: server.toggle };
});

const { default: AdminWalletPage } = await import('@/app/(app)/admin/wallet/page');

const STRIPE = 'stripe_payments_enabled';
const GIFTS = 'wallet_gifts_enabled';
const LEDGER = 'wallet_virtual_ledger_enabled';
const AUDIT_AT = '2026-10-20T10:07:00Z';

let db: InMemorySupabase;
let faultOn: ((table: string, calls: FaultCall[]) => { code?: string; message: string } | null) | null;
/** What the server last sent this browser. */
let sent: Awaited<ReturnType<typeof AdminWalletPage>>;
/** A router.refresh() the client asked for and the server has not answered yet. */
let landing: Promise<void> | null;

function seed() {
  db.seed('family_wallets', [{ id: 'fw-1', is_active: true }, { id: 'fw-2', is_active: true }, { id: 'fw-3', is_active: false }]);
  db.seed('child_wallets', [{ id: 'cw-1', is_active: true }]);
  db.seed('gift_payments', [{ id: 'g-1', status: 'pending' }, { id: 'g-2', status: 'pending' }, { id: 'g-3', status: 'pending' }]);
  db.seed('parent_approvals', [
    { id: 'pa-1', status: 'pending' }, { id: 'pa-2', status: 'pending' }, { id: 'pa-3', status: 'pending' },
    { id: 'pa-4', status: 'pending' }, { id: 'pa-5', status: 'approved' },
  ]);
  db.seed('wallet_transactions', [
    { id: 'tx-1', direction: 'credit', amount_cents: 12550, status: 'completed' },
    { id: 'tx-2', direction: 'debit', amount_cents: 4025, status: 'completed' },
    { id: 'tx-3', direction: 'credit', amount_cents: 99999, status: 'pending' },
  ]);
  db.seed('feature_flags', [
    { key: GIFTS, enabled: true, description: 'Gift links for a child wallet' },
    { key: LEDGER, enabled: false, description: null },
    { key: STRIPE, enabled: false, description: 'Stripe Checkout for gifts/top-ups' },
  ]);
  db.seed('wallet_audit_logs', [
    { id: 'wa-1', family_id: 'fam-1', action: 'allowance_paid', entity_type: 'child_wallet', detail: 'Allowance paid to Ben', created_at: AUDIT_AT },
  ]);
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  seed();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.toasts = { success: [], error: [] };
  landing = null;
  server.superAdmin = true;
  server.assurance = { data: { currentLevel: 'aal2', nextLevel: 'aal2' }, error: null };
  server.revalidatePath.mockReset();
  server.toggle.mockReset().mockImplementation((key, enabled) => server.real.adminToggleFeatureFlagAction(key, enabled));
  server.refresh.mockReset().mockImplementation(() => { landing = load(); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

/** The server renders /admin/wallet: every read the page makes, on the database as it is now. */
async function load(): Promise<void> { sent = await AdminWalletPage(); }
/** The browser draws what the server last sent; the client's own state carries over. */
const screen = () => render(h.hooks, sent);
/** A super-admin opens /admin/wallet. */
async function open(): Promise<ReactNode> { await load(); return screen(); }
/** The refresh the client asked for is answered, and the browser draws it. */
async function pageAnswers(): Promise<ReactNode> {
  if (!landing) throw new Error('the client never asked the page to refresh');
  await landing;
  landing = null;
  return screen();
}

const switches = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'switch');
/** The one switch whose accessible name is the flag's key. */
function flagSwitch(tree: ReactNode, key: string): Node {
  const found = allByName(tree, key, 'button');
  if (found.length !== 1) throw new Error(`expected one switch named ${key}, found ${found.length}`);
  return found[0];
}
const childrenOf = (node: Node): ReactNode[] => (Array.isArray(node.props.children) ? node.props.children as ReactNode[] : [node.props.children as ReactNode]);
/** The row a flag's switch sits in: its key, its description and the switch. */
function flagRow(tree: ReactNode, key: string): Node {
  const control = flagSwitch(tree, key);
  const row = nodes(tree).find((node) => node.type === 'div' && childrenOf(node).includes(control));
  if (!row) throw new Error(`the switch named ${key} is not in a row`);
  return row;
}
/** The knob inside a switch's track. */
const knob = (control: Node) => nodes(control.props.children as ReactNode)[0];
/** What the switch looks like: where its knob sits and what colour its track is. */
function look(control: Node) {
  const track = String(control.props.className);
  return {
    knob: String(knob(control).props.className).includes('left-[22px]') ? 'right' : String(knob(control).props.className).includes('left-0.5') ? 'left' : 'nowhere',
    track: track.includes('bg-amber-500') ? 'amber' : track.includes('bg-brand') ? 'brand' : track.includes('bg-elevated') ? 'grey' : 'none',
  };
}
/** Every flag as the database holds it. */
const saved = () => Object.fromEntries(db.table('feature_flags').map((row) => [row.key as string, row.enabled]));
/** A stat tile's figure, by the label under it. */
function tile(tree: ReactNode, label: string): string {
  const card = nodes(tree).find((node) => node.type === 'div' && String(node.props.className).includes('rounded-2xl')
    && childrenOf(node).some((child) => text(child).trim() === label));
  if (!card) throw new Error(`no tile labelled ${label}`);
  const figures = nodes(card.props.children as ReactNode).filter((node) => String(node.props.className).includes('font-bold'));
  if (figures.length !== 1) throw new Error(`the ${label} tile holds ${figures.length} figures`);
  return text(figures[0]);
}
/** Hold the server's answer to a press until the test lets it go. */
function holdTheServer(): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  server.toggle.mockImplementation(async (key, enabled) => { await held; return server.real.adminToggleFeatureFlagAction(key, enabled); });
  return () => release();
}

describe('the admin wallet overview', () => {
  it('shows the wallet counts, the ledger volume and the latest wallet activity the page read', async () => {
    const tree = await open();
    expect(tile(tree, 'Active Wallets')).toBe('2');
    expect(tile(tree, 'Child Wallets')).toBe('1');
    expect(tile(tree, 'Pending Gifts')).toBe('3');
    expect(tile(tree, 'Pending Approvals')).toBe('4');
    // Completed transactions only: $125.50 in, $40.25 out, $85.25 outstanding.
    expect(tile(tree, SOURCE_MESSAGES['adminWalletAdminWalletClient.totalCredits'])).toBe(formatCents(12550));
    expect(tile(tree, SOURCE_MESSAGES['adminWalletAdminWalletClient.totalDebits'])).toBe(formatCents(4025));
    expect(tile(tree, SOURCE_MESSAGES['adminWalletAdminWalletClient.netOutstanding'])).toBe(formatCents(8525));
    expect(formatCents(8525)).toBe('$85.25');

    const page = text(tree);
    expect(page).toContain(SOURCE_MESSAGES['adminWalletAdminWalletClient.featureFlags']);
    expect(page).toContain(SOURCE_MESSAGES['adminWalletAdminWalletClient.recentWalletActivity']);
    expect(page).toContain('Allowance paid to Ben');
    expect(page).toContain('allowance_paid · child_wallet');
    expect(page).not.toContain(SOURCE_MESSAGES['adminWalletAdminWalletClient.noWalletAuditActivityYet']);
    expect(page).not.toContain(SOURCE_MESSAGES['strategyMetrics.unavailable']);
  });

  it('says there is no wallet activity yet when the audit log is empty', async () => {
    db.replace('wallet_audit_logs', []);
    const page = text(await open());
    expect(page).toContain(SOURCE_MESSAGES['adminWalletAdminWalletClient.noWalletAuditActivityYet']);
    expect(page).not.toContain('Allowance paid to Ben');
  });

  it('offers no switch at all when the flags could not be read, and says the read failed', async () => {
    faultOn = (table) => (table === 'feature_flags' ? { message: 'feature_flags unavailable' } : null);
    const tree = await open();
    expect(switches(tree)).toHaveLength(0);
    expect(text(tree)).toContain(SOURCE_MESSAGES['wallet.couldNotLoadWalletOversight']);
    // The rest of the page is still there.
    expect(tile(tree, 'Active Wallets')).toBe('2');
    expect(text(tree)).toContain('Allowance paid to Ben');
  });

  it('CONTROL-66F7797A4B5A every feature flag has one switch, named by its key, that says and shows whether the flag is on', async () => {
    const tree = await open();
    // One switch per flag, in the page's order (by key), and nothing else to press.
    expect(switches(tree).map((node) => node.props['aria-label'])).toEqual([STRIPE, GIFTS, LEDGER]);
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(3);

    const on = flagSwitch(tree, GIFTS);
    expect(on.type).toBe('button');
    expect(on.props.type).toBe('button');
    expect(on.props.role).toBe('switch');
    expect(on.props['aria-checked']).toBe(true);
    expect(on.props.disabled).toBe(false);
    expect(look(on)).toEqual({ knob: 'right', track: 'brand' });

    const off = flagSwitch(tree, LEDGER);
    expect(off.props.role).toBe('switch');
    expect(off.props['aria-checked']).toBe(false);
    expect(off.props.disabled).toBe(false);
    expect(look(off)).toEqual({ knob: 'left', track: 'grey' });

    // The row says which flag the switch is for, with the flag's description.
    expect(text(flagRow(tree, GIFTS))).toBe(`${GIFTS}Gift links for a child wallet`);
    expect(text(flagRow(tree, LEDGER))).toBe(LEDGER);
    // A flag that needs Stripe sign-off is marked as one; the others are not.
    const badge = SOURCE_MESSAGES['adminWalletClient.stripeNeedsApproval'];
    expect(text(flagRow(tree, STRIPE))).toBe(`${STRIPE}${badge}Stripe Checkout for gifts/top-ups`);
    expect(text(flagRow(tree, GIFTS))).not.toContain(badge);
  });

  it('CONTROL-66F7797A4B5A pressing a switch that is off turns that flag on: saved, audited, announced, and the switch follows the page', async () => {
    const tree = await open();
    await click(flagSwitch(tree, LEDGER));

    // Sent once, for this flag, with the opposite of what the switch showed.
    expect(server.toggle.mock.calls).toEqual([[LEDGER, true]]);
    // Saved: this flag and no other.
    expect(saved()).toEqual({ [STRIPE]: false, [GIFTS]: true, [LEDGER]: true });
    // Audited under the admin who pressed it, and the page's cache dropped.
    expect(db.table('audit_logs')).toEqual([expect.objectContaining({
      action: 'update', resource: 'feature_flags', actor_id: ADMIN.id, family_id: null, resource_id: null,
      metadata: { key: LEDGER, enabled: true, via: 'site_admin' },
    })]);
    expect(server.revalidatePath.mock.calls).toEqual([['/admin/wallet']]);
    // Announced, naming the flag.
    expect(h.toasts.error).toEqual([]);
    expect(h.toasts.success).toHaveLength(1);
    expect(h.toasts.success[0]).toContain(LEDGER);

    // The page is asked again, once, and the switch shows its answer.
    expect(server.refresh).toHaveBeenCalledTimes(1);
    const after = await pageAnswers();
    const now = flagSwitch(after, LEDGER);
    expect(now.props['aria-checked']).toBe(true);
    expect(now.props.disabled).toBe(false);
    expect(look(now)).toEqual({ knob: 'right', track: 'brand' });
    // The other switches did not move.
    expect(flagSwitch(after, GIFTS).props['aria-checked']).toBe(true);
    expect(flagSwitch(after, STRIPE).props['aria-checked']).toBe(false);
  });

  it('CONTROL-66F7797A4B5A pressing a switch that is on turns that flag off, and pressing it again turns it back on', async () => {
    const tree = await open();
    await click(flagSwitch(tree, GIFTS));
    expect(server.toggle.mock.calls).toEqual([[GIFTS, false]]);
    expect(saved()).toEqual({ [STRIPE]: false, [GIFTS]: false, [LEDGER]: false });
    const off = await pageAnswers();
    expect(flagSwitch(off, GIFTS).props['aria-checked']).toBe(false);
    expect(look(flagSwitch(off, GIFTS))).toEqual({ knob: 'left', track: 'grey' });

    await click(flagSwitch(off, GIFTS));
    expect(server.toggle.mock.calls).toEqual([[GIFTS, false], [GIFTS, true]]);
    expect(saved()).toEqual({ [STRIPE]: false, [GIFTS]: true, [LEDGER]: false });
    const on = await pageAnswers();
    expect(flagSwitch(on, GIFTS).props['aria-checked']).toBe(true);
    expect(server.refresh).toHaveBeenCalledTimes(2);

    // Each press is audited with what it set, and each toast names the flag
    // and says which way it went.
    expect(db.table('audit_logs').map((row) => row.metadata)).toEqual([
      { key: GIFTS, enabled: false, via: 'site_admin' },
      { key: GIFTS, enabled: true, via: 'site_admin' },
    ]);
    expect(h.toasts.error).toEqual([]);
    expect(h.toasts.success).toHaveLength(2);
    expect(h.toasts.success[0]).toContain(GIFTS);
    expect(h.toasts.success[1]).toContain(GIFTS);
    expect(h.toasts.success[0]).not.toBe(h.toasts.success[1]);
  });

  it('CONTROL-66F7797A4B5A a Stripe flag turned on shows an amber track, not the ordinary one', async () => {
    const tree = await open();
    expect(look(flagSwitch(tree, STRIPE))).toEqual({ knob: 'left', track: 'grey' });
    await click(flagSwitch(tree, STRIPE));
    expect(server.toggle.mock.calls).toEqual([[STRIPE, true]]);
    expect(saved()).toEqual({ [STRIPE]: true, [GIFTS]: true, [LEDGER]: false });
    const after = await pageAnswers();
    expect(flagSwitch(after, STRIPE).props['aria-checked']).toBe(true);
    expect(look(flagSwitch(after, STRIPE))).toEqual({ knob: 'right', track: 'amber' });
    expect(look(flagSwitch(after, GIFTS))).toEqual({ knob: 'right', track: 'brand' });
  });

  it('CONTROL-66F7797A4B5A the pressed switch is disabled until the server answers, and a second press on it sends nothing', async () => {
    const release = holdTheServer();
    const tree = await open();
    const pressing = click(flagSwitch(tree, LEDGER));
    await settle();

    const saving = flagSwitch(screen(), LEDGER);
    expect(saving.props.disabled).toBe(true);
    expect(String(saving.props.className)).toContain('disabled:opacity-50');
    // Nothing is saved yet, and the switch does not claim otherwise.
    expect(saving.props['aria-checked']).toBe(false);
    expect(saved()[LEDGER]).toBe(false);
    expect(h.toasts.success).toEqual([]);

    await click(saving);
    expect(server.toggle).toHaveBeenCalledTimes(1);

    release();
    await pressing;
    expect(server.toggle.mock.calls).toEqual([[LEDGER, true]]);
    expect(saved()[LEDGER]).toBe(true);
    expect(h.toasts.success).toHaveLength(1);
    const after = flagSwitch(await pageAnswers(), LEDGER);
    expect(after.props.disabled).toBe(false);
    expect(after.props['aria-checked']).toBe(true);
  });

  it('CONTROL-66F7797A4B5A while one flag is saving every switch is disabled, so no press is dropped unseen, and each is ready again once the server answers', async () => {
    const release = holdTheServer();
    const tree = await open();
    const pressing = click(flagSwitch(tree, LEDGER));
    await settle();

    // One save at a time: a press on another flag is not sent while this one
    // is in flight, so that switch says it cannot be pressed.
    const saving = screen();
    expect(switches(saving).map((node) => [node.props['aria-label'], node.props.disabled])).toEqual([[STRIPE, true], [GIFTS, true], [LEDGER, true]]);
    await click(flagSwitch(saving, GIFTS));
    expect(server.toggle.mock.calls).toEqual([[LEDGER, true]]);
    expect(saved()).toEqual({ [STRIPE]: false, [GIFTS]: true, [LEDGER]: false });

    release();
    await pressing;
    const after = await pageAnswers();
    expect(switches(after).map((node) => [node.props['aria-label'], node.props.disabled])).toEqual([[STRIPE, false], [GIFTS, false], [LEDGER, false]]);
    expect(flagSwitch(after, LEDGER).props['aria-checked']).toBe(true);

    // The press that had to wait now lands.
    await click(flagSwitch(after, GIFTS));
    expect(server.toggle.mock.calls).toEqual([[LEDGER, true], [GIFTS, false]]);
    expect(saved()).toEqual({ [STRIPE]: false, [GIFTS]: false, [LEDGER]: true });
    expect(flagSwitch(await pageAnswers(), GIFTS).props['aria-checked']).toBe(false);
  });

  it('CONTROL-66F7797A4B5A a press that never reaches the server says no answer came back, and leaves every switch ready to press', async () => {
    const tree = await open();
    server.toggle.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(flagSwitch(tree, LEDGER));

    expect(server.toggle.mock.calls).toEqual([[LEDGER, true]]);
    expect(h.toasts.error).toEqual([SOURCE_MESSAGES['usersToolbar.noAnswer']]);
    expect(h.toasts.error[0]).toBe('No answer came back, so this may or may not have gone through. Check the list before trying again.');
    expect(h.toasts.success).toEqual([]);
    expect(saved()).toEqual({ [STRIPE]: false, [GIFTS]: true, [LEDGER]: false });

    // The flags are read again, and nothing is left disabled.
    expect(server.refresh).toHaveBeenCalledTimes(1);
    const after = await pageAnswers();
    expect(switches(after).map((node) => [node.props['aria-label'], node.props.disabled])).toEqual([[STRIPE, false], [GIFTS, false], [LEDGER, false]]);
    expect(flagSwitch(after, LEDGER).props['aria-checked']).toBe(false);

    // The connection is back: this switch and another one both save.
    await click(flagSwitch(after, LEDGER));
    await click(flagSwitch(await pageAnswers(), GIFTS));
    expect(server.toggle.mock.calls).toEqual([[LEDGER, true], [LEDGER, true], [GIFTS, false]]);
    expect(saved()).toEqual({ [STRIPE]: false, [GIFTS]: false, [LEDGER]: true });
    const settled = await pageAnswers();
    expect(flagSwitch(settled, LEDGER).props['aria-checked']).toBe(true);
    expect(flagSwitch(settled, GIFTS).props['aria-checked']).toBe(false);
    expect(h.toasts.success).toHaveLength(2);
  });

  it('CONTROL-66F7797A4B5A a press that was saved but whose answer was lost does not claim a refusal: the switch shows what the page reads', async () => {
    const tree = await open();
    server.toggle.mockImplementationOnce(async (key, enabled) => {
      await server.real.adminToggleFeatureFlagAction(key, enabled);
      throw new TypeError('Failed to fetch');
    });
    await click(flagSwitch(tree, LEDGER));

    expect(saved()).toEqual({ [STRIPE]: false, [GIFTS]: true, [LEDGER]: true });
    expect(h.toasts.error).toEqual([SOURCE_MESSAGES['usersToolbar.noAnswer']]);
    expect(h.toasts.success).toEqual([]);
    expect(server.refresh).toHaveBeenCalledTimes(1);
    const after = flagSwitch(await pageAnswers(), LEDGER);
    expect(after.props['aria-checked']).toBe(true);
    expect(after.props.disabled).toBe(false);
    expect(look(after)).toEqual({ knob: 'right', track: 'brand' });
  });

  it.each([
    ['a session that has not entered its two-step code', () => { server.assurance = { data: { currentLevel: 'aal1', nextLevel: 'aal2' }, error: null }; }, 'Enter your two-step code before using the admin console.'],
    ['an account that is no longer a super-admin', () => { server.superAdmin = false; }, 'Not authorized.'],
  ])('CONTROL-66F7797A4B5A a press from %s is refused: the server\'s sentence is shown and nothing changes', async (_who, lapse, sentence) => {
    const tree = await open();
    lapse();
    await click(flagSwitch(tree, LEDGER));

    expect(server.toggle.mock.calls).toEqual([[LEDGER, true]]);
    expect(h.toasts.error).toEqual([sentence]);
    expect(h.toasts.success).toEqual([]);
    // Nothing written, nothing audited, and the page is not asked to re-read.
    expect(saved()).toEqual({ [STRIPE]: false, [GIFTS]: true, [LEDGER]: false });
    expect(db.table('audit_logs')).toEqual([]);
    expect(server.refresh).not.toHaveBeenCalled();
    // The switch is where it was, and can be pressed again.
    const after = flagSwitch(screen(), LEDGER);
    expect(after.props['aria-checked']).toBe(false);
    expect(after.props.disabled).toBe(false);
    expect(look(after)).toEqual({ knob: 'left', track: 'grey' });
  });

  it('CONTROL-66F7797A4B5A a write the database refuses is shown as an error and the switch stays where it was, ready to press again', async () => {
    const tree = await open();
    faultOn = (table, calls) => (table === 'feature_flags' && calls.some((call) => call.method === 'update') ? { message: 'connection reset by peer' } : null);
    await click(flagSwitch(tree, GIFTS));

    expect(server.toggle.mock.calls).toEqual([[GIFTS, false]]);
    // The server's own sentence, never the database's.
    expect(h.toasts.error).toEqual([SOURCE_MESSAGES['actions.couldNotUpdateThatFeature']]);
    expect(h.toasts.success).toEqual([]);
    expect(saved()).toEqual({ [STRIPE]: false, [GIFTS]: true, [LEDGER]: false });
    expect(db.table('audit_logs')).toEqual([]);
    expect(server.refresh).not.toHaveBeenCalled();
    const still = flagSwitch(screen(), GIFTS);
    expect(still.props['aria-checked']).toBe(true);
    expect(still.props.disabled).toBe(false);

    // The database is back: the same switch, pressed again, saves.
    faultOn = null;
    await click(still);
    expect(saved()[GIFTS]).toBe(false);
    expect(h.toasts.success).toHaveLength(1);
    expect(flagSwitch(await pageAnswers(), GIFTS).props['aria-checked']).toBe(false);
  });

  it('CONTROL-66F7797A4B5A a press on a flag whose row is gone says the flag could not be updated', async () => {
    const tree = await open();
    db.replace('feature_flags', db.table('feature_flags').filter((row) => row.key !== LEDGER));
    await click(flagSwitch(tree, LEDGER));

    expect(server.toggle.mock.calls).toEqual([[LEDGER, true]]);
    expect(h.toasts.error).toEqual([SOURCE_MESSAGES['actions.couldNotUpdateThatFeature']]);
    expect(h.toasts.success).toEqual([]);
    expect(db.table('audit_logs')).toEqual([]);
    expect(saved()).toEqual({ [STRIPE]: false, [GIFTS]: true });
  });
});
