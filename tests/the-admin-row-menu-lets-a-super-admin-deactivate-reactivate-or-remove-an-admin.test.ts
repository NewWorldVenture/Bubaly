// components/admin/admin-row-actions.tsx — the "More actions" disclosure on
// every row of /admin/admins. It opens a panel whose buttons deactivate an
// active admin (or activate an inactive one) and remove an admin's access
// altogether, the last only after a confirmation that names the email. A click
// away or Escape closes the panel again.
//
// The REAL AdminRowActions, rendered with tests/helpers/module-harness.tsx,
// and the REAL server actions behind it (app/(app)/admin/admins/actions.ts) —
// wrapped in spies so the call is visible — writing to an InMemorySupabase.
// Only module boundaries are replaced: React's hooks, the locale provider, the
// toast, the confirm dialog, Next's revalidatePath, the server translations,
// the service client, the signed-in user and the super-admin gate and step-up
// check. `useDismissOnEscape` is real; it listens on a minimal `document` this
// file provides, since the suite has no DOM.
import { createElement } from 'react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, click, nodes, render, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const gate = vi.hoisted(() => ({
  superAdmin: true,
  assured: true,
  user: { id: 'actor-1', email: 'grace@example.test' } as { id: string; email: string } | null,
}));
const transition = vi.hoisted(() => ({ pending: false }));
const asked = vi.hoisted(() => [] as { title: string; body?: string }[]);
const revalidatePath = vi.hoisted(() => vi.fn());

// React with slot hooks, and a useTransition whose pending flag a test sets,
// so the trigger's disabled-while-pending state can be read.
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks);
  return { ...react, useTransition: () => [transition.pending, (run: () => void) => run()] };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (options: { title: string; body?: string }) => { asked.push(options); return h.confirmAnswer; },
}));
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES: messages } = await import('@/lib/i18n/messages');
  const { translate: tr } = await import('@/lib/i18n/translate');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => tr(messages, key, params) };
});
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => h.db }));
vi.mock('@/lib/supabase/auth', () => ({
  isSuperAdmin: async () => gate.superAdmin,
  getUser: async () => gate.user,
}));
vi.mock('@/lib/auth/super-admin-assurance', () => ({
  superAdminAssurance: async () => (gate.assured ? { ok: true } : { ok: false, reason: 'needs_code' }),
}));
vi.mock('@/app/(app)/admin/admins/actions', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/app/(app)/admin/admins/actions')>();
  return {
    ...real,
    deactivateAdminAction: vi.fn(real.deactivateAdminAction),
    activateAdminAction: vi.fn(real.activateAdminAction),
    revokeAdminAction: vi.fn(real.revokeAdminAction),
  };
});

const { AdminRowActions } = await import('@/components/admin/admin-row-actions');
const actions = await import('@/app/(app)/admin/admins/actions');
const deactivateAdminAction = vi.mocked(actions.deactivateAdminAction);
const activateAdminAction = vi.mocked(actions.activateAdminAction);
const revokeAdminAction = vi.mocked(actions.revokeAdminAction);

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

// The document `useDismissOnEscape` listens on.
type KeyListener = (event: { key: string }) => void;
const listeners = new Set<KeyListener>();
const hadDocument = 'document' in globalThis;
const previousDocument = (globalThis as { document?: unknown }).document;
(globalThis as { document?: unknown }).document = {
  addEventListener: (type: string, listener: KeyListener) => { if (type === 'keydown') listeners.add(listener); },
  removeEventListener: (type: string, listener: KeyListener) => { if (type === 'keydown') listeners.delete(listener); },
};
afterAll(() => {
  if (hadDocument) (globalThis as { document?: unknown }).document = previousDocument;
  else delete (globalThis as { document?: unknown }).document;
});
const press = (key: string) => { for (const listener of [...listeners]) listener({ key }); };

const ADMIN_ID = '7d3c1f00-0000-4000-8000-0000000000a1';
const OTHER_ID = '7d3c1f00-0000-4000-8000-0000000000b2';
const EMAIL = 'ada@example.test';
let db: ReturnType<typeof createInMemorySupabase>;

function roster(id = ADMIN_ID) {
  return db.table('admin_users').find((r) => r.id === id);
}
const grants = () => db.table('super_admins').map((r) => r.email);

function seed(status: string) {
  db.table('admin_users').push(
    { id: ADMIN_ID, email: EMAIL, admin_role: 'super_administrator', status, last_active_at: null },
    { id: OTHER_ID, email: 'lin@example.test', admin_role: 'super_administrator', status: 'active', last_active_at: null },
  );
  if (status === 'active') db.table('super_admins').push({ email: EMAIL });
  db.table('super_admins').push({ email: 'lin@example.test' });
}

