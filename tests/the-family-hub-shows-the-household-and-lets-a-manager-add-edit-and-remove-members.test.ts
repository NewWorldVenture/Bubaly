// components/modules/family-module.tsx — the Family hub. It shows the
// household (profile, cover, member cards, the next calendar events, memory
// highlights, shared-information counts, family info, birthdays, quick
// actions) and lets a manager add, edit and remove members and edit the family
// profile. Every control on the screen and in its four dialogs is driven here
// the way a user would: click, type, pick, submit; and the outcome is read back
// from the database, the server-action call, the screen and the toasts.
//
// The REAL FamilyModule, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the Supabase
// client, the two member server actions, app context (whose `refreshMembers`
// re-reads the roster from the database, as the real one does), toast, the
// locale provider, next/link and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ remove: vi.fn(), update: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/media/family-media-img', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
// The shared ErrorState with its retry button, so the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});
vi.mock('@/app/(app)/family/member-actions', () => ({
  removeFamilyMemberAction: actions.remove,
  updateFamilyMemberAction: actions.update,
}));

const { FamilyModule } = await import('@/components/modules/family-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const notSaved = t('errors.thatChangeWasNotSaved');

/** Hook slots that forget a component the last render did not include: an unmount. */
class MountedSlots extends Map<string, unknown[]> {
  seen = new Set<string>();
  override set(key: string, value: unknown[]) { this.seen.add(key); return super.set(key, value); }
}

let db: ReturnType<typeof createInMemorySupabase>;
let slots: MountedSlots;
/** A database failure for one call: given the table and the builder methods called on it. */
let faultOn: ((table: string, methods: string[]) => typeof fail | null) | null;
let refreshes: number;
let clipboard: ReturnType<typeof vi.fn>;
let keydown: ((event: { key: string }) => void) | null;

const member = (id: string, name: string, role: string, more: Record<string, unknown> = {}) => ({
  id, family_id: FAMILY, display_name: name, role, is_active: true, color: '#6366f1', avatar_url: null,
  birthday: null, email: null, phone: null, updated_at: '2026-09-01T00:00:00.000Z', ...more,
});
const ADA = member('member-1', 'Ada Rivera', 'parent');
const BEN = member('member-2', 'Ben Rivera', 'parent');
const CAL = member('member-3', 'Cal Rivera', 'adult');
const MIA = member('member-4', 'Mia Rivera', 'child', { birthday: '2018-10-12', email: 'mia@example.com', phone: '555-0104' });
const HOME = { id: FAMILY, name: 'Rivera', address: '12 Elm St, Austin, TX 78701', timezone: 'UTC', cover_url: null, family_code: 'RIV-4821' };

const roster = () => db.table('family_members').map((row) => ({ ...row }));
const row = (id: string) => db.table('family_members').find((r) => r.id === id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 15:00Z on 10 Oct is already 11 Oct in Tokyo and still the morning in Los
  // Angeles: the hub's days are the FAMILY's (UTC here), whatever the device.
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  slots = new MountedSlots();
  h.hooks.byPath = slots;
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, made: FaultCall[]) => faultOn?.(table, made.map((call) => call.method)) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  db.seed('families', [HOME]);
  db.seed('family_members', [ADA, BEN, CAL, MIA]);
  refreshes = 0;
  Object.assign(h.app, {
    role: 'parent', planLevel: 0, members: roster(),
    refreshMembers: async () => { refreshes += 1; h.app.members = roster(); },
  });
  actions.remove.mockReset().mockImplementation(async ({ memberId }: { memberId: string }) => {
    await db.from('family_members').update({ is_active: false, role: 'guest' }).eq('id', memberId);
    return { ok: true, loginRevocation: 'not_needed', locationForgotten: true, invitesRevoked: true };
  });
  actions.update.mockReset().mockImplementation(async ({ memberId, changes }: { memberId: string; changes: Record<string, unknown> }) => {
    await db.from('family_members').update(changes).eq('id', memberId);
    return { ok: true };
  });
  clipboard = vi.fn(async () => {});
  vi.stubGlobal('navigator', { clipboard: { writeText: clipboard } });
  keydown = null;
  vi.stubGlobal('window', {
    addEventListener: (type: string, listener: (event: { key: string }) => void) => { if (type === 'keydown') keydown = listener; },
    removeEventListener: () => {},
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

function screen(): ReactNode {
  slots.seen.clear();
  const tree = render(h.hooks, createElement(FamilyModule));
  for (const key of [...slots.keys()]) if (!slots.seen.has(key)) slots.delete(key);
  return tree;
}
/** Mount the hub and wait for its first read, as a page load does. */
async function hub(): Promise<ReactNode> {
  screen();
  await settle();
  return screen();
}
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const dialog = (tree: ReactNode, title: string): Node => {
  const found = dialogs(tree).find((node) => node.props['aria-label'] === title);
  if (!found) throw new Error(`no dialog titled ${title}`);
  return found;
};
/** What the user does to dismiss a dialog: its close button, Escape or the backdrop all call the Modal's onClose. */
const dismiss = (node: Node) => { (node.props.onClose as () => void)(); };
const region = (tree: ReactNode, type: string): Node => {
  const found = nodes(tree).find((node) => node.type === type);
  if (!found) throw new Error(`no <${type}>`);
  return found;
};
const links = (tree: ReactNode, href: string) => nodes(tree).filter((node) => node.type === 'a' && node.props.href === href);
const link = (tree: ReactNode, name: string): Node => byName(tree, name, 'a');
const calls = (table: string, method: string) => h.calls.filter((call) => call.table === table && call.calls.includes(method));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const submitButton = (tree: ReactNode): Node => {
  const buttons = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button');
  expect(buttons).toHaveLength(1);
  return buttons[0];
};

async function open(tree: ReactNode, control: Node): Promise<ReactNode> {
  await click(control);
  return screen();
}
const manage = (tree: ReactNode, name: string) => byName(tree, t('itemAction.manage', { name }), 'button');
/** The open member menu's click-outside scrim: there is one exactly while a menu is open. */
const scrim = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button' && node.props['aria-hidden'] === true);
/** An item of the open member menu (the Family Info card in the right rail has an Edit of its own). */
const menuItem = (tree: ReactNode, name: string): Node => {
  const found = allByName(tree, name, 'button').filter((node) => !nodes(region(tree, 'aside')).includes(node));
  expect(found).toHaveLength(1);
  return found[0];
};
async function openEditMember(name: string): Promise<ReactNode> {
  const menu = await open(await hub(), manage(await hub(), name));
  return open(menu, menuItem(menu, t('family.edit')));
}
async function openRemoveMember(name: string): Promise<ReactNode> {
  const menu = await open(await hub(), manage(await hub(), name));
  return open(menu, menuItem(menu, t('family.remove')));
}
const memberCards = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'p' && typeof node.props.className === 'string' && node.props.className.includes('mt-1 truncate text-sm font-semibold')).map((node) => text(node));

describe('the family hub', () => {
  describe('loading', () => {
    it('CONTROL-D464CA682485 a failed family read shows the error, and its retry reloads the hub', async () => {
      faultOn = (table) => (table === 'families' ? fail : null);
      const broken = await hub();
      expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toBe('Could not load your family hub. Refresh and try again.Try again');
      expect(has(broken, 'Rivera')).toBe(false);

      faultOn = null;
      const before = calls('families', 'select').length;
      await click(byName(broken, 'Try again', 'button'));

      expect(calls('families', 'select')).toHaveLength(before + 1);
      const healed = screen();
      expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
      expect(text(region(healed, 'h2'))).toBe('Rivera');
      expect(memberCards(healed)).toEqual(['Ada Rivera', 'Ben Rivera', 'Cal Rivera', 'Mia Rivera']);
    });
  });

  describe('the header and profile card', () => {
    it('CONTROL-5AE7593F8273 the header Add Member button opens a blank Add Member dialog, and only a manager is offered it', async () => {
      const tree = await hub();
      const opened = await open(tree, byName(region(tree, 'header'), t('family.addMember'), 'button'));
      expect(dialogTitles(opened)).toEqual([t('dialogTitle.addMember')]);
      expect(field(opened, t('family.name')).props.value).toBe('');

      Object.assign(h.app, { role: 'teen' });
      resetHookSlots(h.hooks); h.hooks.byPath = slots = new MountedSlots();
      expect(allByName(await hub(), t('family.addMember'), 'button')).toHaveLength(0);
    });

    it('CONTROL-7B61693E3397 the header Invite Family button opens the invite dialog, for a non-manager too', async () => {
      Object.assign(h.app, { role: 'teen' });
      const tree = await hub();
      const opened = await open(tree, byName(region(tree, 'header'), t('family.inviteFamily'), 'button'));
      expect(dialogTitles(opened)).toEqual([t('family.inviteFamily')]);
    });

    it('CONTROL-E429F4A67DE9 the Edit Family Profile button opens the family profile dialog, and only a manager is offered it', async () => {
      const tree = await hub();
      const opened = await open(tree, byName(tree, t('family.editFamilyProfile'), 'button'));
      expect(dialogTitles(opened)).toEqual([t('family.editFamilyProfile')]);
      expect(field(opened, t('family.familyName')).props.value).toBe('Rivera');

      Object.assign(h.app, { role: 'caregiver' });
      resetHookSlots(h.hooks); h.hooks.byPath = slots = new MountedSlots();
      expect(allByName(await hub(), t('family.editFamilyProfile'), 'button')).toHaveLength(0);
    });

    it('CONTROL-24C7EA92E552 the dashed Add Member button under the cards opens a blank Add Member dialog, even after an edit was dismissed', async () => {
      const editing = await openEditMember('Mia Rivera');
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editMember')]);
      dismiss(dialog(editing, t('dialogTitle.editMember')));
      const tree = screen();
      expect(dialogs(tree)).toHaveLength(0);

      const both = allByName(tree, t('family.addMember'), 'button');
      expect(both).toHaveLength(2);
      const dashed = both.find((node) => !nodes(region(tree, 'header')).includes(node));
      const opened = await open(tree, dashed!);
      expect(dialogTitles(opened)).toEqual([t('dialogTitle.addMember')]);
      expect(field(opened, t('family.name')).props.value).toBe('');
      expect(field(opened, t('family.role')).props.value).toBe('child');
    });

    it('CONTROL-9B9005CDE107 with more than twelve members the toggle shows them all and then twelve again', async () => {
      const extra = Array.from({ length: 9 }, (_, i) => member(`member-x${i}`, `Kid ${i + 1}`, 'child'));
      db.seed('family_members', extra);
      h.app.members = roster();
      const tree = await hub();
      expect(memberCards(tree)).toHaveLength(12);
      expect(memberCards(tree)).not.toContain('Kid 9');

      const all = await open(tree, byName(tree, 'View all 13 members', 'button'));
      expect(memberCards(all)).toHaveLength(13);
      expect(memberCards(all)).toContain('Kid 9');
      expect(allByName(all, 'View all 13 members', 'button')).toHaveLength(0);

      const fewer = await open(all, byName(all, 'Show fewer', 'button'));
      expect(memberCards(fewer)).toHaveLength(12);
      expect(allByName(fewer, 'View all 13 members', 'button')).toHaveLength(1);
    });
  });

  describe("a member card's menu", () => {
    it("CONTROL-05703FFE79AE the Manage button, named for its member, opens that member's menu and closes it again", async () => {
      const tree = await hub();
      expect(scrim(tree)).toHaveLength(0);
      const menu = await open(tree, manage(tree, 'Mia Rivera'));
      expect(scrim(menu)).toHaveLength(1);
      expect(text(menuItem(menu, t('family.edit'))).trim()).toBe('Edit');
      expect(text(menuItem(menu, t('family.remove'))).trim()).toBe('Remove');

      // A second member's button moves the one open menu to that member.
      const moved = await open(menu, manage(menu, 'Cal Rivera'));
      expect(scrim(moved)).toHaveLength(1);
      const edit = await open(moved, menuItem(moved, t('family.edit')));
      expect(field(edit, t('family.name')).props.value).toBe('Cal Rivera');
      dismiss(dialog(edit, t('dialogTitle.editMember')));

      const reopened = await open(screen(), manage(screen(), 'Cal Rivera'));
      expect(scrim(reopened)).toHaveLength(1);
      const closed = await open(reopened, manage(reopened, 'Cal Rivera'));
      expect(scrim(closed)).toHaveLength(0);

      // Escape closes it for a keyboard user.
      const again = await open(closed, manage(closed, 'Mia Rivera'));
      expect(scrim(again)).toHaveLength(1);
      expect(keydown).toBeTypeOf('function');
      keydown!({ key: 'Escape' });
      expect(scrim(screen())).toHaveLength(0);

      // Someone who cannot manage the family is offered no menu at all.
      Object.assign(h.app, { role: 'teen' });
      resetHookSlots(h.hooks); h.hooks.byPath = slots = new MountedSlots();
      expect(allByName(await hub(), /^Manage /, 'button')).toHaveLength(0);
    });

    it('CONTROL-2EC1F9785B8E a click outside the open menu closes it without choosing anything', async () => {
      const tree = await hub();
      const menu = await open(tree, manage(tree, 'Mia Rivera'));
      const [outside] = scrim(menu);
      expect(outside.props.tabIndex).toBe(-1);

      const closed = await open(menu, outside);
      expect(scrim(closed)).toHaveLength(0);
      expect(dialogs(closed)).toHaveLength(0);
      expect(allByName(closed, t('family.remove'), 'button')).toHaveLength(0);
      expect(actions.remove).not.toHaveBeenCalled();
    });

    it("CONTROL-71BBEEB796C7 the menu's Edit opens the Edit Member dialog filled with that member and closes the menu", async () => {
      const editing = await openEditMember('Mia Rivera');
      expect(scrim(editing)).toHaveLength(0);
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editMember')]);
      expect(field(editing, t('family.name')).props.value).toBe('Mia Rivera');
      expect(field(editing, t('family.role')).props.value).toBe('child');
      expect(field(editing, t('family.birthday')).props.value).toBe('2018-10-12');
      expect(field(editing, t('family.email')).props.value).toBe('mia@example.com');
      expect(field(editing, t('family.phone')).props.value).toBe('555-0104');
    });

    it("CONTROL-1292EDB821A6 the menu's Remove asks about that member, and an adult is not offered it for a parent", async () => {
      const asking = await openRemoveMember('Mia Rivera');
      expect(scrim(asking)).toHaveLength(0);
      expect(dialogTitles(asking)).toEqual([t('family.removeMember')]);
      expect(text(dialog(asking, t('family.removeMember')))).toContain('Mia Rivera');
      expect(actions.remove).not.toHaveBeenCalled();

      Object.assign(h.app, { role: 'adult' });
      resetHookSlots(h.hooks); h.hooks.byPath = slots = new MountedSlots();
      const tree = await hub();
      const parentMenu = await open(tree, manage(tree, 'Ben Rivera'));
      expect(text(menuItem(parentMenu, t('family.edit'))).trim()).toBe('Edit');
      expect(allByName(parentMenu, t('family.remove'), 'button')).toHaveLength(0);
      const childMenu = await open(parentMenu, manage(parentMenu, 'Mia Rivera'));
      expect(allByName(childMenu, t('family.remove'), 'button')).toHaveLength(1);
    });
  });

  describe('the calendar and highlights cards', () => {
    const seedCalendar = () => db.seed('calendar_events', [
      { id: 'event-0', family_id: FAMILY, title: 'Already over', starts_at: '2026-10-10T09:00:00Z', ends_at: null, all_day: false, assignee_id: null },
      { id: 'event-1', family_id: FAMILY, title: 'Piano lesson', starts_at: '2026-10-10T18:30:00Z', ends_at: null, all_day: false, assignee_id: 'member-4' },
      { id: 'event-2', family_id: FAMILY, title: 'School holiday', starts_at: '2026-10-11T00:00:00Z', ends_at: null, all_day: true, assignee_id: null },
      { id: 'event-3', family_id: FAMILY, title: 'Dentist', starts_at: '2026-10-20T14:00:00Z', ends_at: null, all_day: false, assignee_id: null },
    ]);

    it('CONTROL-E0AA949A7AFD the View Calendar link in the calendar card goes to the calendar', async () => {
      const tree = await hub();
      expect(has(tree, t('family.nothingScheduledYet'))).toBe(true);
      expect(link(tree, t('family.viewCalendar')).props.href).toBe('/dashboard/calendar');
    });

    it("CONTROL-CF53AC8088A5 each upcoming event is a link to the calendar showing its title, the family's day and time, and who it is for", async () => {
      seedCalendar();
      const tree = await hub();
      const rows = links(tree, '/dashboard/calendar').filter((node) => nodes(node).some((inner) => inner.type === 'p'));
      expect(rows.map((node) => nodes(node).filter((inner) => inner.type === 'p').map((p) => text(p).replace(/\s/g, ' ')))).toEqual([
        ['Piano lesson', 'Today · 6:30 PM'],
        ['School holiday', 'Tomorrow · All Day'],
        ['Dentist', 'Oct 20 · 2:00 PM'],
      ]);
      expect(text(rows[0])).toContain('Mia');
      expect(text(rows[0])).not.toContain('Mia Rivera');
      expect(has(tree, 'Already over')).toBe(false);
      expect(has(tree, t('family.nothingScheduledYet'))).toBe(false);
    });

    it('CONTROL-5E1688204A8B the View full calendar link goes to the calendar', async () => {
      expect(link(await hub(), t('family.viewFullCalendar')).props.href).toBe('/dashboard/calendar');
    });

    it('CONTROL-72A01EFAD5D0 the highlights card View all link goes to memories', async () => {
      const tree = await hub();
      expect(has(tree, t('family.noHighlightsYet'))).toBe(true);
      const viewAll = allByName(tree, t('family.viewAll'), 'a').filter((node) => node.props.href === '/dashboard/memories');
      expect(viewAll).toHaveLength(1);
    });

    it('CONTROL-E8416717E977 each highlight album is a link to memories showing its cover, name and date', async () => {
      db.seed('family_albums', [
        { id: 'album-1', family_id: FAMILY, name: 'Beach week', cover_url: 'https://img.example/beach.jpg', kind: 'highlight', created_at: '2026-08-02T12:00:00Z' },
        { id: 'album-2', family_id: FAMILY, name: 'Everyday', cover_url: null, kind: 'album', created_at: '2026-09-02T12:00:00Z' },
        { id: 'album-3', family_id: FAMILY, name: 'First day of school', cover_url: null, kind: 'highlight', created_at: '2026-09-03T12:00:00Z' },
      ]);
      const tree = await hub();
      const albums = links(tree, '/dashboard/memories').filter((node) => nodes(node).some((inner) => inner.type === 'p'));
      // Newest first, and only the albums marked as highlights while there are any.
      expect(albums.map((node) => nodes(node).filter((inner) => inner.type === 'p').map((p) => text(p)))).toEqual([
        ['First day of school', 'Sep 3, 2026'],
        ['Beach week', 'Aug 2, 2026'],
      ]);
      const cover = nodes(albums[1]).find((node) => node.type === 'img');
      expect(cover?.props).toMatchObject({ src: 'https://img.example/beach.jpg', alt: 'Beach week' });
      expect(nodes(albums[0]).find((node) => node.type === 'img')).toBeUndefined();
      expect(has(tree, t('family.noHighlightsYet'))).toBe(false);
    });

    it('CONTROL-B4D355581E6F the Add Memory link goes to the new-memory page', async () => {
      expect(link(await hub(), t('family.addMemory')).props.href).toBe('/dashboard/memories/create');
    });
  });

  describe('shared information', () => {
    it('CONTROL-D2DEAACA904F each shared-information card links to its own page and shows what the family has there', async () => {
      db.seed('family_contacts', [
        { family_id: FAMILY, is_emergency: true }, { family_id: FAMILY, is_emergency: true }, { family_id: FAMILY, is_emergency: false },
      ]);
      db.seed('documents', [{ family_id: FAMILY }]);
      db.seed('notes', [{ family_id: FAMILY }, { family_id: FAMILY }, { family_id: FAMILY }]);
      db.seed('medical_profiles', [{ family_id: FAMILY }, { family_id: FAMILY }, { family_id: FAMILY }, { family_id: FAMILY }]);
      db.seed('family_credentials', [
        { family_id: FAMILY, deleted_at: null }, { family_id: FAMILY, deleted_at: null }, { family_id: FAMILY, deleted_at: null },
        { family_id: FAMILY, deleted_at: null }, { family_id: FAMILY, deleted_at: null }, { family_id: FAMILY, deleted_at: '2026-09-01T00:00:00Z' },
      ]);
      const main = region(await hub(), 'div');
      const cards = nodes(main).filter((node) => node.type === 'a' && nodes(node).filter((inner) => inner.type === 'p').length === 2 && nodes(node).some((inner) => inner.type === 'span' && text(inner) === t('family.view')));
      expect(cards.map((node) => [node.props.href, ...nodes(node).filter((inner) => inner.type === 'p').map((p) => text(p))])).toEqual([
        ['/dashboard/contacts', t('familyModule.shared.emergencyContacts.label'), CARD_COUNTS[0]],
        ['/dashboard/documents', t('familyModule.shared.importantDocuments.label'), CARD_COUNTS[1]],
        ['/dashboard/notes', t('familyModule.shared.familyRules.label'), CARD_COUNTS[2]],
        ['/dashboard/passwords', t('familyModule.shared.wifiPasswords.label'), CARD_COUNTS[3]],
        ['/dashboard/health', t('familyModule.shared.medicalInfo.label'), CARD_COUNTS[4]],
      ]);
    });
  });

  describe('the family info card', () => {
    it("CONTROL-1AE1CF5E2533 the Family Info card's Edit opens the family profile dialog, and only a manager is offered it", async () => {
      const tree = await hub();
      const opened = await open(tree, byName(region(tree, 'aside'), t('family.edit'), 'button'));
      expect(dialogTitles(opened)).toEqual([t('family.editFamilyProfile')]);
      expect(field(opened, t('family.address')).props.value).toBe('12 Elm St, Austin, TX 78701');

      Object.assign(h.app, { role: 'guest' });
      resetHookSlots(h.hooks); h.hooks.byPath = slots = new MountedSlots();
      expect(allByName(region(await hub(), 'aside'), t('family.edit'), 'button')).toHaveLength(0);
    });

    it('CONTROL-C7CA4EBF1D03 the copy button, named Copy family code, copies the code and says so, or says it could not', async () => {
      const tree = await hub();
      const copy = byName(tree, t('family.copyFamilyCode'), 'button');
      expect(text(copy).trim()).toBe('');
      await click(copy);
      expect(clipboard.mock.calls).toEqual([['RIV-4821']]);
      expect(h.toasts).toEqual({ success: [t('familyModule.familyCodeCopied')], error: [] });

      clipboard.mockRejectedValueOnce(new Error('denied'));
      await click(byName(screen(), t('family.copyFamilyCode'), 'button'));
      expect(h.toasts).toEqual({ success: [t('familyModule.familyCodeCopied')], error: [t('familyModule.couldNotCopyTheCode')] });

      // A family with no code is offered nothing to copy.
      db.table('families')[0].family_code = null;
      resetHookSlots(h.hooks); h.hooks.byPath = slots = new MountedSlots();
      expect(allByName(await hub(), t('family.copyFamilyCode'), 'button')).toHaveLength(0);
    });
  });

  describe('the birthdays card', () => {
    it('CONTROL-149587AA0127 the birthdays card View all link goes to the calendar', async () => {
      const tree = await hub();
      const viewAll = allByName(region(tree, 'aside'), t('family.viewAll'), 'a');
      expect(viewAll).toHaveLength(1);
      expect(viewAll[0].props.href).toBe('/dashboard/calendar');
      // The next birthday is counted from the family's day, not the device's.
      expect(text(region(tree, 'aside'))).toContain(`${t('family.turns')} 8 in 2 days`);
      expect(text(region(tree, 'aside'))).toContain('Oct 12');
    });

    it('CONTROL-D7CC06764FBE the Add to Calendar link goes to the calendar', async () => {
      expect(link(await hub(), t('family.addToCalendar')).props.href).toBe('/dashboard/calendar');
    });
  });

  describe('quick actions', () => {
    it('CONTROL-E5539D5FBEAA the Invite Family Member quick action opens the invite dialog', async () => {
      const tree = await hub();
      const opened = await open(tree, byName(region(tree, 'aside'), t('family.inviteFamilyMember'), 'button'));
      expect(dialogTitles(opened)).toEqual([t('family.inviteFamily')]);
    });

    it('CONTROL-A6FC1A211CD7 the Manage Permissions quick link goes to family permissions', async () => {
      expect(link(region(await hub(), 'aside'), t('family.managePermissions')).props.href).toBe('/family/permissions');
    });

    it('CONTROL-30B14F38E5C5 the Family Settings quick link goes to settings', async () => {
      expect(link(region(await hub(), 'aside'), t('family.familySettings')).props.href).toBe('/dashboard/settings');
    });

    it('CONTROL-D525B0679E14 the View Family Activity quick link goes to family activity', async () => {
      expect(link(region(await hub(), 'aside'), t('family.viewFamilyActivity')).props.href).toBe('/family/activity');
    });

    it('CONTROL-8BFD1C22C904 the Emergency Contacts quick link goes to contacts', async () => {
      expect(link(region(await hub(), 'aside'), t('family.emergencyContacts')).props.href).toBe('/dashboard/contacts');
    });

    it('CONTROL-0A96DCECA287 every quick link is an anchor named by its own label, in the order shown', async () => {
      const aside = region(await hub(), 'aside');
      const quick = nodes(aside).filter((node) => node.type === 'a' && typeof node.props.className === 'string' && node.props.className.includes('px-3 py-2.5'));
      expect(quick.map((node) => [text(node).trim(), node.props.href])).toEqual([
        [t('family.managePermissions'), '/family/permissions'],
        [t('family.familySettings'), '/dashboard/settings'],
        [t('family.viewFamilyActivity'), '/family/activity'],
        [t('family.emergencyContacts'), '/dashboard/contacts'],
      ]);
    });
  });

  describe('the add / edit member dialog', () => {
    const openAdd = async () => {
      const tree = await hub();
      return open(tree, byName(region(tree, 'header'), t('family.addMember'), 'button'));
    };

    it('CONTROL-9E6F3459BFAE a saved member closes the dialog, re-reads the roster and shows the new card', async () => {
      const adding = await openAdd();
      change(field(adding, t('family.name')), 'Noor Rivera');
      await submit(form(screen()));

      expect(refreshes).toBe(1);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(memberCards(after)).toEqual(['Ada Rivera', 'Ben Rivera', 'Cal Rivera', 'Mia Rivera', 'Noor Rivera']);
      expect(has(after, `5 ${t('family.member')}s`)).toBe(true);
    });

    it("CONTROL-1DF3ADC50414 the dialog is titled Add Member or Edit Member, and closing it drops what was typed and who was being edited", async () => {
      const adding = await openAdd();
      expect(dialogTitles(adding)).toEqual([t('dialogTitle.addMember')]);
      change(field(adding, t('family.name')), 'Never saved');
      dismiss(dialog(screen(), t('dialogTitle.addMember')));
      const closed = screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(db.table('family_members')).toHaveLength(4);

      const menu = await open(closed, manage(closed, 'Cal Rivera'));
      const editing = await open(menu, menuItem(menu, t('family.edit')));
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editMember')]);
      expect(field(editing, t('family.name')).props.value).toBe('Cal Rivera');
      dismiss(dialog(editing, t('dialogTitle.editMember')));
      expect(dialogs(screen())).toHaveLength(0);

      const again = await open(screen(), byName(region(screen(), 'header'), t('family.addMember'), 'button'));
      expect(dialogTitles(again)).toEqual([t('dialogTitle.addMember')]);
      expect(field(again, t('family.name')).props.value).toBe('');
      expect(actions.update).not.toHaveBeenCalled();
    });

    it('CONTROL-90A299E1A612 submitting the form adds a member to this family, or sends an edit of the opened member to the server', async () => {
      const adding = await openAdd();
      change(field(adding, t('family.name')), '  Noor Rivera  ');
      await submit(form(screen()));
      const added = db.table('family_members').find((r) => r.display_name === 'Noor Rivera');
      expect(added).toMatchObject({ family_id: FAMILY, is_active: true, role: 'child', birthday: null, email: null, phone: null });
      expect(added?.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(h.toasts).toEqual({ success: [t('familyModule.memberAdded')], error: [] });
      expect(actions.update).not.toHaveBeenCalled();

      const menu = await open(screen(), manage(screen(), 'Mia Rivera'));
      const editing = await open(menu, menuItem(menu, t('family.edit')));
      change(field(editing, t('family.name')), 'Mia R.');
      await submit(form(screen()));
      expect(actions.update.mock.calls).toEqual([[{
        memberId: 'member-4', expectedUpdatedAt: '2026-09-01T00:00:00.000Z',
        changes: { display_name: 'Mia R.', role: 'child', birthday: '2018-10-12', email: 'mia@example.com', phone: '555-0104' },
      }]]);
      expect(calls('family_members', 'insert')).toHaveLength(1);
      expect(h.toasts.success).toEqual([t('familyModule.memberAdded'), t('familyModule.memberUpdated')]);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(memberCards(after)).toContain('Mia R.');
      expect(memberCards(after)).not.toContain('Mia Rivera');
    });

    it('a refused or failed save says so, saves nothing and keeps the dialog open', async () => {
      const adding = await openAdd();
      change(field(adding, t('family.name')), 'Noor Rivera');
      faultOn = (table, methods) => (table === 'family_members' && methods.includes('insert') ? fail : null);
      await submit(form(screen()));
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.addMember')]);
      expect(submitButton(screen()).props.disabled).toBe(false);
      expect(refreshes).toBe(0);
      faultOn = null;
      dismiss(dialog(screen(), t('dialogTitle.addMember')));

      const menu = await open(screen(), manage(screen(), 'Mia Rivera'));
      const editing = await open(menu, menuItem(menu, t('family.edit')));
      change(field(editing, t('family.name')), 'Mia R.');
      actions.update.mockResolvedValueOnce({ ok: false, error: 'Someone else changed this member.' });
      await submit(form(screen()));
      actions.update.mockRejectedValueOnce(new Error('network'));
      await submit(form(screen()));
      expect(h.toasts).toEqual({ success: [], error: [failed, 'Someone else changed this member.', notSaved] });
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.editMember')]);
      expect(submitButton(screen()).props.disabled).toBe(false);
      expect(row('member-4')?.display_name).toBe('Mia Rivera');
      expect(refreshes).toBe(0);

      // The role change stood but an invite they sent could not be revoked: said, and the dialog closes.
      actions.update.mockResolvedValueOnce({ ok: true, invitesRevoked: false });
      await submit(form(screen()));
      expect(h.toasts.error[3]).toBe(t('familyModule.roleChangedButInviteStillOpen'));
      expect(h.toasts.success).toEqual([]);
      expect(dialogs(screen())).toHaveLength(0);
      expect(refreshes).toBe(1);
    });

    it('CONTROL-8B7B99F24F87 the required Name field is saved trimmed as the display name', async () => {
      const adding = await openAdd();
      const name = field(adding, t('family.name'));
      expect(name.props).toMatchObject({ required: true, value: '' });
      expect(name.props.type).toBeUndefined();
      change(name, '  Zed Okafor ');
      expect(field(screen(), t('family.name')).props.value).toBe('  Zed Okafor ');
      await submit(form(screen()));
      expect(db.table('family_members').map((r) => r.display_name)).toContain('Zed Okafor');
      expect(memberCards(screen())).toContain('Zed Okafor');
    });

    it('CONTROL-3E8CC9293022 the Role select offers the roles this actor may give and saves the one picked', async () => {
      const adding = await openAdd();
      const role = field(adding, t('family.role'));
      expect(role.type).toBe('select');
      expect(optionValues(role)).toEqual(['parent', 'adult', 'teen', 'child', 'caregiver', 'guest']);
      expect(role.props.value).toBe('child');
      change(field(adding, t('family.name')), 'Gran Rivera');
      change(role, 'caregiver');
      expect(field(screen(), t('family.role')).props.value).toBe('caregiver');
      await submit(form(screen()));
      expect(db.table('family_members').find((r) => r.display_name === 'Gran Rivera')?.role).toBe('caregiver');
      const card = nodes(screen()).find((node) => node.type === 'div' && node.key === db.table('family_members').find((r) => r.display_name === 'Gran Rivera')?.id);
      expect(text(card)).toContain(t('familyModule.role.caregiver'));

      // An adult may not make a parent, and may not change a parent's role.
      Object.assign(h.app, { role: 'adult' });
      resetHookSlots(h.hooks); h.hooks.byPath = slots = new MountedSlots();
      const asAdult = await openAdd();
      expect(optionValues(field(asAdult, t('family.role')))).toEqual(['adult', 'teen', 'child', 'caregiver', 'guest']);
      dismiss(dialog(asAdult, t('dialogTitle.addMember')));
      const menu = await open(screen(), manage(screen(), 'Ben Rivera'));
      const parent = await open(menu, menuItem(menu, t('family.edit')));
      expect(optionValues(field(parent, t('family.role')))).toEqual(['parent']);
    });

    it('a member who signs in with a kid PIN is not offered parent or adult', async () => {
      db.seed('child_logins', [{ id: 'login-1', member_id: 'member-4', family_id: FAMILY }]);
      const menu = await open(await hub(), manage(await hub(), 'Mia Rivera'));
      await click(menuItem(menu, t('family.edit')));
      screen();
      await settle();
      const editing = screen();
      expect(optionValues(field(editing, t('family.role')))).toEqual(['teen', 'child', 'caregiver', 'guest']);
    });

    it('CONTROL-97FFC5BFF3C0 the Birthday date field is saved, and the card shows the age it gives', async () => {
      const adding = await openAdd();
      const birthday = field(adding, t('family.birthday'));
      expect(birthday.props).toMatchObject({ type: 'date', value: '' });
      change(field(adding, t('family.name')), 'Otis Rivera');
      change(birthday, '2015-03-09');
      expect(field(screen(), t('family.birthday')).props.value).toBe('2015-03-09');
      await submit(form(screen()));
      const saved = db.table('family_members').find((r) => r.display_name === 'Otis Rivera');
      expect(saved?.birthday).toBe('2015-03-09');
      const card = nodes(screen()).find((node) => node.type === 'div' && node.key === saved?.id);
      expect(text(card)).toContain(`${t('familyModule.role.kid')} · 11`);
    });

    it('CONTROL-22685339A9AE the Email field is saved trimmed and shown on the card', async () => {
      const adding = await openAdd();
      const email = field(adding, t('family.email'));
      expect(email.props).toMatchObject({ type: 'email', value: '' });
      change(field(adding, t('family.name')), 'Pat Rivera');
      change(email, ' pat@example.com ');
      await submit(form(screen()));
      const saved = db.table('family_members').find((r) => r.display_name === 'Pat Rivera');
      expect(saved?.email).toBe('pat@example.com');
      expect(text(nodes(screen()).find((node) => node.type === 'div' && node.key === saved?.id))).toContain('pat@example.com');
    });

    it('CONTROL-2B59C2E2388D the Phone field is saved trimmed and shown on the card', async () => {
      const adding = await openAdd();
      const phone = field(adding, t('family.phone'));
      expect(phone.props.value).toBe('');
      change(field(adding, t('family.name')), 'Quinn Rivera');
      change(phone, ' (555) 555-0199 ');
      await submit(form(screen()));
      const saved = db.table('family_members').find((r) => r.display_name === 'Quinn Rivera');
      expect(saved?.phone).toBe('(555) 555-0199');
      expect(text(nodes(screen()).find((node) => node.type === 'div' && node.key === saved?.id))).toContain('(555) 555-0199');
    });

    it("CONTROL-2879BF7D74D5 the form's submit button reads Add Member or Save Changes and is disabled until there is a name", async () => {
      const adding = await openAdd();
      const blank = submitButton(adding);
      expect(blank.props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': false });
      expect(text(blank)).toBe('Add Member');
      await submit(form(adding));
      expect(db.table('family_members')).toHaveLength(4);
      expect(h.toasts).toEqual({ success: [], error: [] });

      change(field(adding, t('family.name')), '   ');
      expect(submitButton(screen()).props.disabled).toBe(true);
      change(field(screen(), t('family.name')), 'Rae');
      expect(submitButton(screen()).props.disabled).toBe(false);
      dismiss(dialog(screen(), t('dialogTitle.addMember')));

      const menu = await open(screen(), manage(screen(), 'Mia Rivera'));
      const editing = await open(menu, menuItem(menu, t('family.edit')));
      expect(submitButton(editing).props).toMatchObject({ type: 'submit', disabled: false });
      expect(text(submitButton(editing))).toBe('Save Changes');
    });
  });

  describe('the family profile dialog', () => {
    const openProfile = async () => {
      const tree = await hub();
      return open(tree, byName(tree, t('family.editFamilyProfile'), 'button'));
    };

    it('CONTROL-D95314F6C141 a saved profile closes the dialog and the hub shows the new family at once', async () => {
      const editing = await openProfile();
      change(field(editing, t('family.familyName')), 'Rivera-Okafor');
      change(field(editing, t('family.address')), '9 Oak Ave, Denver, CO 80202');
      await submit(form(screen()));

      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(text(region(after, 'h2'))).toBe('Rivera-Okafor');
      expect(has(after, `4 ${t('family.member')}s · Denver, CO`)).toBe(true);
      expect(text(region(after, 'aside'))).toContain('9 Oak Ave, Denver, CO 80202');
      expect(text(region(after, 'aside'))).not.toContain('12 Elm St');
    });

    it('CONTROL-246181907C29 the dialog is titled Edit Family Profile, and closing it saves nothing and drops what was typed', async () => {
      const editing = await openProfile();
      expect(dialogTitles(editing)).toEqual([t('family.editFamilyProfile')]);
      change(field(editing, t('family.familyName')), 'Never saved');
      dismiss(dialog(screen(), t('family.editFamilyProfile')));
      const closed = screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(db.table('families')[0].name).toBe('Rivera');
      expect(calls('families', 'update')).toHaveLength(0);

      const again = await open(closed, byName(closed, t('family.editFamilyProfile'), 'button'));
      expect(field(again, t('family.familyName')).props.value).toBe('Rivera');
    });

    it('CONTROL-DBA525218212 submitting the form updates this family only and says so, and a refused or failed save is reported', async () => {
      db.seed('families', [{ id: 'other-family', name: 'Okafor', address: null, timezone: 'UTC', cover_url: null, family_code: 'OKA-1' }]);
      const editing = await openProfile();
      change(field(editing, t('family.familyName')), 'Rivera-Okafor');

      faultOn = (table, methods) => (table === 'families' && methods.includes('update') ? fail : null);
      await submit(form(screen()));
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(dialogTitles(screen())).toEqual([t('family.editFamilyProfile')]);
      expect(submitButton(screen()).props.disabled).toBe(false);
      faultOn = null;

      await submit(form(screen()));
      expect(db.table('families').map((r) => r.name)).toEqual(['Rivera-Okafor', 'Okafor']);
      expect(db.table('families')[0]).toMatchObject({ address: '12 Elm St, Austin, TX 78701', timezone: 'UTC', cover_url: null, family_code: 'RIV-4821' });
      expect(h.toasts.success).toEqual([t('familyModule.familyProfileUpdated')]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('a save the database matched to no row is reported as not saved', async () => {
      const editing = await openProfile();
      change(field(editing, t('family.familyName')), 'Rivera-Okafor');
      db.replace('families', []);
      await submit(form(screen()));
      expect(h.toasts.success).toEqual([]);
      expect(h.toasts.error).toHaveLength(1);
      expect(dialogTitles(screen())).toEqual([t('family.editFamilyProfile')]);
    });

    it('CONTROL-26CC1A10AF3D the required Family Name field is saved trimmed and becomes the name on the hub', async () => {
      const editing = await openProfile();
      const name = field(editing, t('family.familyName'));
      expect(name.props).toMatchObject({ required: true, value: 'Rivera' });
      change(name, '  The Riveras ');
      await submit(form(screen()));
      expect(db.table('families')[0].name).toBe('The Riveras');
      expect(text(region(screen(), 'h2'))).toBe('The Riveras');
    });

    it('CONTROL-EEAF54B5328E the Address field is saved trimmed, shown in Family Info, and cleared to Not set when emptied', async () => {
      const editing = await openProfile();
      const address = field(editing, t('family.address'));
      expect(address.props.value).toBe('12 Elm St, Austin, TX 78701');
      change(address, ' 9 Oak Ave, Denver, CO 80202 ');
      await submit(form(screen()));
      expect(db.table('families')[0].address).toBe('9 Oak Ave, Denver, CO 80202');
      expect(text(region(screen(), 'aside'))).toContain('9 Oak Ave, Denver, CO 80202');

      const second = await open(screen(), byName(screen(), t('family.editFamilyProfile'), 'button'));
      change(field(second, t('family.address')), '   ');
      await submit(form(screen()));
      expect(db.table('families')[0].address).toBeNull();
      expect(text(region(screen(), 'aside'))).toContain(`${t('family.address')}Not set`);
    });

    it('CONTROL-9A6F21976AF5 the Time Zone field saves a real zone and shows it in Family Info, and refuses one that is not a zone', async () => {
      const editing = await openProfile();
      const zone = field(editing, t('family.timeZone'));
      expect(zone.props.value).toBe('UTC');

      change(zone, 'Central');
      await submit(form(screen()));
      expect(h.toasts).toEqual({ success: [], error: [t('familyModule.unknownTimeZone')] });
      expect(calls('families', 'update')).toHaveLength(0);
      expect(dialogTitles(screen())).toEqual([t('family.editFamilyProfile')]);

      change(field(screen(), t('family.timeZone')), ' America/Chicago ');
      await submit(form(screen()));
      expect(db.table('families')[0].timezone).toBe('America/Chicago');
      expect(h.toasts.success).toEqual([t('familyModule.familyProfileUpdated')]);
      expect(text(region(screen(), 'aside'))).toContain(`${t('family.timeZone')}America/Chicago`);
    });

    it('CONTROL-E94C4BD07A83 the Cover Photo URL field is saved trimmed and becomes the cover shown on the hub', async () => {
      const editing = await openProfile();
      expect(nodes(editing).filter((node) => node.type === 'img')).toHaveLength(0);
      const cover = field(editing, t('family.coverPhotoUrl'));
      expect(cover.props.value).toBe('');
      change(cover, ' https://img.example/home.jpg ');
      await submit(form(screen()));
      expect(db.table('families')[0].cover_url).toBe('https://img.example/home.jpg');
      const shown = nodes(screen()).filter((node) => node.type === 'img');
      expect(shown.map((node) => node.props)).toEqual([{ src: 'https://img.example/home.jpg', alt: t('family.coverAlt', { name: 'Rivera' }) }]);
    });

    it("CONTROL-968529FC5EED the form's submit button reads Save Changes and is disabled while the family name is blank", async () => {
      const editing = await openProfile();
      const button = submitButton(editing);
      expect(button.props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });
      expect(text(button)).toBe(t('family.saveChanges'));

      change(field(editing, t('family.familyName')), '  ');
      expect(submitButton(screen()).props.disabled).toBe(true);
      await submit(form(screen()));
      expect(calls('families', 'update')).toHaveLength(0);
      expect(db.table('families')[0].name).toBe('Rivera');
    });
  });

  describe('the invite dialog', () => {
    const openInvite = async () => {
      const tree = await hub();
      return open(tree, byName(region(tree, 'header'), t('family.inviteFamily'), 'button'));
    };

    it('CONTROL-04E96E8BB351 the invite dialog opened from the hub can be dismissed and opened again', async () => {
      const inviting = await openInvite();
      dismiss(dialog(inviting, t('family.inviteFamily')));
      const closed = screen();
      expect(dialogs(closed)).toHaveLength(0);
      const again = await open(closed, byName(region(closed, 'aside'), t('family.inviteFamilyMember'), 'button'));
      expect(dialogTitles(again)).toEqual([t('family.inviteFamily')]);
    });

    it('CONTROL-43D764CEE4FD the dialog is titled Invite Family, explains inviting by email and does not present the family code as an invitation', async () => {
      const inviting = await openInvite();
      const invite = dialog(inviting, t('family.inviteFamily'));
      expect(text(invite)).toContain(t('onboardingWizard.inviteByEmail'));
      expect(text(invite)).not.toContain('RIV-4821');
      expect(nodes(invite).filter((node) => node.type === 'button')).toHaveLength(0);
      dismiss(invite);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-5B6BCF972077 the Manage Members & Invites link goes to the members page and closes the dialog on the way', async () => {
      const inviting = await openInvite();
      const manageLink = link(dialog(inviting, t('family.inviteFamily')), t('family.manageMembersInvites'));
      expect(manageLink.props.href).toBe('/family/members');
      await click(manageLink);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });

  describe('the remove member dialog', () => {
    it('CONTROL-451DEAA15FED the dialog is titled Remove Member, names who would go, and closing it removes no one', async () => {
      expect(dialogs(await hub())).toHaveLength(0);
      const asking = await openRemoveMember('Cal Rivera');
      const confirm = dialog(asking, t('family.removeMember'));
      expect(text(confirm)).toContain(`${t('family.remove')} Cal Rivera ${t('family.fromTheFamilyTheyCanBe')}`);
      dismiss(confirm);
      const closed = screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(actions.remove).not.toHaveBeenCalled();
      expect(memberCards(closed)).toContain('Cal Rivera');
    });

    it('CONTROL-017E9E6C38BD Cancel closes the dialog and removes no one', async () => {
      const asking = await openRemoveMember('Cal Rivera');
      const closed = await open(asking, byName(dialog(asking, t('family.removeMember')), t('family.cancel'), 'button'));
      expect(dialogs(closed)).toHaveLength(0);
      expect(actions.remove).not.toHaveBeenCalled();
      expect(row('member-3')).toMatchObject({ is_active: true, role: 'adult' });
      expect(memberCards(closed)).toContain('Cal Rivera');
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-4968FB0A171B Remove sends that member to the server, says they were removed and takes their card off the hub', async () => {
      const asking = await openRemoveMember('Cal Rivera');
      await click(byName(dialog(asking, t('family.removeMember')), t('family.remove'), 'button'));

      expect(actions.remove.mock.calls).toEqual([[{ memberId: 'member-3' }]]);
      expect(h.toasts).toEqual({ success: [t('familyModule.memberRemoved')], error: [] });
      expect(refreshes).toBe(1);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(memberCards(after)).toEqual(['Ada Rivera', 'Ben Rivera', 'Mia Rivera']);
      expect(has(after, `3 ${t('family.member')}s`)).toBe(true);
    });

    it('a removal the server refuses or never answers is reported, and the member stays on the hub', async () => {
      actions.remove.mockResolvedValueOnce({ ok: false, error: 'Only a parent can remove a parent.' });
      const asking = await openRemoveMember('Cal Rivera');
      await click(byName(dialog(asking, t('family.removeMember')), t('family.remove'), 'button'));
      expect(dialogs(screen())).toHaveLength(0);

      actions.remove.mockRejectedValueOnce(new Error('network'));
      const menu = await open(screen(), manage(screen(), 'Cal Rivera'));
      const again = await open(menu, menuItem(menu, t('family.remove')));
      await click(byName(dialog(again, t('family.removeMember')), t('family.remove'), 'button'));

      expect(h.toasts).toEqual({ success: [], error: ['Only a parent can remove a parent.', notSaved] });
      expect(refreshes).toBe(0);
      expect(dialogs(screen())).toHaveLength(0);
      expect(memberCards(screen())).toContain('Cal Rivera');
    });

    it.each([
      ['their PIN login could not be switched off', { loginRevocation: 'failed', locationForgotten: true, invitesRevoked: true }, 'familyModule.removedButLoginStillActive'],
      ['their last location could not be cleared', { loginRevocation: 'not_needed', locationForgotten: false, invitesRevoked: true }, 'familyModule.removedButLocationStillVisible'],
      ['an invite to them could not be revoked', { loginRevocation: 'not_needed', locationForgotten: true, invitesRevoked: false }, 'familyModule.removedButInviteStillOpen'],
    ])('a removal that stood although %s says exactly that instead of plain success', async (_what, outcome, key) => {
      actions.remove.mockImplementationOnce(async ({ memberId }: { memberId: string }) => {
        await db.from('family_members').update({ is_active: false, role: 'guest' }).eq('id', memberId);
        return { ok: true, ...outcome };
      });
      const asking = await openRemoveMember('Mia Rivera');
      await click(byName(dialog(asking, t('family.removeMember')), t('family.remove'), 'button'));
      expect(h.toasts).toEqual({ success: [], error: [t(key)] });
      expect(memberCards(screen())).toEqual(['Ada Rivera', 'Ben Rivera', 'Cal Rivera']);
    });
  });
});

// What each shared-information card says for the rows seeded above.
const CARD_COUNTS = ['2 contacts', '1 file', '3 notes', '5 saved', '4 profiles'];
