// components/app/free-tier-sidebar.tsx — the desktop sidebar every account
// sees. The rail lists the member's pinned services (Bubaly Bot on top, the
// pins, the All Services launcher, then Settings and Help); All Services opens
// the full catalog, plan-gated, where a star pins or unpins one service and the
// header pins every service in the plan, unpins them, or resets the rail to the
// plan default. Pins persist through saveSidebarNavAction.
//
// The REAL FreeTierSidebar, with the real NavEntry / AiAssistantNavButton /
// IntentLink it renders, driven with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the two server actions, the router
// (usePathname, next/link), the Supabase client (the unread badge's realtime
// channel), app context, toast, confirm, the locale provider, the Modal
// primitive, the hover tooltip and the account card.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_SERVICES_BY_HREF, APP_NAV_GROUPS, DEFAULT_SIDEBAR_NAV_KEYS,
} from '@/lib/constants/navigation';
import { SIDEBAR_NAV_EVENT, SIDEBAR_NAV_STORAGE_KEY } from '@/lib/navigation/customize';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const m = vi.hoisted(() => ({
  load: vi.fn(), save: vi.fn(), pathname: '/home',
  asked: [] as { title: string; body?: string }[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/app/(app)/dashboard/navigation-actions', () => ({ loadSidebarPrefs: m.load, saveSidebarNavAction: m.save }));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { m.asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ usePathname: () => m.pathname }));
// The hover card is a portal positioned from getBoundingClientRect: pass the cell through.
vi.mock('@/components/services/service-tooltip', () => ({
  ServiceTooltip: ({ children }: { children: ReactNode }) => children,
  useServiceDescriptions: () => ({}),
}));
vi.mock('@/components/app/sidebar-account', () => ({ SidebarAccount: () => null }));
// The unread badge's realtime channel: inert (no change arrives in these tests).
vi.mock('@/lib/supabase/client', () => {
  const channel: Record<string, unknown> = {};
  channel.on = () => channel;
  channel.subscribe = () => channel;
  return { createClient: () => ({ channel: () => channel, removeChannel: async () => undefined }) };
});

const { FreeTierSidebar } = await import('@/components/app/free-tier-sidebar');

// A Family Basic member (plan 1). Family Autopilot is a Family+ service (locked
// here); Weekly Briefing is switched off (hidden everywhere).
const LOCKED = '/dashboard/autopilot';
const OFF = '/dashboard/weekly-briefing';
// What this member saved: a locked pin, two plain pins and an expandable group.
const REAL_LAYOUT = [LOCKED, '/dashboard/messages', '/dashboard/notes', '/dashboard/meals'];

// Every service the plan unlocks, worked out from the catalog itself.
const IN_PLAN = [...new Set(APP_NAV_GROUPS.flatMap((group) => group.items.map((item) => item.href)))]
  .filter((href) => ALL_SERVICES_BY_HREF.has(href) && href !== LOCKED && href !== OFF);

const onLocked = vi.fn();
let storage: Map<string, string>;
let listeners: Map<string, ((event: Event) => void)[]>;
let broadcasts: { nav: string[]; children: Record<string, string[]> }[];

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.confirmAnswer = true;
  Object.assign(h.app, {
    role: 'parent', isSuperAdmin: false, planLevel: 1, unreadMessages: 3,
    featureTiers: { [LOCKED]: 'plus', [OFF]: 'off' },
  });
  m.pathname = '/home';
  m.asked = [];
  m.load.mockReset().mockResolvedValue({ nav: REAL_LAYOUT, children: null });
  m.save.mockReset().mockResolvedValue({ ok: true });
  onLocked.mockReset();
  storage = new Map();
  listeners = new Map();
  broadcasts = [];
  vi.stubGlobal('window', {
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); } },
    // A same-tab broadcast reaches this tab's own listeners, as in the browser.
    dispatchEvent: (event: CustomEvent) => {
      if (event.type === SIDEBAR_NAV_EVENT) broadcasts.push(event.detail);
      for (const listener of listeners.get(event.type) ?? []) listener(event);
      return true;
    },
    addEventListener: (type: string, listener: (event: Event) => void) => { listeners.set(type, [...(listeners.get(type) ?? []), listener]); },
    removeEventListener: (type: string, listener: (event: Event) => void) => { listeners.set(type, (listeners.get(type) ?? []).filter((l) => l !== listener)); },
  });
  vi.stubGlobal('document', { addEventListener: () => undefined, removeEventListener: () => undefined, visibilityState: 'visible' });
});
afterEach(() => { vi.unstubAllGlobals(); });

