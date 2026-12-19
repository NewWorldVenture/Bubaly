// components/admin/super-admin-toggle.tsx: the switch in the Admin column of
// /admin/users. One per row with a login. A built-in (code or env) admin gets a
// locked "Admin (code)" tag instead; everyone else gets a switch that asks,
// then grants or removes the super_admins row through adminSetSuperAdminAction
// (which decides who may, refuses a self-removal and writes the audit row:
// tests/admin-actions-reach-a-gate.test.ts and its neighbours drive it).
//
// The REAL SuperAdminToggle on hook slots. Only the module boundaries are
// stand-ins: the server action, the router, the toast, the browser's own
// confirm and the locale provider (the real en-US catalogue). `useTransition`
// is given a pending flag that holds until the action settles, as React's
// does, so the busy state can be read mid-flight; anything the transition
// throws is kept in `io.escaped`, where React would hand it to the route's
// error boundary.
import { createElement } from 'react';
import { ShieldCheck } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Result = { ok: true } | { ok: false; error: string };
type Input = { email: string; makeAdmin: boolean };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const io = vi.hoisted(() => ({
  pending: false,
  escaped: [] as unknown[],
  calls: [] as { email: string; makeAdmin: boolean }[],
  answer: (async () => ({ ok: true })) as (input: { email: string; makeAdmin: boolean }) => Promise<{ ok: true } | { ok: false; error: string }>,
  asked: [] as string[],
  proceed: true,
  refreshes: 0,
}));

vi.mock('react', async (original) => {
  const slots = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks);
  return {
    ...slots,
    useTransition: () => [io.pending, (run: () => unknown) => {
      io.pending = true;
      // React calls the action at once; only its promise is awaited.
      let running: unknown;
      try { running = run(); } catch (error) { running = Promise.reject(error); }
      return Promise.resolve(running)
        .catch((error: unknown) => { io.escaped.push(error); })
        .finally(() => { io.pending = false; });
    }],
  };
});
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => { io.refreshes += 1; } }) }));
vi.mock('@/app/(app)/admin/actions', () => ({
  adminSetSuperAdminAction: (input: Input) => { io.calls.push(input); return io.answer(input); },
}));

const { SuperAdminToggle } = await import('@/components/admin/super-admin-toggle');

const EMAIL = 'noor.haddad@example.test';
const NAME = `Super-admin for ${EMAIL}`;
type ToggleProps = Parameters<typeof SuperAdminToggle>[0];
const cell = (over: Partial<ToggleProps> = {}) =>
  render(h.hooks, createElement(SuperAdminToggle, { email: EMAIL, isAdmin: false, locked: false, ...over }));
/** The one switch in the cell, found by its accessible name. */
function toggle(over: Partial<ToggleProps> = {}): Node {
  const tree = cell(over);
  const buttons = nodes(tree).filter((node) => node.type === 'button');
  expect(buttons).toHaveLength(1);
  const found = byName(tree, NAME, 'button');
  expect(found).toBe(buttons[0]);
  return found;
}
/** The knob inside the switch: the only thing it draws. */
const knob = (button: Node) => {
  const inside = nodes(button.props.children as Node);
  expect(inside).toHaveLength(1);
  return String(inside[0].props.className);
};

/** An action that stays in flight until the test settles it. */
function inFlight() {
  let finish!: (result: Result) => void;
  const promise = new Promise<Result>((resolve) => { finish = resolve; });
  io.answer = () => promise;
  return { finish };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  io.pending = false;
  io.escaped = [];
  io.calls = [];
  io.asked = [];
  io.proceed = true;
  io.refreshes = 0;
  io.answer = async () => ({ ok: true });
  vi.stubGlobal('window', { confirm: (message: string) => { io.asked.push(message); return io.proceed; } });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the Admin cell of a built-in admin on /admin/users', () => {
  it('a code or env admin is tagged Admin (code), says where that is set, and is given no switch', () => {
    const tree = cell({ isAdmin: true, locked: true });
    expect(text(tree).trim()).toBe('Admin (code)');
    expect(nodes(tree).filter((node) => node.type === 'button')).toEqual([]);
    const tags = nodes(tree).filter((node) => node.type === 'span');
    expect(tags).toHaveLength(1);
    expect(tags[0].props.title).toBe('Set via code / SUPER_ADMIN_EMAILS env');
    expect(tags[0].props.onClick).toBeUndefined();
    // The shield is decoration beside the words, not a control.
    const shields = nodes(tree).filter((node) => node.type === ShieldCheck);
    expect(shields).toHaveLength(1);
    expect(shields[0].props.onClick).toBeUndefined();
  });
});

