// components/modules/locator-module.tsx — the family locator. A member shares
// (or stops sharing) their own position; a parent or adult keeps the family's
// places and arms or silences each one's geofence; everyone reads the live
// list, the arrival alerts and the history they are allowed to see. Every
// control on the screen and in the place dialog is driven here the way a user
// would: click, type, pick, submit; and the outcome is read back from the
// server action's arguments, the screen and the toasts.
//
// The REAL LocatorModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the five
// server actions (each writes the in-memory database the way the real one
// writes Postgres, so a re-read shows what a re-read would), the realtime
// hook, app context, toast, the locale provider, the browser's geolocation,
// `window.confirm`, and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  updateMyLocation: vi.fn(),
  setLocationSharing: vi.fn(),
  savePlace: vi.fn(),
  deletePlace: vi.fn(),
  setGeofenceEnabled: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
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
vi.mock('@/app/(app)/dashboard/locator/actions', () => actions);

const { LocatorModule } = await import('@/components/modules/locator-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const NOW = '2026-10-10T12:00:00.000Z';

const ADA = { id: 'member-1', display_name: 'Ada Lovelace', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben Lovelace', role: 'child', is_active: true, color: null, birthday: null };
const CAL = { id: 'member-3', display_name: 'Cal Lovelace', role: 'child', is_active: true, color: null, birthday: null };

const SCHOOL = { id: 'place-school', family_id: FAMILY, name: 'School', icon: 'school', address: '1 School Lane', latitude: 30.3, longitude: -97.7, radius_m: 200, geofence_enabled: true };
const GYM = { id: 'place-gym', family_id: FAMILY, name: 'Gym', icon: 'gym', address: null, latitude: 30.25, longitude: -97.75, radius_m: 100, geofence_enabled: false };

const live = (memberId: string, over: Record<string, unknown> = {}) => ({
  id: `loc-${memberId}`, family_id: FAMILY, member_id: memberId, is_sharing: true, latitude: 30.3, longitude: -97.7,
  place_id: null, address: null, accuracy_m: 10, battery: 80, updated_at: NOW, ...over,
});

let db: ReturnType<typeof createInMemorySupabase>;
let listeners: ((event: { key: string }) => void)[];
let confirmAnswer: boolean;
const confirmSpy = vi.fn((message: string) => { void message; return confirmAnswer; });
/** What the browser's geolocation answers: a fix, or a failure. */
let position: () => Promise<{ coords: { latitude: number; longitude: number; accuracy: number } }>;
const HERE = { coords: { latitude: 30.123456789, longitude: -97.987654321, accuracy: 12 } };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date(NOW));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  h.app.members = [ADA, BEN, CAL];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });

  listeners = [];
  confirmAnswer = true;
  confirmSpy.mockClear();
  const target = {
    addEventListener: (type: string, listener: (event: { key: string }) => void) => { if (type === 'keydown') listeners.push(listener); },
    removeEventListener: () => {},
  };
  vi.stubGlobal('document', target);
  vi.stubGlobal('window', { ...target, confirm: confirmSpy });
  position = async () => HERE;
  vi.stubGlobal('navigator', {
    geolocation: {
      getCurrentPosition: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => { position().then(resolve, reject); },
    },
    getBattery: async () => ({ level: 0.42 }),
  });

  // Each action writes what the real one writes (app/(app)/dashboard/locator/actions.ts).
  for (const action of Object.values(actions)) action.mockReset();
  actions.updateMyLocation.mockImplementation(async (input: { latitude: number; longitude: number; battery: number | null }) => {
    const rows = db.table('member_locations');
    const mine = rows.find((row) => row.member_id === ADA.id);
    const fix = { is_sharing: true, latitude: input.latitude, longitude: input.longitude, battery: input.battery, place_id: SCHOOL.id, updated_at: NOW };
    if (mine) Object.assign(mine, fix); else db.seed('member_locations', [live(ADA.id, fix)]);
    return { ok: true, place: 'School' };
  });
  actions.setLocationSharing.mockImplementation(async (enabled: boolean) => {
    const mine = db.table('member_locations').find((row) => row.member_id === ADA.id);
    if (mine) Object.assign(mine, { is_sharing: enabled, latitude: null, longitude: null, place_id: null });
    return { ok: true };
  });
  actions.savePlace.mockImplementation(async (input: { id?: string } & Record<string, unknown>) => {
    const existing = db.table('family_places').find((row) => row.id === input.id);
    if (existing) Object.assign(existing, input);
    else db.seed('family_places', [{ ...input, id: 'place-new', family_id: FAMILY, geofence_enabled: true }]);
    return { ok: true };
  });
  actions.deletePlace.mockImplementation(async (id: string) => {
    db.replace('family_places', db.table('family_places').filter((row) => row.id !== id));
    return { ok: true };
  });
  actions.setGeofenceEnabled.mockImplementation(async (id: string, enabled: boolean) => {
    Object.assign(db.table('family_places').find((row) => row.id === id) ?? {}, { geofence_enabled: enabled });
    return { ok: true };
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const screen = () => render(h.hooks, createElement(LocatorModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const cls = (node: Node) => String(node.props.className ?? '');
const pressEscape = () => { for (const listener of [...listeners]) listener({ key: 'Escape' }); };

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}

/** Click a control and return the screen as it is afterwards. */
async function press(tree: ReactNode, name: string | RegExp, type?: string): Promise<ReactNode> {
  await click(byName(tree, name, type));
  return screen();
}

/** The right rail, with something for `scrollIntoView` to land on. */
function rail(tree: ReactNode) {
  const aside = nodes(tree).find((node) => node.type === 'aside');
  if (!aside) throw new Error('no rail');
  const scrollIntoView = vi.fn();
  (aside.props.ref as { current: unknown }).current = { scrollIntoView };
  return { aside, scrollIntoView };
}

const moreMenu = (tree: ReactNode) => allByName(tree, t('locator.refreshLocations'), 'button');
const scrims = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'div' && node.props['aria-hidden'] === 'true' && cls(node).includes('fixed inset-0'));
const mapPane = (tree: ReactNode) => {
  const pane = nodes(tree).find((node) => node.type === 'div' && cls(node).includes('bg-gradient-to-br'));
  if (!pane) throw new Error('no map');
  return pane;
};
const pinLayer = (tree: ReactNode) => {
  const layer = nodes(tree).find((node) => node.type === 'div' && cls(node).includes('transition-transform duration-300'));
  if (!layer) throw new Error('no pin layer');
  return layer;
};
const zoomOf = (tree: ReactNode) => (pinLayer(tree).props.style as { transform: string }).transform;
const liveSection = (tree: ReactNode) => {
  const section = nodes(tree).find((node) => node.type === 'section');
  if (!section) throw new Error('no live list');
  return section;
};
const geofenceSwitch = (tree: ReactNode, name: string) => byName(tree, t('locator.toggleGeofence', { name }), 'button');

/** Fill the place dialog the way a user would, one labelled field at a time. */
function fill(values: { name?: string; type?: string; address?: string; latitude?: string; longitude?: string; radius?: string }): ReactNode {
  let tree = screen();
  const labelled: [string | undefined, string][] = [
    [values.name, t('locator.name')], [values.type, t('locator.type')], [values.address, t('locator.address')],
    [values.latitude, t('locator.latitude')], [values.longitude, t('locator.longitude')],
  ];
  for (const [value, label] of labelled) {
    if (value === undefined) continue;
    change(field(tree, label), value);
    tree = screen();
  }
  if (values.radius !== undefined) { change(byName(tree, t('locator.radius'), 'input'), values.radius); tree = screen(); }
  return tree;
}

async function openAddPlace(): Promise<ReactNode> {
  return press(screen(), t('locator.addPlace'), 'button');
}

describe('the family locator', () => {
  it('CONTROL-9876AEDE3AD5 a failed read shows the error with a retry that re-reads locations, places and history', async () => {
    db.seed('family_places', [SCHOOL]);
    h.readErrors = { family_places: 'network down' };
    const broken = screen();
    expect(nodes(broken).find((node) => node.props.role === 'alert')).toBeTruthy();
    expect(has(broken, t('locatorModule.couldNotLoadFamilyLocation'))).toBe(true);
    expect(has(broken, t('locator.geofences'))).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['member_locations', 'family_places', 'location_events']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(healed, t('locator.geofences'))).toBe(true);
    expect(has(healed, 'School')).toBe(true);
  });

  describe('the header', () => {
    it('CONTROL-A96D998DE75F the Add Place button opens a blank Add place dialog, and only a parent or adult is offered it', async () => {
      const tree = screen();
      expect(dialogTitles(tree)).toEqual([]);
      const opened = await press(tree, t('locator.addPlace'), 'button');
      expect(dialogTitles(opened)).toEqual([t('dialogTitle.addPlace')]);
      expect(field(opened, t('locator.name')).props.value).toBe('');
      expect(field(opened, t('locator.type')).props.value).toBe('home');
      expect(field(opened, t('locator.latitude')).props.value).toBe('');
      expect(byName(opened, t('locator.radius'), 'input').props.value).toBe(150);

      resetHookSlots(h.hooks);
      h.app.selfMember = BEN;
      Object.assign(h.app, { role: 'child' });
      expect(allByName(screen(), t('locator.addPlace'), 'button')).toHaveLength(0);
    });

    it('CONTROL-10E16B82E33C the Share Location button posts the device position, is disabled while it does, then becomes Stop Sharing, which clears it', async () => {
      db.seed('family_places', [SCHOOL]);
      let release = (): void => {};
      position = () => new Promise((resolve) => { release = () => resolve(HERE); });
      const tree = screen();
      const share = byName(tree, 'Share Location', 'button');
      expect(share.props.disabled).toBe(false);
      expect(has(liveSection(tree), 'Ada Lovelace')).toBe(false);

      const running = click(share);
      await settle();
      // Pending: both the header button and the map's Locate me wait.
      expect(byName(screen(), 'Share Location', 'button').props.disabled).toBe(true);
      expect(actions.updateMyLocation).not.toHaveBeenCalled();
      release();
      await running;

      expect(actions.updateMyLocation).toHaveBeenCalledTimes(1);
      expect(actions.updateMyLocation).toHaveBeenCalledWith({ latitude: 30.123456789, longitude: -97.987654321, accuracy: 12, battery: 42 });
      expect(h.toasts.success).toEqual([t('locatorModule.sharedYoureAtPlace', { place: 'School' })]);
      const shared = screen();
      expect(allByName(shared, 'Share Location', 'button')).toHaveLength(0);
      const stop = byName(shared, 'Stop Sharing', 'button');
      expect(stop.props.disabled).toBe(false);
      // The screen: Ada is in the live list, at School, with her battery.
      expect(text(liveSection(shared))).toContain('Ada Lovelace(You)');
      expect(text(liveSection(shared))).toContain('School');
      expect(text(liveSection(shared))).toContain('42%');

      await click(stop);
      expect(actions.setLocationSharing).toHaveBeenCalledTimes(1);
      expect(actions.setLocationSharing).toHaveBeenCalledWith(false);
      expect(h.toasts.success).toEqual([t('locatorModule.sharedYoureAtPlace', { place: 'School' }), t('locatorModule.locationSharingOff')]);
      const stopped = screen();
      expect(byName(stopped, 'Share Location', 'button')).toBeTruthy();
      expect(has(liveSection(stopped), 'Ada Lovelace')).toBe(false);
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-10E16B82E33C a refused share, a denied permission and a refused stop are each reported, and the button stays what it was', async () => {
      actions.updateMyLocation.mockResolvedValueOnce({ ok: false, error: 'No family member profile' });
      await click(byName(screen(), 'Share Location', 'button'));
      expect(h.toasts.error).toEqual(['No family member profile']);
      expect(h.toasts.success).toEqual([]);
      expect(byName(screen(), 'Share Location', 'button').props.disabled).toBe(false);

      position = () => Promise.reject({ code: 1 });
      await click(byName(screen(), 'Share Location', 'button'));
      expect(h.toasts.error[1]).toContain('Location permission denied');
      expect(actions.updateMyLocation).toHaveBeenCalledTimes(1);
      expect(byName(screen(), 'Share Location', 'button').props.disabled).toBe(false);

      // Already sharing; the stop is refused.
      resetHookSlots(h.hooks);
      h.rows = {};
      db.seed('member_locations', [live(ADA.id)]);
      actions.setLocationSharing.mockResolvedValueOnce({ ok: false, error: 'database unavailable' });
      await click(byName(screen(), 'Stop Sharing', 'button'));
      expect(h.toasts.error[2]).toBe('database unavailable');
      const after = screen();
      expect(byName(after, 'Stop Sharing', 'button')).toBeTruthy();
      expect(has(liveSection(after), 'Ada Lovelace')).toBe(true);
    });

    it('CONTROL-5EA48EA23F17 the More options button is named and opens and closes its menu; a click away or Escape closes it too', async () => {
      const tree = screen();
      const more = byName(tree, t('locator.moreOptions'), 'button');
      expect(more.props['aria-label']).toBe('More options');
      expect(moreMenu(tree)).toHaveLength(0);

      const opened = await press(tree, t('locator.moreOptions'), 'button');
      expect(moreMenu(opened)).toHaveLength(1);
      expect(allByName(opened, t('locator.locationHistory'), 'button')).toHaveLength(1);
      const closed = await press(opened, t('locator.moreOptions'), 'button');
      expect(moreMenu(closed)).toHaveLength(0);

      // A click anywhere else lands on the menu's scrim.
      const again = await press(closed, t('locator.moreOptions'), 'button');
      expect(scrims(again)).toHaveLength(1);
      await click(scrims(again)[0]);
      expect(moreMenu(screen())).toHaveLength(0);

      // The keyboard's way out.
      expect(moreMenu(await press(screen(), t('locator.moreOptions'), 'button'))).toHaveLength(1);
      pressEscape();
      expect(moreMenu(screen())).toHaveLength(0);
    });

    it('CONTROL-DEC3812493B8 Refresh locations closes the menu, re-reads all three lists and shows what changed', async () => {
      const opened = await press(screen(), t('locator.moreOptions'), 'button');
      expect(has(opened, 'Gym')).toBe(false);
      // Someone else added a place and Ben started sharing since the page loaded.
      db.seed('family_places', [GYM]);
      db.seed('member_locations', [live(BEN.id, { battery: 55 })]);
      h.refreshes = [];

      await click(byName(opened, t('locator.refreshLocations'), 'button'));

      expect(h.refreshes).toEqual(['member_locations', 'family_places', 'location_events']);
      expect(h.toasts.success).toEqual([t('locatorModule.locationsRefreshed')]);
      const after = screen();
      expect(moreMenu(after)).toHaveLength(0);
      expect(geofenceSwitch(after, 'Gym')).toBeTruthy();
      expect(text(liveSection(after))).toContain('Ben Lovelace');
      expect(text(liveSection(after))).toContain('55%');
    });

    it('CONTROL-FD85D9B9ADDD the menu’s Location history item closes the menu and scrolls to the history rail', async () => {
      const opened = await press(screen(), t('locator.moreOptions'), 'button');
      const { aside, scrollIntoView } = rail(opened);
      expect(aside.props.id).toBe('geofence-history');
      expect(has(aside, t('locator.locationHistory'))).toBe(true);

      await click(byName(opened, t('locator.locationHistory'), 'button'));

      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth' });
      expect(moreMenu(screen())).toHaveLength(0);
    });

    it('CONTROL-D030D8ECF09F the menu’s Add geofence item closes the menu and opens the Add place dialog, for a parent or adult only', async () => {
      const opened = await press(screen(), t('locator.moreOptions'), 'button');
      // The first one is the menu's; the rail has its own.
      const items = allByName(opened, t('locator.addGeofence'), 'button');
      expect(items).toHaveLength(2);
      expect(cls(items[0])).toContain('text-left');
      await click(items[0]);
      const after = screen();
      expect(moreMenu(after)).toHaveLength(0);
      expect(dialogTitles(after)).toEqual([t('dialogTitle.addPlace')]);

      resetHookSlots(h.hooks);
      h.app.selfMember = BEN;
      Object.assign(h.app, { role: 'child' });
      const childMenu = await press(screen(), t('locator.moreOptions'), 'button');
      expect(moreMenu(childMenu)).toHaveLength(1);
      expect(allByName(childMenu, t('locator.addGeofence'), 'button')).toHaveLength(0);
    });
  });

  describe('the member chips', () => {
    const chip = (tree: ReactNode, first: string) => byName(tree, new RegExp(`^${first} Lovelace${first}`), 'button');
    const pin = (tree: ReactNode, name: string) => {
      const found = nodes(pinLayer(tree)).find((node) => node.type === 'div' && cls(node).includes('-translate-y-1/2') && text(node) === name);
      if (!found) throw new Error(`no pin for ${name}`);
      return found;
    };
    const row = (tree: ReactNode, name: string) => {
      const found = nodes(liveSection(tree)).find((node) => node.type === 'div' && cls(node).includes('px-4 py-3') && text(node).includes(name));
      if (!found) throw new Error(`no row for ${name}`);
      return found;
    };
    beforeEach(() => {
      db.seed('family_places', [SCHOOL]);
      db.seed('member_locations', [
        live(BEN.id, { place_id: SCHOOL.id }),
        live(CAL.id, { latitude: 30.2, longitude: -97.6 }),
        live(ADA.id, { is_sharing: false, latitude: null, longitude: null }),
      ]);
    });

    it('CONTROL-47278E7F3EEE a member chip shows where they are and focuses the map and the list on that member; a second click lets go', async () => {
      const tree = screen();
      // Only members who are sharing get a chip.
      expect(allByName(tree, /Lovelace/, 'button').map((node) => text(node))).toEqual(['Ben LovelaceBenSchool', 'Cal LovelaceCalOn the move']);
      expect(cls(chip(tree, 'Cal'))).not.toContain('bg-brand/10');
      expect(cls(pin(tree, 'Ben Lovelace'))).not.toContain('opacity-30');

      await click(chip(tree, 'Cal'));
      const focused = screen();
      expect(cls(chip(focused, 'Cal'))).toContain('border-brand bg-brand/10');
      expect(cls(chip(focused, 'Ben'))).not.toContain('bg-brand/10');
      expect(cls(pin(focused, 'Ben Lovelace'))).toContain('opacity-30');
      expect(cls(pin(focused, 'Cal Lovelace'))).not.toContain('opacity-30');
      expect(cls(row(focused, 'Cal Lovelace'))).toContain('bg-brand/5');
      expect(cls(row(focused, 'Ben Lovelace'))).not.toContain('bg-brand/5');

      // The other chip moves the focus to the other member.
      await click(chip(focused, 'Ben'));
      const moved = screen();
      expect(cls(chip(moved, 'Ben'))).toContain('border-brand bg-brand/10');
      expect(cls(pin(moved, 'Cal Lovelace'))).toContain('opacity-30');
      expect(cls(pin(moved, 'Ben Lovelace'))).not.toContain('opacity-30');

      await click(chip(moved, 'Ben'));
      const released = screen();
      expect(cls(chip(released, 'Ben'))).not.toContain('bg-brand/10');
      expect(cls(pin(released, 'Cal Lovelace'))).not.toContain('opacity-30');
    });

    it('CONTROL-CDE86FDEB447 All Family is the selected chip until a member is focused, and clears the focus', async () => {
      const tree = screen();
      expect(cls(byName(tree, t('locator.allFamily'), 'button'))).toContain('border-brand/50');
      await click(chip(tree, 'Cal'));
      const focused = screen();
      expect(cls(byName(focused, t('locator.allFamily'), 'button'))).not.toContain('border-brand/50');
      expect(cls(pin(focused, 'Ben Lovelace'))).toContain('opacity-30');

      await click(byName(focused, t('locator.allFamily'), 'button'));
      const all = screen();
      expect(cls(byName(all, t('locator.allFamily'), 'button'))).toContain('border-brand/50');
      expect(cls(chip(all, 'Cal'))).not.toContain('bg-brand/10');
      expect(cls(pin(all, 'Ben Lovelace'))).not.toContain('opacity-30');
    });
  });

  describe('the map', () => {
    const styleOptions = (tree: ReactNode) => nodes(mapPane(tree)).filter((node) => node.type === 'button' && cls(node).includes('block w-full'));

    it('CONTROL-EF53CD0FE240 the map style button shows the current style and opens and closes the style list; a click away or Escape closes it too', async () => {
      const tree = screen();
      expect(byName(tree, 'Traffic', 'button')).toBeTruthy();
      expect(styleOptions(tree)).toHaveLength(0);

      const opened = await press(tree, 'Traffic', 'button');
      expect(styleOptions(opened).map((node) => text(node))).toEqual(['Traffic', 'Standard', 'Satellite']);
      // The trigger is first in the tree, so the same name closes it again.
      expect(styleOptions(await press(opened, 'Traffic', 'button'))).toHaveLength(0);

      const again = await press(screen(), 'Traffic', 'button');
      expect(scrims(again)).toHaveLength(1);
      await click(scrims(again)[0]);
      expect(styleOptions(screen())).toHaveLength(0);

      expect(styleOptions(await press(screen(), 'Traffic', 'button'))).toHaveLength(3);
      pressEscape();
      expect(styleOptions(screen())).toHaveLength(0);
    });

    it('CONTROL-626CA3FEC934 a style option repaints the map in that style, marks itself current and closes the list', async () => {
      const tree = screen();
      expect(cls(mapPane(tree))).toContain('from-[#12241c]');
      const opened = await press(tree, 'Traffic', 'button');
      expect(cls(styleOptions(opened)[0])).toContain('font-semibold');
      expect(cls(styleOptions(opened)[2])).not.toContain('font-semibold');

      await click(styleOptions(opened)[2]);
      const satellite = screen();
      expect(styleOptions(satellite)).toHaveLength(0);
      expect(cls(mapPane(satellite))).toContain('from-[#0f130f]');
      expect(cls(mapPane(satellite))).not.toContain('from-[#12241c]');

      const reopened = await press(satellite, 'Satellite', 'button');
      expect(cls(styleOptions(reopened)[2])).toContain('font-semibold');
      expect(cls(styleOptions(reopened)[0])).not.toContain('font-semibold');
      await click(styleOptions(reopened)[1]);
      const standard = screen();
      expect(byName(standard, 'Standard', 'button')).toBeTruthy();
      expect(cls(mapPane(standard))).toContain('from-[#141a26]');
    });

    it('CONTROL-9258924ECBF0 Zoom in is named and enlarges the pins a step at a time, up to double', async () => {
      let tree = screen();
      expect(byName(tree, t('locator.zoomIn'), 'button').props['aria-label']).toBe('Zoom in');
      expect(zoomOf(tree)).toBe('scale(1)');
      const steps: string[] = [];
      for (const step of [1, 2, 3, 4, 5, 6]) {
        tree = await press(tree, t('locator.zoomIn'), 'button');
        steps[step - 1] = zoomOf(tree);
      }
      expect(steps).toEqual(['scale(1.2)', 'scale(1.4)', 'scale(1.6)', 'scale(1.8)', 'scale(2)', 'scale(2)']);
    });

    it('CONTROL-77E96506CB9A Zoom out is named and shrinks the pins a step at a time, never below the whole map', async () => {
      let tree = screen();
      expect(byName(tree, t('locator.zoomOut'), 'button').props['aria-label']).toBe('Zoom out');
      tree = await press(tree, t('locator.zoomIn'), 'button');
      tree = await press(tree, t('locator.zoomIn'), 'button');
      expect(zoomOf(tree)).toBe('scale(1.4)');
      tree = await press(tree, t('locator.zoomOut'), 'button');
      expect(zoomOf(tree)).toBe('scale(1.2)');
      tree = await press(tree, t('locator.zoomOut'), 'button');
      expect(zoomOf(tree)).toBe('scale(1)');
      tree = await press(tree, t('locator.zoomOut'), 'button');
      expect(zoomOf(tree)).toBe('scale(1)');
    });

    it('CONTROL-EE3D2A1323AB Locate me is named, posts the device position, waits while it does, and puts the member on the list', async () => {
      let release = (): void => {};
      position = () => new Promise((resolve) => { release = () => resolve(HERE); });
      actions.updateMyLocation.mockImplementationOnce(async () => {
        db.seed('member_locations', [live(ADA.id, { battery: 42 })]);
        return { ok: true, place: null };
      });
      const tree = screen();
      const locate = byName(tree, t('locator.locateMe'), 'button');
      expect(locate.props['aria-label']).toBe('Locate me');
      expect(locate.props.disabled).toBe(false);

      const running = click(locate);
      await settle();
      expect(byName(screen(), t('locator.locateMe'), 'button').props.disabled).toBe(true);
      release();
      await running;

      expect(actions.updateMyLocation).toHaveBeenCalledTimes(1);
      expect(actions.updateMyLocation).toHaveBeenCalledWith({ latitude: 30.123456789, longitude: -97.987654321, accuracy: 12, battery: 42 });
      expect(h.toasts.success).toEqual([t('locatorModule.locationShared')]);
      const after = screen();
      expect(byName(after, t('locator.locateMe'), 'button').props.disabled).toBe(false);
      expect(text(liveSection(after))).toContain('Ada Lovelace(You)');
      expect(byName(after, 'Stop Sharing', 'button')).toBeTruthy();

      // A device that cannot find itself says so and posts nothing.
      position = () => Promise.reject({ code: 2 });
      await click(byName(after, t('locator.locateMe'), 'button'));
      expect(h.toasts.error).toHaveLength(1);
      expect(h.toasts.error[0]).toContain('couldn’t determine its location');
      expect(actions.updateMyLocation).toHaveBeenCalledTimes(1);
    });
  });

  it('CONTROL-337943DFEBB6 the Location history card is a link to the history rail and scrolls to it', () => {
    const tree = screen();
    const card = byName(tree, /^Location history/, 'a');
    expect(text(card)).toBe(`${t('locator.locationHistory')}${t('locator.seeWhereYourFamilyHasBeen')}`);
    const { aside, scrollIntoView } = rail(tree);
    expect(card.props.href).toBe(`#${String(aside.props.id)}`);

    const preventDefault = vi.fn();
    (card.props.onClick as (event: unknown) => void)({ preventDefault });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth' });
  });

  describe('the geofences rail', () => {
    beforeEach(() => { db.seed('family_places', [SCHOOL, GYM]); });

    it('CONTROL-1F2D2717BA6A Manage opens the place dialog, for a parent or adult only', async () => {
      const opened = await press(screen(), t('locator.manage'), 'button');
      expect(dialogTitles(opened)).toEqual([t('dialogTitle.addPlace')]);

      resetHookSlots(h.hooks);
      h.app.selfMember = BEN;
      Object.assign(h.app, { role: 'child' });
      expect(allByName(screen(), t('locator.manage'), 'button')).toHaveLength(0);
    });

    it('CONTROL-7A9DD9C867F0 the pencil on a place is named for it and opens Edit place filled with that place', async () => {
      const tree = screen();
      const pencil = byName(tree, 'Edit School', 'button');
      expect(pencil.props['aria-label']).toBe(t('itemAction.edit', { name: 'School' }));
      await click(pencil);
      const school = screen();
      expect(dialogTitles(school)).toEqual([t('dialogTitle.editPlace')]);
      expect(field(school, t('locator.name')).props.value).toBe('School');
      expect(field(school, t('locator.type')).props.value).toBe('school');
      expect(field(school, t('locator.address')).props.value).toBe('1 School Lane');
      expect(field(school, t('locator.latitude')).props.value).toBe('30.3');
      expect(field(school, t('locator.longitude')).props.value).toBe('-97.7');
      expect(byName(school, t('locator.radius'), 'input').props.value).toBe(200);

      // The other pencil opens the other place.
      await click(byName(school, 'Edit Gym', 'button'));
      const gym = screen();
      expect(field(gym, t('locator.name')).props.value).toBe('Gym');
      expect(field(gym, t('locator.address')).props.value).toBe('');
      expect(byName(gym, t('locator.radius'), 'input').props.value).toBe(100);

      resetHookSlots(h.hooks);
      h.app.selfMember = BEN;
      Object.assign(h.app, { role: 'child' });
      expect(allByName(screen(), /^Edit /, 'button')).toHaveLength(0);
    });

    it('CONTROL-C8E05443FA1F a geofence switch is named for its place, reports its state, and arms or silences that place', async () => {
      const tree = screen();
      const school = geofenceSwitch(tree, 'School');
      expect(school.props['aria-label']).toBe('Toggle School geofence');
      expect(school.props.role).toBe('switch');
      expect(school.props['aria-checked']).toBe(true);
      expect(school.props.disabled).toBe(false);
      expect(geofenceSwitch(tree, 'Gym').props['aria-checked']).toBe(false);

      await click(school);
      expect(actions.setGeofenceEnabled).toHaveBeenCalledTimes(1);
      expect(actions.setGeofenceEnabled).toHaveBeenLastCalledWith('place-school', false);
      const silenced = screen();
      expect(geofenceSwitch(silenced, 'School').props['aria-checked']).toBe(false);
      expect(cls(geofenceSwitch(silenced, 'School'))).not.toContain('bg-emerald-500');

      await click(geofenceSwitch(silenced, 'Gym'));
      expect(actions.setGeofenceEnabled).toHaveBeenLastCalledWith('place-gym', true);
      const armed = screen();
      expect(geofenceSwitch(armed, 'Gym').props['aria-checked']).toBe(true);
      expect(cls(geofenceSwitch(armed, 'Gym'))).toContain('bg-emerald-500');
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-C8E05443FA1F a geofence switch waits while its change is saved, reports a refusal, and is inert for a child', async () => {
      let release = (): void => {};
      actions.setGeofenceEnabled.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ ok: false, error: 'Could not update that geofence' }); }));
      const running = click(geofenceSwitch(screen(), 'School'));
      await settle();
      const pending = screen();
      expect(geofenceSwitch(pending, 'School').props.disabled).toBe(true);
      expect(geofenceSwitch(pending, 'Gym').props.disabled).toBe(false);
      release();
      await running;

      expect(h.toasts.error).toEqual(['Could not update that geofence']);
      const refused = screen();
      expect(geofenceSwitch(refused, 'School').props.disabled).toBe(false);
      expect(geofenceSwitch(refused, 'School').props['aria-checked']).toBe(true);

      resetHookSlots(h.hooks);
      h.app.selfMember = BEN;
      Object.assign(h.app, { role: 'child' });
      const child = geofenceSwitch(screen(), 'School');
      expect(child.props.disabled).toBe(true);
      expect(child.props['aria-checked']).toBe(true);
      await click(child);
      expect(actions.setGeofenceEnabled).toHaveBeenCalledTimes(1);
    });

    it('CONTROL-65BDFAB5303E the rail’s Add geofence button opens a blank Add place dialog, for a parent or adult only', async () => {
      const tree = screen();
      const add = allByName(tree, t('locator.addGeofence'), 'button');
      expect(add).toHaveLength(1);
      expect(cls(add[0])).toContain('border-dashed');
      await click(add[0]);
      const opened = screen();
      expect(dialogTitles(opened)).toEqual([t('dialogTitle.addPlace')]);
      expect(field(opened, t('locator.name')).props.value).toBe('');

      resetHookSlots(h.hooks);
      h.app.selfMember = BEN;
      Object.assign(h.app, { role: 'child' });
      expect(allByName(screen(), t('locator.addGeofence'), 'button')).toHaveLength(0);
    });
  });

  describe('the place dialog', () => {
    const VALID = { name: 'Library', latitude: '30.5', longitude: '-97.5' };
    const saved = () => actions.savePlace.mock.calls[0][0] as Record<string, unknown>;

    it('CONTROL-BDD959FADC19 the dialog’s own close dismisses it and saves nothing', async () => {
      const opened = await openAddPlace();
      expect(dialogs(opened)).toHaveLength(1);
      fill({ name: 'Library' });
      (dialogs(screen())[0].props.onClose as () => void)();
      const closed = screen();
      expect(dialogs(closed)).toHaveLength(0);
      expect(actions.savePlace).not.toHaveBeenCalled();
      // Opened again it is blank: the abandoned text is not carried over.
      expect(field(await press(closed, t('locator.addPlace'), 'button'), t('locator.name')).props.value).toBe('');
    });

    it('CONTROL-58861B04AB63 submitting the form saves the new place, says so, closes the dialog and lists the place', async () => {
      await openAddPlace();
      const filled = fill({ name: '  Library  ', type: 'work', address: ' 9 Book Row ', latitude: '30.5', longitude: '-97.5', radius: '350' });
      expect(has(filled, 'Library')).toBe(false);

      await submit(form(filled));

      expect(actions.savePlace).toHaveBeenCalledTimes(1);
      expect(saved()).toEqual({ id: undefined, name: 'Library', icon: 'work', address: '9 Book Row', latitude: 30.5, longitude: -97.5, radius_m: 350 });
      expect(h.toasts.success).toEqual([t('locatorModule.placeAdded')]);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(geofenceSwitch(after, 'Library')).toBeTruthy();
      expect(has(after, '9 Book Row')).toBe(true);
    });

    it('CONTROL-58861B04AB63 submitting an edited place saves it under its id, says so, and the rail shows the new name', async () => {
      db.seed('family_places', [SCHOOL]);
      await click(byName(screen(), 'Edit School', 'button'));
      const filled = fill({ name: 'High School', radius: '450' });

      await submit(form(filled));

      expect(saved()).toEqual({ id: 'place-school', name: 'High School', icon: 'school', address: '1 School Lane', latitude: 30.3, longitude: -97.7, radius_m: 450 });
      expect(h.toasts.success).toEqual([t('locatorModule.placeUpdated')]);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(geofenceSwitch(after, 'High School')).toBeTruthy();
      expect(allByName(after, t('locator.toggleGeofence', { name: 'School' }), 'button')).toHaveLength(0);
    });

    it('CONTROL-58861B04AB63 a blank name, coordinates off the globe and a refused save are each reported, and the dialog stays open with what was typed', async () => {
      await openAddPlace();
      await submit(form(fill({ name: '   ', latitude: '30.5', longitude: '-97.5' })));
      expect(h.toasts.error).toEqual([t('locatorModule.nameIsRequired')]);

      await submit(form(fill({ name: 'Library', latitude: '91' })));
      await submit(form(fill({ latitude: '30.5', longitude: '-181' })));
      await submit(form(fill({ longitude: 'east' })));
      expect(h.toasts.error.slice(1)).toEqual(Array(3).fill(t('locatorModule.validCoordinatesAreRequired')));
      expect(actions.savePlace).not.toHaveBeenCalled();

      actions.savePlace.mockResolvedValueOnce({ ok: false, error: 'Only a parent or guardian can do that' });
      await submit(form(fill({ longitude: '-97.5' })));
      expect(actions.savePlace).toHaveBeenCalledTimes(1);
      expect(h.toasts.error[4]).toBe('Only a parent or guardian can do that');
      expect(h.toasts.success).toEqual([]);
      const after = screen();
      expect(dialogTitles(after)).toEqual([t('dialogTitle.addPlace')]);
      expect(field(after, t('locator.name')).props.value).toBe('Library');
      expect(byName(after, 'Add place', 'button').props.disabled).toBe(false);
      expect(allByName(after, /^Toggle /, 'button')).toHaveLength(0);
    });

    it('CONTROL-94656FA9E574 the Name field takes what is typed and is what the place is saved as', async () => {
      const opened = await openAddPlace();
      const name = field(opened, t('locator.name'));
      expect(name.type).toBe('input');
      expect(name.props.placeholder).toBe(t('locator.home'));
      change(name, 'Grandma’s house');
      expect(field(screen(), t('locator.name')).props.value).toBe('Grandma’s house');
      await submit(form(fill({ latitude: '30.5', longitude: '-97.5' })));
      expect(saved().name).toBe('Grandma’s house');
    });

    it('CONTROL-32A2A4087E17 the Type select offers each kind of place and saves the one picked', async () => {
      const opened = await openAddPlace();
      const type = field(opened, t('locator.type'));
      expect(type.type).toBe('select');
      const options = nodes(type.props.children as ReactNode).filter((node) => node.type === 'option');
      expect(options.map((node) => node.props.value)).toEqual(['home', 'house', 'school', 'work', 'gym', 'mall', 'other']);
      expect(options.map((node) => text(node))).toEqual(['Home', 'House', 'School', 'Work', 'Gym', 'Mall', 'Other']);
      change(type, 'mall');
      expect(field(screen(), t('locator.type')).props.value).toBe('mall');
      await submit(form(fill(VALID)));
      expect(saved().icon).toBe('mall');
    });

    it('CONTROL-0703B6FD2EB3 the Address field takes what is typed and saves it, or nothing when left blank', async () => {
      const opened = await openAddPlace();
      const address = field(opened, t('locator.address'));
      expect(address.props.placeholder).toBe(t('locator.123FamilyWayAustinTx'));
      change(address, '42 Elm Street');
      expect(field(screen(), t('locator.address')).props.value).toBe('42 Elm Street');
      await submit(form(fill(VALID)));
      expect(saved().address).toBe('42 Elm Street');
      expect(has(screen(), '42 Elm Street')).toBe(true);

      await openAddPlace();
      await submit(form(fill({ ...VALID, address: '   ' })));
      expect((actions.savePlace.mock.calls[1][0] as Record<string, unknown>).address).toBeNull();
    });

    it('CONTROL-CE8B52C3BE65 the Latitude field takes what is typed and saves it as a number', async () => {
      const opened = await openAddPlace();
      const latitude = field(opened, t('locator.latitude'));
      change(latitude, '-33.8688');
      expect(field(screen(), t('locator.latitude')).props.value).toBe('-33.8688');
      await submit(form(fill({ name: 'Library', longitude: '-97.5' })));
      expect(saved().latitude).toBe(-33.8688);
      expect(saved().longitude).toBe(-97.5);
    });

    it('CONTROL-9B8B8318A376 the Longitude field takes what is typed and saves it as a number', async () => {
      const opened = await openAddPlace();
      const longitude = field(opened, t('locator.longitude'));
      change(longitude, '151.2093');
      expect(field(screen(), t('locator.longitude')).props.value).toBe('151.2093');
      await submit(form(fill({ name: 'Library', latitude: '30.5' })));
      expect(saved().longitude).toBe(151.2093);
      expect(saved().latitude).toBe(30.5);
    });

    it('CONTROL-38808E9D1514 Use my current location fills both coordinates from the device, or says why it could not', async () => {
      const opened = await openAddPlace();
      const use = byName(opened, t('locator.useMyCurrentLocation'), 'button');
      expect(use.props.type).toBe('button');
      await click(use);
      const filled = screen();
      expect(field(filled, t('locator.latitude')).props.value).toBe('30.123457');
      expect(field(filled, t('locator.longitude')).props.value).toBe('-97.987654');
      expect(h.toasts.success).toEqual([t('locatorModule.filledInYourCurrentCoordinates')]);
      // It fills the form; it does not share the member's position.
      expect(actions.updateMyLocation).not.toHaveBeenCalled();
      await submit(form(fill({ name: 'Here' })));
      expect(saved()).toMatchObject({ name: 'Here', latitude: 30.123457, longitude: -97.987654 });

      await openAddPlace();
      position = () => Promise.reject({ code: 3 });
      await click(byName(screen(), t('locator.useMyCurrentLocation'), 'button'));
      expect(h.toasts.error).toEqual(['Location request timed out. Please try again.']);
      expect(field(screen(), t('locator.latitude')).props.value).toBe('');
    });

    it('CONTROL-152F95BF6959 the Radius field is a named number input in metres and saves the radius typed', async () => {
      const opened = await openAddPlace();
      const radius = byName(opened, t('locator.radius'), 'input');
      expect(radius.props['aria-label']).toBe('Radius');
      expect(radius.props.type).toBe('number');
      expect(radius.props.min).toBe(50);
      expect(radius.props.value).toBe(150);
      change(radius, '800');
      expect(byName(screen(), t('locator.radius'), 'input').props.value).toBe(800);
      await submit(form(fill(VALID)));
      expect(saved().radius_m).toBe(800);
      expect(has(screen(), '800 m radius')).toBe(true);
    });

    it('CONTROL-4B355CCE53F5 Delete is offered only on a saved place, asks first, then removes the place from the rail', async () => {
      db.seed('family_places', [SCHOOL, GYM]);
      expect(allByName(await openAddPlace(), t('locator.delete'), 'button')).toHaveLength(0);

      await click(byName(screen(), 'Edit School', 'button'));
      const remove = byName(screen(), t('locator.delete'), 'button');
      expect(remove.props.type).toBe('button');
      await click(remove);

      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(confirmSpy).toHaveBeenCalledWith('Delete “School”?');
      expect(actions.deletePlace).toHaveBeenCalledTimes(1);
      expect(actions.deletePlace).toHaveBeenCalledWith('place-school');
      expect(h.toasts.success).toEqual([t('locatorModule.placeDeleted')]);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(allByName(after, /^Toggle /, 'button').map((node) => node.props['aria-label'])).toEqual(['Toggle Gym geofence']);
    });

    it('CONTROL-4B355CCE53F5 a declined or refused Delete leaves the place where it was, and a refusal is reported', async () => {
      db.seed('family_places', [SCHOOL, GYM]);
      confirmAnswer = false;
      await click(byName(screen(), 'Edit Gym', 'button'));
      await click(byName(screen(), t('locator.delete'), 'button'));
      expect(confirmSpy).toHaveBeenCalledWith('Delete “Gym”?');
      expect(actions.deletePlace).not.toHaveBeenCalled();
      expect(geofenceSwitch(screen(), 'Gym')).toBeTruthy();

      confirmAnswer = true;
      actions.deletePlace.mockResolvedValueOnce({ ok: false, error: 'Could not delete that place' });
      await click(byName(screen(), 'Edit Gym', 'button'));
      await click(byName(screen(), t('locator.delete'), 'button'));
      expect(actions.deletePlace).toHaveBeenCalledWith('place-gym');
      expect(h.toasts.error).toEqual(['Could not delete that place']);
      expect(h.toasts.success).toEqual([]);
      expect(geofenceSwitch(screen(), 'Gym')).toBeTruthy();
    });

    it('CONTROL-19DEFE187914 Cancel closes the dialog without saving what was typed', async () => {
      db.seed('family_places', [SCHOOL]);
      await click(byName(screen(), 'Edit School', 'button'));
      const typed = fill({ name: 'Renamed' });
      const cancel = byName(typed, t('locator.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(actions.savePlace).not.toHaveBeenCalled();
      expect(geofenceSwitch(after, 'School')).toBeTruthy();
      expect(has(after, 'Renamed')).toBe(false);
    });

    it('CONTROL-1E4AE02E7864 the submit button is the form’s submit, named for adding or saving, and waits while the place is saved', async () => {
      db.seed('family_places', [SCHOOL]);
      const adding = await openAddPlace();
      const add = byName(adding, 'Add place', 'button');
      expect(add.props.type).toBe('submit');
      expect(nodes(form(adding)).includes(add)).toBe(true);
      expect(nodes(form(adding)).filter((node) => node.props.type === 'submit')).toEqual([add]);
      expect(add.props.disabled).toBe(false);

      let release = (): void => {};
      actions.savePlace.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ ok: true }); }));
      const running = submit(form(fill(VALID)));
      await settle();
      const pending = byName(screen(), 'Saving…', 'button');
      expect(pending.props.type).toBe('submit');
      expect(pending.props.disabled).toBe(true);
      expect(allByName(screen(), 'Add place', 'button')).toHaveLength(0);
      release();
      await running;
      expect(dialogs(screen())).toHaveLength(0);

      await click(byName(screen(), 'Edit School', 'button'));
      const save = byName(screen(), 'Save changes', 'button');
      expect(save.props.type).toBe('submit');
      expect(allByName(screen(), 'Add place', 'button')).toHaveLength(0);
    });
  });

  describe('the place alerts', () => {
    const arrival = (n: number) => ({
      id: `event-${n}`, family_id: FAMILY, member_id: BEN.id, place_id: null, place_name: `Stop ${n}`, event_type: 'arrived',
      occurred_at: new Date(Date.parse(NOW) - n * 60_000).toISOString(),
    });
    const alertsCard = (tree: ReactNode) => {
      const card = nodes(tree).find((node) => node.type === 'div' && cls(node) === 'sidebar-card' && has(node, t('locator.placeAlerts')));
      if (!card) throw new Error('no place alerts card');
      return card;
    };
    const shown = (tree: ReactNode) => nodes(alertsCard(tree)).filter((node) => node.type === 'p' && /^Stop \d+$/.test(text(node))).map((node) => text(node));

    it('CONTROL-59F310F866C3 View all shows every arrival instead of the newest six, and Show fewer goes back', async () => {
      db.seed('location_events', [1, 2, 3, 4, 5, 6, 7, 8].map(arrival));
      const tree = screen();
      expect(shown(tree)).toEqual(['Stop 1', 'Stop 2', 'Stop 3', 'Stop 4', 'Stop 5', 'Stop 6']);
      const viewAll = byName(alertsCard(tree), t('locator.viewAll'), 'button');
      expect(viewAll.props['aria-expanded']).toBe(false);

      await click(viewAll);
      const all = screen();
      expect(shown(all)).toEqual(['Stop 1', 'Stop 2', 'Stop 3', 'Stop 4', 'Stop 5', 'Stop 6', 'Stop 7', 'Stop 8']);
      expect(allByName(alertsCard(all), t('locator.viewAll'), 'button')).toHaveLength(0);
      const fewer = byName(alertsCard(all), t('listToggle.showFewer'), 'button');
      expect(fewer.props['aria-expanded']).toBe(true);

      await click(fewer);
      const back = screen();
      expect(shown(back)).toEqual(['Stop 1', 'Stop 2', 'Stop 3', 'Stop 4', 'Stop 5', 'Stop 6']);
      expect(byName(alertsCard(back), t('locator.viewAll'), 'button').props['aria-expanded']).toBe(false);
    });

    it('CONTROL-59F310F866C3 View all is not offered when every arrival is already on screen', () => {
      db.seed('location_events', [1, 2, 3].map(arrival));
      const tree = screen();
      expect(shown(tree)).toEqual(['Stop 1', 'Stop 2', 'Stop 3']);
      expect(nodes(alertsCard(tree)).filter((node) => node.type === 'button')).toHaveLength(0);
    });
  });

  it('CONTROL-337943DFEBB6 the rail the Location history card scrolls to is on the page at every width the card is', () => {
    db.seed('family_places', [SCHOOL]);
    const tree = screen();
    const card = byName(tree, /^Location history/, 'a');
    // The card is the small-screen way to the rail: it goes away at xl.
    expect(cls(card).split(/\s+/)).toContain('xl:hidden');
    const { aside } = rail(tree);
    // So the rail must not be display:none below xl: it holds the only
    // geofence switches, place alerts and history there are.
    expect(cls(aside).split(/\s+/)).not.toContain('hidden');
    expect(cls(aside).split(/\s+/)).toContain('flex');
    expect(geofenceSwitch(aside, 'School')).toBeTruthy();
    expect(has(aside, t('locator.placeAlerts'))).toBe(true);
  });

  it('CONTROL-58861B04AB63 a place with a coordinate left blank is not saved at latitude or longitude zero', async () => {
    await openAddPlace();
    await submit(form(fill({ name: 'Library', longitude: '-97.5' })));
    await submit(form(fill({ latitude: '30.5', longitude: '' })));
    await submit(form(fill({ latitude: '   ', longitude: '-97.5' })));
    expect(actions.savePlace).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual(Array(3).fill(t('locatorModule.validCoordinatesAreRequired')));
    expect(h.toasts.success).toEqual([]);
    expect(dialogTitles(screen())).toEqual([t('dialogTitle.addPlace')]);

    // A real zero is a real coordinate.
    await submit(form(fill({ latitude: '0', longitude: '0' })));
    expect(actions.savePlace).toHaveBeenCalledTimes(1);
    expect(actions.savePlace.mock.calls[0][0]).toMatchObject({ latitude: 0, longitude: 0 });
  });
});