const screen = () => render(h.hooks, createElement(FreeTierSidebar, { onLocked }));
/** Mount, and let the authoritative layout read land. */
async function mounted(): Promise<ReactNode> { screen(); await settle(); return screen(); }

const rail = (tree: ReactNode): Node => {
  const nav = nodes(tree).find((node) => node.type === 'nav');
  if (!nav) throw new Error('the sidebar rendered no <nav>');
  return nav;
};
const dialog = (tree: ReactNode): Node | undefined => nodes(tree).find((node) => node.props.role === 'dialog');
const openDialog = (tree: ReactNode): Node => {
  const found = dialog(tree);
  if (!found) throw new Error('All Services is not open');
  return found;
};
const railHrefs = (tree: ReactNode) => nodes(rail(tree)).filter((node) => node.type === 'a').map((node) => node.props.href);

/** Open All Services from the rail's launcher. */
async function allServices(tree: ReactNode): Promise<ReactNode> {
  await click(byName(rail(tree), 'All Services', 'button'));
  return screen();
}
const lastSave = () => m.save.mock.calls.at(-1)?.[0];

describe('the sidebar', () => {
  it('CONTROL-64D3471A7179 Bubaly Bot sits at the top of the rail as a named link to the assistant, marked current on its page', async () => {
    const tree = await mounted();
    const links = nodes(rail(tree)).filter((node) => node.type === 'a');
    const bot = byName(rail(tree), 'Bubaly Bot', 'a');
    expect(links[0]).toBe(bot);
    expect(bot.props.href).toBe('/dashboard/assistant');
    expect(bot.props['aria-current']).toBeUndefined();

    m.pathname = '/dashboard/assistant';
    const onPage = screen();
    expect(byName(rail(onPage), 'Bubaly Bot', 'a').props['aria-current']).toBe('page');
  });

  it('CONTROL-0D54458846BD the pinned entries link to their pages, carry the unread badge, expand a group and send a locked pin to the upgrade prompt', async () => {
    const tree = await mounted();
    // The saved layout, not the plan default: Notes is there, Home is not.
    expect(railHrefs(tree)).toContain('/dashboard/notes');
    expect(railHrefs(tree)).not.toContain('/home');

    const messages = byName(rail(tree), /^Messages/, 'a');
    expect(messages.props.href).toBe('/dashboard/messages');
    expect(text(messages)).toBe('Messages3');

    // A Family+ pin on a Basic plan is a button, not a dead link…
    const locked = byName(rail(tree), 'Family Autopilot', 'button');
    expect(locked.props.type).toBe('button');
    expect(locked.props.title).toBe('Family Autopilot — upgrade to unlock');
    expect(railHrefs(tree)).not.toContain(LOCKED);
    await click(locked);
    expect(onLocked).toHaveBeenCalledTimes(1);
    expect(onLocked.mock.calls[0][0]).toMatchObject({ href: LOCKED });

    // …and an expandable group opens its sub-pages from its chevron.
    expect(railHrefs(tree)).not.toContain('/dashboard/grocery');
    const chevron = byName(rail(tree), 'Expand Meals', 'button');
    expect(chevron.props['aria-expanded']).toBe(false);
    await click(chevron);
    const expanded = screen();
    expect(byName(rail(expanded), 'Collapse Meals', 'button').props['aria-expanded']).toBe(true);
    expect(railHrefs(expanded)).toContain('/dashboard/grocery');
  });

  it('CONTROL-37756CA7C6E9 the All Services launcher opens the full catalog', async () => {
    const tree = await mounted();
    expect(dialog(tree)).toBeUndefined();
    const launcher = byName(rail(tree), 'All Services', 'button');
    await click(launcher);
    const opened = screen();
    expect(openDialog(opened).props['aria-label']).toBe('All Services');
    // The catalog lists services the rail does not carry.
    expect(nodes(openDialog(opened)).some((node) => node.type === 'a' && node.props.href === '/dashboard/pets')).toBe(true);
  });

  it('CONTROL-37141CDAC209 the All Services dialog counts the services in the plan and closes from its own close', async () => {
    const opened = await allServices(await mounted());
    const body = openDialog(opened);
    expect(text(body)).toContain(`${IN_PLAN.length} in your plan`);
    // The switched-off service is not offered at all.
    expect(nodes(body).some((node) => node.props.href === OFF)).toBe(false);

    (body.props.onClose as () => void)();
    const closed = screen();
    expect(dialog(closed)).toBeUndefined();
    expect(byName(rail(closed), 'All Services', 'button')).toBeTruthy();
  });

  it('CONTROL-0038209CF754 the catalog shows the member’s pins starred, and is read-only until their layout has loaded', async () => {
    // The read never answers: every write control in the catalog is held.
    m.load.mockReturnValue(new Promise(() => undefined));
    const pending = await allServices(await mounted());
    const held = openDialog(pending);
    expect(byName(held, 'Pin Pets to sidebar', 'button').props.disabled).toBe(true);
    expect(byName(held, 'Pin all in my plan', 'button').props.disabled).toBe(true);

    resetHookSlots(h.hooks);
    m.load.mockResolvedValue({ nav: REAL_LAYOUT, children: null });
    const ready = openDialog(await allServices(await mounted()));
    const notes = byName(ready, 'Unpin Notes from sidebar', 'button');
    expect(notes.props['aria-pressed']).toBe(true);
    expect(notes.props.disabled).toBe(false);
    expect(byName(ready, 'Pin Pets to sidebar', 'button').props['aria-pressed']).toBe(false);
    expect(byName(ready, 'Pin all in my plan', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-7D0BEEC1BB83 the star pins a service to the rail, unpins it again, and puts it back when the save fails', async () => {
    const opened = await allServices(await mounted());
    const star = byName(openDialog(opened), 'Pin Pets to sidebar', 'button');
    expect(star.props.type).toBe('button');
    expect(star.props.title).toBe('Pin to sidebar');
    expect(railHrefs(opened)).not.toContain('/dashboard/pets');

    await click(star);
    expect(lastSave()).toEqual({ keys: [...REAL_LAYOUT, '/dashboard/pets'] });
    const pinned = screen();
    expect(railHrefs(pinned)).toContain('/dashboard/pets');
    const unstar = byName(openDialog(pinned), 'Unpin Pets from sidebar', 'button');
    expect(unstar.props['aria-pressed']).toBe(true);
    expect(JSON.parse(storage.get(SIDEBAR_NAV_STORAGE_KEY)!)).toEqual([...REAL_LAYOUT, '/dashboard/pets']);

    await click(unstar);
    expect(lastSave()).toEqual({ keys: REAL_LAYOUT });
    const unpinned = screen();
    expect(railHrefs(unpinned)).not.toContain('/dashboard/pets');

    // A save the server refuses: the member is told, and the rail goes back.
    m.save.mockResolvedValueOnce({ ok: false, error: 'Saving is down' });
    await click(byName(openDialog(unpinned), 'Pin Pets to sidebar', 'button'));
    expect(h.toasts.error).toEqual(['Saving is down']);
    const reverted = screen();
    expect(railHrefs(reverted)).not.toContain('/dashboard/pets');
    expect(byName(openDialog(reverted), 'Pin Pets to sidebar', 'button').props['aria-pressed']).toBe(false);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-F89B6AD574D4 Pin all in my plan pins every unlocked service onto the member’s own layout', async () => {
    const opened = await allServices(await mounted());
    const pinAll = byName(openDialog(opened), 'Pin all in my plan', 'button');
    expect(pinAll.props.type).toBe('button');
    expect(pinAll.props.disabled).toBe(false);

    await click(pinAll);
    const expected = [...REAL_LAYOUT, ...IN_PLAN.filter((href) => !REAL_LAYOUT.includes(href))];
    expect(lastSave()).toEqual({ keys: expected });
    // The locked Family+ service is not pinned a second time, nor dropped.
    expect(expected.filter((href) => href === LOCKED)).toHaveLength(1);
    expect(h.toasts.success).toEqual([`Pinned ${IN_PLAN.length} services to your sidebar.`]);

    const after = screen();
    expect(railHrefs(after)).toContain('/dashboard/pets');
    expect(railHrefs(after)).toContain('/dashboard/calendar');
    // Now that everything in the plan is pinned, the next control offers to unpin all.
    expect(byName(openDialog(after), 'Unpin all', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-9C63831D8C88 Unpin these takes the plan’s services off the rail and leaves the locked pin', async () => {
    const opened = await allServices(await mounted());
    const unpin = byName(openDialog(opened), 'Unpin these', 'button');
    expect(unpin.props.type).toBe('button');
    expect(unpin.props.disabled).toBe(false);

    await click(unpin);
    expect(lastSave()).toEqual({ keys: [LOCKED] });
    expect(h.toasts.success).toEqual(['Unpinned those services.']);
    const after = screen();
    expect(railHrefs(after)).not.toContain('/dashboard/notes');
    expect(railHrefs(after)).not.toContain('/dashboard/messages');
    expect(byName(rail(after), 'Family Autopilot', 'button')).toBeTruthy();
    // Nothing in the plan is pinned any more: the control has nothing left to do.
    expect(byName(openDialog(after), 'Unpin these', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-895927940788 Reset puts the rail back to the plan default, and is off when it already is', async () => {
    const opened = await allServices(await mounted());
    const reset = byName(openDialog(opened), 'Reset', 'button');
    expect(reset.props.type).toBe('button');
    expect(reset.props.title).toBe('Reset your sidebar to your plan’s default layout');
    expect(reset.props.disabled).toBe(false);

    await click(reset);
    expect(lastSave()).toEqual({ keys: DEFAULT_SIDEBAR_NAV_KEYS, children: {} });
    expect(h.toasts.success).toEqual(['Sidebar reset to your plan’s default.']);
    const after = screen();
    expect(railHrefs(after)).toContain('/dashboard/calendar');
    expect(railHrefs(after)).not.toContain('/dashboard/notes');
    expect(byName(openDialog(after), 'Reset', 'button').props.disabled).toBe(true);

    // A member who never customized: nothing to reset.
    resetHookSlots(h.hooks);
    m.load.mockResolvedValue({ nav: null, children: null });
    const fresh = openDialog(await allServices(await mounted()));
    expect(byName(fresh, 'Reset', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-0B042F42C6E6 a locked service in the catalog closes the dialog and opens the upgrade prompt for it', async () => {
    const opened = await allServices(await mounted());
    const locked = allByName(openDialog(opened), 'Family Autopilot', 'button');
    expect(locked).toHaveLength(1);
    expect(locked[0].props.title).toBe('Family Autopilot — upgrade to unlock');
    // A locked service cannot be starred.
    expect(allByName(openDialog(opened), /Family Autopilot to sidebar/)).toHaveLength(0);

    await click(locked[0]);
    expect(onLocked).toHaveBeenCalledTimes(1);
    expect(onLocked.mock.calls[0][0]).toMatchObject({ href: LOCKED, label: 'Family Autopilot' });
    expect(dialog(screen())).toBeUndefined();
  });

  it('CONTROL-995FBD958763 an unlocked service in the catalog links to its page and closes the dialog', async () => {
    const opened = await allServices(await mounted());
    const pets = byName(openDialog(opened), 'Pets', 'a');
    expect(pets.props.href).toBe('/dashboard/pets');

    await click(pets);
    expect(dialog(screen())).toBeUndefined();
    expect(onLocked).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
  });

  it('CONTROL-53906181CDFA the footer always links to Settings and Help & Support', async () => {
    m.load.mockResolvedValue({ nav: [LOCKED], children: null });
    const tree = await mounted();
    const all = nodes(rail(tree));
    const launcher = byName(rail(tree), 'All Services', 'button');
    const settings = byName(rail(tree), 'Settings', 'a');
    const help = byName(rail(tree), 'Help & Support', 'a');
    expect(settings.props.href).toBe('/dashboard/settings');
    expect(help.props.href).toBe('/dashboard/more');
    expect(at(all, launcher)).toBeLessThan(at(all, settings));
    expect(at(all, settings)).toBeLessThan(at(all, help));
    expect(String(settings.props.className)).not.toContain('bg-brand/15');

    m.pathname = '/dashboard/settings/profile';
    expect(String(byName(rail(screen()), 'Settings', 'a').props.className)).toContain('bg-brand/15');
  });

  it('Reset asks before it replaces the member’s layout, and keeps the layout when they decline', async () => {
    const opened = await allServices(await mounted());
    h.confirmAnswer = false;
    await click(byName(openDialog(opened), 'Reset', 'button'));
    expect(m.asked).toEqual([{
      title: 'Reset your sidebar to the default layout?',
      body: 'Your order, the destinations you removed and every sub-page change will be replaced by the default layout.',
    }]);
    expect(m.save).not.toHaveBeenCalled();
    const kept = screen();
    expect(railHrefs(kept)).toContain('/dashboard/notes');
    expect(railHrefs(kept)).not.toContain('/dashboard/calendar');
    expect(h.toasts.success).toEqual([]);

    h.confirmAnswer = true;
    await click(byName(openDialog(kept), 'Reset', 'button'));
    expect(m.asked).toHaveLength(2);
    expect(lastSave()).toEqual({ keys: DEFAULT_SIDEBAR_NAV_KEYS, children: {} });
    expect(railHrefs(screen())).not.toContain('/dashboard/notes');
  });

  it('a reset the server refuses puts the member’s layout back on the rail, so the next pin is added to it and not to the defaults', async () => {
    const SUB_PAGES = { '/dashboard/meals': ['/dashboard/recipes'] };
    m.load.mockResolvedValue({ nav: REAL_LAYOUT, children: SUB_PAGES });
    const opened = await allServices(await mounted());
    m.save.mockResolvedValueOnce({ ok: false, error: 'Saving is down' });

    await click(byName(openDialog(opened), 'Reset', 'button'));
    expect(h.toasts.error).toEqual(['Saving is down']);
    const after = screen();
    expect(railHrefs(after)).toContain('/dashboard/notes');
    expect(railHrefs(after)).not.toContain('/home');
    expect(JSON.parse(storage.get(SIDEBAR_NAV_STORAGE_KEY)!)).toEqual(REAL_LAYOUT);
    expect(broadcasts.at(-1)).toEqual({ nav: REAL_LAYOUT, children: SUB_PAGES });
    expect(byName(openDialog(after), 'Reset', 'button').props.disabled).toBe(false);

    await click(byName(openDialog(after), 'Pin Pets to sidebar', 'button'));
    expect(lastSave()).toEqual({ keys: [...REAL_LAYOUT, '/dashboard/pets'] });
  });
});