describe('the super-admin switch on a user row of /admin/users', () => {
  it('the switch is a button named for the user, off and to the left for someone who is not a super-admin', () => {
    const button = toggle({ isAdmin: false });
    expect(button.props.type).toBe('button');
    expect(button.props['aria-label']).toBe(NAME);
    expect(button.props['aria-pressed']).toBe(false);
    expect(button.props.disabled).toBe(false);
    expect(String(button.props.className)).toContain('bg-border');
    expect(String(button.props.className)).not.toContain('bg-brand');
    expect(knob(button)).toContain('left-0.5');
    expect(knob(button)).not.toContain('left-[18px]');
  });

  it('the switch is on and to the right for someone who is a super-admin', () => {
    const button = toggle({ isAdmin: true });
    expect(button.props['aria-pressed']).toBe(true);
    expect(button.props.disabled).toBe(false);
    expect(String(button.props.className)).toContain('bg-brand');
    expect(String(button.props.className)).not.toContain('bg-border');
    expect(knob(button)).toContain('left-[18px]');
    expect(knob(button)).not.toContain('left-0.5');
  });

  it('CONTROL-F0B5EDC71B35 the switch asks to grant, makes the user a super-admin, says so, re-reads the page and shows on', async () => {
    await click(toggle({ isAdmin: false }));
    expect(io.asked).toEqual([`Grant super-admin to ${EMAIL}?`]);
    expect(io.calls).toEqual([{ email: EMAIL, makeAdmin: true }]);
    expect(h.toasts).toEqual({ success: [`${EMAIL} is now a super-admin`], error: [] });
    expect(io.refreshes).toBe(1);
    expect(io.escaped).toEqual([]);
    // On at once, before the page's re-read lands with the new row…
    const shown = toggle({ isAdmin: false });
    expect(shown.props['aria-pressed']).toBe(true);
    expect(knob(shown)).toContain('left-[18px]');
    // …and still on when the re-read brings the row back as a super-admin.
    const after = toggle({ isAdmin: true });
    expect(after.props['aria-pressed']).toBe(true);
    expect(after.props.disabled).toBe(false);
    expect(knob(after)).toContain('left-[18px]');
  });

  it('the switch asks to remove, takes super-admin away from the user, says so, re-reads the page and shows off', async () => {
    await click(toggle({ isAdmin: true }));
    expect(io.asked).toEqual([`Remove super-admin from ${EMAIL}?`]);
    expect(io.calls).toEqual([{ email: EMAIL, makeAdmin: false }]);
    expect(h.toasts).toEqual({ success: [`Removed super-admin from ${EMAIL}`], error: [] });
    expect(io.refreshes).toBe(1);
    expect(io.escaped).toEqual([]);
    const shown = toggle({ isAdmin: true });
    expect(shown.props['aria-pressed']).toBe(false);
    expect(knob(shown)).toContain('left-0.5');
    const after = toggle({ isAdmin: false });
    expect(after.props['aria-pressed']).toBe(false);
    expect(after.props.disabled).toBe(false);
    expect(knob(after)).toContain('left-0.5');
  });

  it('the switch acts on the row it sits in: another user\'s switch asks and writes with that user\'s email', async () => {
    const other = 'tomasz.wrobel@example.test';
    const button = byName(cell({ email: other, isAdmin: true }), `Super-admin for ${other}`, 'button');
    await click(button);
    expect(io.asked).toEqual([`Remove super-admin from ${other}?`]);
    expect(io.calls).toEqual([{ email: other, makeAdmin: false }]);
    expect(h.toasts.success).toEqual([`Removed super-admin from ${other}`]);
  });

  it('the switch changes nothing when the admin answers no to the question', async () => {
    io.proceed = false;
    await click(toggle({ isAdmin: false }));
    expect(io.asked).toEqual([`Grant super-admin to ${EMAIL}?`]);
    expect(io.calls).toEqual([]);
    expect(io.refreshes).toBe(0);
    expect(h.toasts).toEqual({ success: [], error: [] });
    const after = toggle({ isAdmin: false });
    expect(after.props['aria-pressed']).toBe(false);
    expect(after.props.disabled).toBe(false);
  });

  it('the switch shows the new state and is disabled while the change is being saved, and a second press asks and sends nothing', async () => {
    const action = inFlight();
    const pressed = click(toggle({ isAdmin: false }));
    await settle();

    const busy = toggle({ isAdmin: false });
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['aria-pressed']).toBe(true);
    expect(knob(busy)).toContain('left-[18px]');
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(io.refreshes).toBe(0);
    // A second press of the switch as it now stands.
    await click(busy);
    expect(io.asked).toHaveLength(1);
    expect(io.calls).toEqual([{ email: EMAIL, makeAdmin: true }]);

    action.finish({ ok: true });
    await pressed;
    await settle();
    expect(h.toasts.success).toEqual([`${EMAIL} is now a super-admin`]);
    expect(io.refreshes).toBe(1);
    const after = toggle({ isAdmin: true });
    expect(after.props.disabled).toBe(false);
    expect(after.props['aria-pressed']).toBe(true);
  });

  it('the switch goes back to where it was and shows the server\'s reason when a grant is refused, and can be pressed again', async () => {
    io.answer = async () => ({ ok: false, error: 'Enter your two-step code before using the admin console.' });
    await click(toggle({ isAdmin: false }));
    expect(io.calls).toEqual([{ email: EMAIL, makeAdmin: true }]);
    expect(h.toasts).toEqual({ success: [], error: ['Enter your two-step code before using the admin console.'] });
    expect(io.refreshes).toBe(0);
    const back = toggle({ isAdmin: false });
    expect(back.props['aria-pressed']).toBe(false);
    expect(back.props.disabled).toBe(false);
    expect(knob(back)).toContain('left-0.5');

    io.answer = async () => ({ ok: true });
    await click(back);
    expect(io.calls).toEqual([{ email: EMAIL, makeAdmin: true }, { email: EMAIL, makeAdmin: true }]);
    expect(h.toasts.success).toEqual([`${EMAIL} is now a super-admin`]);
    expect(toggle({ isAdmin: true }).props['aria-pressed']).toBe(true);
  });

  it('the switch stays on and shows the server\'s reason when a removal is refused', async () => {
    io.answer = async () => ({ ok: false, error: 'You can’t remove your own super-admin access.' });
    await click(toggle({ isAdmin: true }));
    expect(io.asked).toEqual([`Remove super-admin from ${EMAIL}?`]);
    expect(io.calls).toEqual([{ email: EMAIL, makeAdmin: false }]);
    expect(h.toasts).toEqual({ success: [], error: ['You can’t remove your own super-admin access.'] });
    expect(io.refreshes).toBe(0);
    const back = toggle({ isAdmin: true });
    expect(back.props['aria-pressed']).toBe(true);
    expect(back.props.disabled).toBe(false);
    expect(knob(back)).toContain('left-[18px]');
  });

  it('the switch goes back off and says the access could not be updated when a grant never reaches the server, and can be pressed again', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const offline = new TypeError('Failed to fetch');
    io.answer = async () => { throw offline; };
    let reported: unknown[][];
    try {
      await click(toggle({ isAdmin: false }));
      reported = logged.mock.calls.slice();
    } finally {
      logged.mockRestore();
    }
    expect(io.calls).toEqual([{ email: EMAIL, makeAdmin: true }]);
    // Nothing is left for the route's error boundary, which would replace the whole users page.
    expect(io.escaped).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: ['Could not update super-admin access.'] });
    expect(reported).toEqual([['[super-admin-toggle] request failed', offline]]);
    expect(io.refreshes).toBe(0);
    const back = toggle({ isAdmin: false });
    expect(back.props['aria-pressed']).toBe(false);
    expect(back.props.disabled).toBe(false);
    expect(knob(back)).toContain('left-0.5');

    io.answer = async () => ({ ok: true });
    await click(back);
    expect(io.calls).toEqual([{ email: EMAIL, makeAdmin: true }, { email: EMAIL, makeAdmin: true }]);
    expect(h.toasts.success).toEqual([`${EMAIL} is now a super-admin`]);
    expect(io.refreshes).toBe(1);
  });

  it('the switch stays on and says the access could not be updated when a removal never reaches the server', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    io.answer = async () => { throw new Error('An unexpected response was received from the server.'); };
    let reported: unknown[][];
    try {
      await click(toggle({ isAdmin: true }));
      reported = logged.mock.calls.slice();
    } finally {
      logged.mockRestore();
    }
    expect(io.calls).toEqual([{ email: EMAIL, makeAdmin: false }]);
    expect(io.escaped).toEqual([]);
    expect(reported).toHaveLength(1);
    expect(h.toasts).toEqual({ success: [], error: ['Could not update super-admin access.'] });
    expect(io.refreshes).toBe(0);
    const back = toggle({ isAdmin: true });
    expect(back.props['aria-pressed']).toBe(true);
    expect(back.props.disabled).toBe(false);
    expect(knob(back)).toContain('left-[18px]');
  });

  it('the switch turns on when a re-read of the page says another admin already granted it, and then asks to remove, not to grant again', async () => {
    expect(toggle({ isAdmin: false }).props['aria-pressed']).toBe(false);
    // The same mounted row, handed the page's new answer (a search, a page change, a refresh).
    const reread = toggle({ isAdmin: true });
    expect(reread.props['aria-pressed']).toBe(true);
    expect(String(reread.props.className)).toContain('bg-brand');
    expect(knob(reread)).toContain('left-[18px]');

    await click(reread);
    expect(io.asked).toEqual([`Remove super-admin from ${EMAIL}?`]);
    expect(io.calls).toEqual([{ email: EMAIL, makeAdmin: false }]);
    expect(h.toasts.success).toEqual([`Removed super-admin from ${EMAIL}`]);
    expect(toggle({ isAdmin: true }).props['aria-pressed']).toBe(false);
    expect(toggle({ isAdmin: false }).props['aria-pressed']).toBe(false);
  });

  it('the switch turns off when a re-read of the page says another admin already removed it, and then asks to grant', async () => {
    expect(toggle({ isAdmin: true }).props['aria-pressed']).toBe(true);
    const reread = toggle({ isAdmin: false });
    expect(reread.props['aria-pressed']).toBe(false);
    expect(String(reread.props.className)).toContain('bg-border');
    expect(knob(reread)).toContain('left-0.5');

    await click(reread);
    expect(io.asked).toEqual([`Grant super-admin to ${EMAIL}?`]);
    expect(io.calls).toEqual([{ email: EMAIL, makeAdmin: true }]);
    expect(h.toasts.success).toEqual([`${EMAIL} is now a super-admin`]);
  });

  it('the switch goes back to what the page last said when a change made after a re-read is refused', async () => {
    expect(toggle({ isAdmin: false }).props['aria-pressed']).toBe(false);
    io.answer = async () => ({ ok: false, error: 'Could not update super-admin access.' });
    await click(toggle({ isAdmin: true }));
    expect(io.calls).toEqual([{ email: EMAIL, makeAdmin: false }]);
    expect(h.toasts).toEqual({ success: [], error: ['Could not update super-admin access.'] });
    expect(toggle({ isAdmin: true }).props['aria-pressed']).toBe(true);
  });
});