/** The row's actions as the page renders them, for the admin's CURRENT status. */
const view = (status: string, email = EMAIL) => render(h.hooks, createElement(AdminRowActions, { adminId: ADMIN_ID, status, email }));
const trigger = (tree: ReturnType<typeof view>) => byName(tree, t('a11y.moreActions'), 'button');
const panel = (tree: ReturnType<typeof view>) => nodes(tree).filter((n) => n.type === 'div' && n.props.role === 'group');
const backdrop = (tree: ReturnType<typeof view>) => nodes(tree).filter((n) => n.type === 'div' && n.props['aria-hidden'] === 'true');
const LABELS = ['adminRowActions.deactivate', 'adminRowActions.activate', 'adminRowActions.removeAccess'].map((key) => t(key));
/** The panel's buttons, in order, by their accessible names. */
const names = (tree: ReturnType<typeof view>) => panel(tree).flatMap((p) => nodes(p).filter((n) => n.type === 'button'))
  .map((button: Node) => LABELS.find((name) => allByName([button], name).length === 1) ?? '?');

/** Open the panel; the tree comes back boxed, since awaiting a ReactNode would unwrap its Promise member. */
async function open(status: string): Promise<{ tree: ReturnType<typeof view> }> {
  await click(trigger(view(status)));
  const tree = view(status);
  expect(panel(tree)).toHaveLength(1);
  return { tree };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  listeners.clear();
  asked.length = 0;
  h.toasts.success = [];
  h.toasts.error = [];
  h.confirmAnswer = true;
  transition.pending = false;
  db = createInMemorySupabase();
  h.db = db;
  gate.superAdmin = true;
  gate.assured = true;
  gate.user = { id: 'actor-1', email: 'grace@example.test' };
  revalidatePath.mockReset();
  deactivateAdminAction.mockClear();
  activateAdminAction.mockClear();
  revokeAdminAction.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the admin row menu', () => {
  it('CONTROL-C1C6F40845BD the More actions button opens and closes the panel it controls, Escape closes it back onto the button, and it is disabled while an update runs', async () => {
    seed('active');
    let tree = view('active');
    const button = trigger(tree);
    expect(button.props['aria-expanded']).toBe(false);
    expect(button.props['aria-controls']).toBeUndefined();
    expect(button.props.disabled).toBe(false);
    expect(panel(tree)).toHaveLength(0);

    await click(button);
    tree = view('active');
    const opened = trigger(tree);
    expect(opened.props['aria-expanded']).toBe(true);
    const [group] = panel(tree);
    expect(group.props['aria-label']).toBe('More actions');
    expect(opened.props['aria-controls']).toBe(group.props.id);
    expect(names(tree)).toEqual(['Deactivate', 'Remove Access']);

    // Escape closes it and focus goes back to the button.
    expect(listeners.size).toBe(1);
    const focus = vi.fn();
    (opened.props.ref as { current: unknown }).current = { focus };
    press('Tab');
    expect(panel(view('active'))).toHaveLength(1);
    expect(focus).not.toHaveBeenCalled();
    press('Escape');
    tree = view('active');
    expect(panel(tree)).toHaveLength(0);
    expect(trigger(tree).props['aria-expanded']).toBe(false);
    expect(focus).toHaveBeenCalledTimes(1);

    // The same button opens it, and closes it again.
    await click(trigger(tree));
    tree = view('active');
    expect(panel(tree)).toHaveLength(1);
    await click(trigger(tree));
    tree = view('active');
    expect(panel(tree)).toHaveLength(0);

    // While an update is in flight the button cannot be pressed.
    transition.pending = true;
    expect(trigger(view('active')).props.disabled).toBe(true);

    // Opening the menu changes nothing on the roster.
    expect(deactivateAdminAction).not.toHaveBeenCalled();
    expect(roster()?.status).toBe('active');
  });

  it('CONTROL-5479DFE7DC5D a click outside the panel closes it without touching the admin', async () => {
    seed('active');
    let tree = (await open('active')).tree;
    const [away] = backdrop(tree);
    expect(away.props.className).toContain('fixed inset-0');
    await click(away);
    tree = view('active');
    expect(panel(tree)).toHaveLength(0);
    expect(backdrop(tree)).toHaveLength(0);
    expect(trigger(tree).props['aria-expanded']).toBe(false);
    for (const fn of [deactivateAdminAction, activateAdminAction, revokeAdminAction]) expect(fn).not.toHaveBeenCalled();
    expect(roster()?.status).toBe('active');
    expect(asked).toEqual([]);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-9DE98771795E Deactivate marks this admin inactive, takes away their console grant, says so, closes the menu, and the refreshed row offers Activate', async () => {
    seed('active');
    let tree = (await open('active')).tree;
    expect(allByName(tree, 'Activate')).toHaveLength(0);
    await click(byName(tree, 'Deactivate', 'button'));

    expect(deactivateAdminAction).toHaveBeenCalledTimes(1);
    expect(deactivateAdminAction).toHaveBeenCalledWith(ADMIN_ID);
    expect(roster()?.status).toBe('inactive');
    expect(grants()).toEqual(['lin@example.test']);
    expect(roster(OTHER_ID)?.status).toBe('active');
    expect(db.table('audit_logs').map((r) => r.action)).toEqual(['revoke', 'deactivate']);
    expect(revalidatePath).toHaveBeenCalledWith('/admin/admins');
    expect(h.toasts.success).toEqual(['Admin access updated.']);
    expect(h.toasts.error).toEqual([]);
    expect(asked).toEqual([]);
    expect(panel(view('active'))).toHaveLength(0);

    // The page re-renders the row from the revalidated read.
    tree = (await open(String(roster()?.status))).tree;
    expect(names(tree)).toEqual(['Activate', 'Remove Access']);
  });

  it('CONTROL-9DE98771795E Deactivate of your own entry is refused with the reason, keeps the menu open and leaves the admin active', async () => {
    seed('active');
    gate.user = { id: 'actor-1', email: EMAIL };
    const tree = (await open('active')).tree;
    await click(byName(tree, 'Deactivate', 'button'));
    expect(deactivateAdminAction).toHaveBeenCalledWith(ADMIN_ID);
    expect(h.toasts.error).toEqual(['You can’t remove your own super-admin access.']);
    expect(h.toasts.success).toEqual([]);
    expect(roster()?.status).toBe('active');
    expect(grants()).toContain(EMAIL);
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(panel(view('active'))).toHaveLength(1);
  });

  it('CONTROL-27791EA987B1 Activate puts an inactive admin back, restores their console grant, says so, and the refreshed row offers Deactivate', async () => {
    seed('inactive');
    let tree = (await open('inactive')).tree;
    expect(names(tree)).toEqual(['Activate', 'Remove Access']);
    await click(byName(tree, 'Activate', 'button'));

    expect(activateAdminAction).toHaveBeenCalledTimes(1);
    expect(activateAdminAction).toHaveBeenCalledWith(ADMIN_ID);
    expect(roster()?.status).toBe('active');
    expect(typeof roster()?.last_active_at).toBe('string');
    expect(grants()).toEqual(['lin@example.test', EMAIL]);
    expect(revalidatePath).toHaveBeenCalledWith('/admin/admins');
    expect(h.toasts.success).toEqual(['Admin access updated.']);
    expect(h.toasts.error).toEqual([]);
    expect(panel(view('inactive'))).toHaveLength(0);

    tree = (await open(String(roster()?.status))).tree;
    expect(names(tree)).toEqual(['Deactivate', 'Remove Access']);
  });

  it('CONTROL-27791EA987B1 Activate that throws on the way says it could not update admin access and changes nothing', async () => {
    seed('inactive');
    activateAdminAction.mockRejectedValueOnce(new Error('network down'));
    const tree = (await open('inactive')).tree;
    await click(byName(tree, 'Activate', 'button'));
    expect(activateAdminAction).toHaveBeenCalledWith(ADMIN_ID);
    expect(h.toasts.error).toEqual(['Could not update admin access. Please try again.']);
    expect(h.toasts.success).toEqual([]);
    expect(roster()?.status).toBe('inactive');
    expect(panel(view('inactive'))).toHaveLength(1);
  });

  it('CONTROL-656B65EABAF3 Remove Access asks first, naming the email, and does nothing when the answer is no', async () => {
    seed('active');
    h.confirmAnswer = false;
    const tree = (await open('active')).tree;
    await click(byName(tree, 'Remove Access', 'button'));
    expect(asked).toEqual([{
      title: 'Remove admin access for ada@example.test?',
      body: 'They keep their account and stay in the family — only the admin console closes to them.',
    }]);
    expect(revokeAdminAction).not.toHaveBeenCalled();
    expect(roster()).toBeDefined();
    expect(grants()).toContain(EMAIL);
    expect(h.toasts.success).toEqual([]);
    expect(panel(view('active'))).toHaveLength(1);
  });

  it('CONTROL-656B65EABAF3 Remove Access, once confirmed, deletes this roster entry and its grant, says so and closes the menu', async () => {
    seed('active');
    const tree = (await open('active')).tree;
    await click(byName(tree, 'Remove Access', 'button'));
    expect(asked).toHaveLength(1);
    expect(asked[0].title).toBe('Remove admin access for ada@example.test?');
    expect(revokeAdminAction).toHaveBeenCalledTimes(1);
    expect(revokeAdminAction).toHaveBeenCalledWith(ADMIN_ID);
    expect(roster()).toBeUndefined();
    expect(roster(OTHER_ID)).toBeDefined();
    expect(grants()).toEqual(['lin@example.test']);
    expect(revalidatePath).toHaveBeenCalledWith('/admin/admins');
    expect(h.toasts.success).toEqual(['Admin access updated.']);
    expect(h.toasts.error).toEqual([]);
    expect(panel(view('active'))).toHaveLength(0);
  });

  it('CONTROL-656B65EABAF3 Remove Access refused by the admin gate shows why and keeps the admin', async () => {
    seed('inactive');
    gate.superAdmin = false;
    const tree = (await open('inactive')).tree;
    await click(byName(tree, 'Remove Access', 'button'));
    expect(revokeAdminAction).toHaveBeenCalledWith(ADMIN_ID);
    expect(h.toasts.error).toEqual(['Not authorized.']);
    expect(h.toasts.success).toEqual([]);
    expect(roster()).toBeDefined();
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(panel(view('inactive'))).toHaveLength(1);
  });
});
