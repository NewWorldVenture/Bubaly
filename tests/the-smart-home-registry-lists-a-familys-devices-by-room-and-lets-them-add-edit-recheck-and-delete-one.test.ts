// components/modules/devices-module.tsx — the Smart Home registry. A family
// lists its connected devices (smart_devices) by room, with a count of how many
// are online and offline; a device is added and edited in one dialog, its
// status stepped online → offline → unknown from its row, and deleted after a
// question. Every control on the screen and in the dialog is driven here the
// way a user would: click, type, pick, submit; and the outcome is read back
// from the database, the screen and the toasts.
//
// The REAL DevicesModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, the locale provider
// and the UI primitives (plain host elements). smart_devices is in no realtime
// publication, so the screen changes only when the component re-reads.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the
// user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { DevicesModule } = await import('@/components/modules/devices-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const notSaved = t('errors.thatChangeWasNotSaved');

let db: ReturnType<typeof createInMemorySupabase>;
let asked: string[];
let answer: boolean;

const LAMP = { id: 'dev-lamp', family_id: FAMILY, name: 'Hall lamp', type: 'light', room: 'Hall', brand: 'Hue', integration: 'homekit', status: 'online', last_state: 'On', note: 'Bulb two' };
const LOCK = { id: 'dev-lock', family_id: FAMILY, name: 'Front lock', type: 'lock', room: 'Entry', brand: null, integration: 'matter', status: 'offline', last_state: null, note: null };
const HUB = { id: 'dev-hub', family_id: FAMILY, name: 'Spare hub', type: 'hub', room: null, brand: null, integration: 'manual', status: 'unknown', last_state: null, note: null };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-13T12:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({
    defaults: { smart_devices: { room: null, brand: null, last_state: null, note: null, status: 'unknown', integration: 'manual', type: 'other' } },
  });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  // The delete asks through the browser's own dialog; record what it asked.
  asked = []; answer = true;
  vi.stubGlobal('confirm', (question: string) => { asked.push(question); return answer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(DevicesModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const stored = (id: string) => db.table('smart_devices').find((row) => row.id === id);
const writes = () => h.calls.filter((call) => call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const failing = (method: string) => { h.fault = (_table, calls) => (calls.includes(method) ? fail : null); };

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const optionLabels = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node));

/** Type into (or pick in) the field with that label, and return the screen after it. */
function fill(label: string, value: string): ReactNode {
  change(field(screen(), label), value);
  return screen();
}

/** A device's row on the list: the card holding its name. */
function row(tree: ReactNode, name: string): Node {
  const card = nodes(tree).find((node) => node.type === 'div' && typeof node.props.className === 'string'
    && node.props.className.includes('rounded-xl') && nodes(node).some((n) => n.type === 'p' && text(n) === name));
  if (!card) throw new Error(`no device row for ${name}`);
  return card;
}
const cycleButton = (tree: ReactNode, name: string) => {
  const button = nodes(row(tree, name)).find((node) => node.type === 'button' && node.props.title === t('devices.cycleStatus'));
  if (!button) throw new Error(`no status button on ${name}`);
  return button;
};
const submitButton = (tree: ReactNode) => {
  const buttons = nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(buttons).toHaveLength(1);
  return buttons[0];
};

async function openAdd(): Promise<ReactNode> {
  await click(byName(screen(), new RegExp(t('devices.addDevice')), 'button'));
  return screen();
}
async function openEdit(name: string): Promise<ReactNode> {
  await click(byName(row(screen(), name), t('devices.edit'), 'button'));
  return screen();
}

describe('the smart home registry', () => {
  it('CONTROL-2BF3165DD126 a failed read shows the error with a retry that re-reads the devices', async () => {
    db.seed('smart_devices', [LAMP]);
    h.readErrors = { smart_devices: 'network down' };
    const broken = screen();
    expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain(t('devicesModule.couldNotLoadFamilyDevices'));
    expect(has(broken, 'Hall lamp')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['smart_devices']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(healed, 'Hall lamp')).toBe(true);
  });

  it('lists only this family’s devices under their rooms, with the counts, and says so when there are none', () => {
    const empty = screen();
    expect(has(empty, t('devices.noDevicesYet'))).toBe(true);
    expect(has(empty, t('devicesModule.addYourSmartLightsLocks'))).toBe(true);

    db.seed('smart_devices', [LAMP, LOCK, HUB, { ...LAMP, id: 'dev-other', family_id: 'another-family', name: 'Neighbour lamp' }]);
    h.rows = {};
    const tree = screen();
    const all = text(tree);
    expect(has(tree, 'Neighbour lamp')).toBe(false);
    expect(has(tree, t('devices.noDevicesYet'))).toBe(false);
    expect(all).toContain(`${t('devices.devices')}3${t('devices.online')}1${t('devices.offline')}1`);
    // Rooms in order, the roomless device last.
    expect(nodes(tree).filter((node) => node.type === 'h4').map((node) => text(node))).toEqual(['Entry', 'Hall', 'Unassigned']);
    expect(at(all, 'Front lock')).toBeLessThan(at(all, 'Hall lamp'));
    expect(at(all, 'Hall lamp')).toBeLessThan(at(all, 'Spare hub'));
    expect(text(row(tree, 'Hall lamp'))).toBe('Hall lamplight · Hue · Apple HomeKit · On');
    expect(text(row(tree, 'Front lock'))).toBe('Front locklock · Matter');
  });

  describe('a device row', () => {
    it('CONTROL-57734C98BD7F the status button steps a device online → offline → unknown → online and the row and counts follow', async () => {
      db.seed('smart_devices', [LAMP, LOCK]);
      const first = cycleButton(screen(), 'Hall lamp');
      expect(first.props.title).toBe(t('devices.cycleStatus'));
      expect(first.props.className).toBe('text-success');

      await click(first);
      expect(stored('dev-lamp')).toMatchObject({ status: 'offline', name: 'Hall lamp' });
      expect(stored('dev-lock')).toMatchObject({ status: 'offline' });
      let tree = screen();
      expect(cycleButton(tree, 'Hall lamp').props.className).toBe('text-danger');
      expect(text(tree)).toContain(`${t('devices.online')}0${t('devices.offline')}2`);

      await click(cycleButton(tree, 'Hall lamp'));
      expect(stored('dev-lamp')).toMatchObject({ status: 'unknown' });
      tree = screen();
      expect(cycleButton(tree, 'Hall lamp').props.className).toBe('text-muted');
      expect(text(tree)).toContain(`${t('devices.online')}0${t('devices.offline')}1`);

      await click(cycleButton(tree, 'Hall lamp'));
      expect(stored('dev-lamp')).toMatchObject({ status: 'online' });
      tree = screen();
      expect(cycleButton(tree, 'Hall lamp').props.className).toBe('text-success');
      expect(text(tree)).toContain(`${t('devices.online')}1${t('devices.offline')}1`);
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-57734C98BD7F a status step the database fails or refuses is reported and the row keeps its status', async () => {
      db.seed('smart_devices', [LAMP]);
      failing('update');
      await click(cycleButton(screen(), 'Hall lamp'));
      expect(h.toasts.error).toEqual([failed]);
      expect(stored('dev-lamp')).toMatchObject({ status: 'online' });
      expect(cycleButton(screen(), 'Hall lamp').props.className).toBe('text-success');

      // A write that matched no row (RLS, or someone deleted it) is not "done".
      h.fault = null;
      const stale = screen();
      db.replace('smart_devices', []);
      await click(cycleButton(stale, 'Hall lamp'));
      expect(h.toasts.error).toEqual([failed, notSaved]);
    });

    it('CONTROL-CDE6CDDA3E71 the pencil opens the edit dialog filled with that device', async () => {
      db.seed('smart_devices', [LAMP, LOCK]);
      const pencils = allByName(screen(), t('devices.edit'), 'button');
      expect(pencils).toHaveLength(2);

      const tree = await openEdit('Hall lamp');
      expect(dialogs(tree).map((node) => node.props['aria-label'])).toEqual([t('dialogTitle.editDevice')]);
      expect(field(tree, t('devices.name')).props.value).toBe('Hall lamp');
      expect(field(tree, t('devices.type')).props.value).toBe('light');
      expect(field(tree, t('devices.room')).props.value).toBe('Hall');
      expect(field(tree, t('devices.brand')).props.value).toBe('Hue');
      expect(field(tree, t('devices.integration')).props.value).toBe('homekit');
      expect(field(tree, t('devices.status')).props.value).toBe('online');
      expect(field(tree, t('devices.lastState')).props.value).toBe('On');
      expect(field(tree, t('devices.note')).props.value).toBe('Bulb two');

      // The other device's pencil opens the other device, its empty fields blank.
      await click(byName(row(tree, 'Front lock'), t('devices.edit'), 'button'));
      const other = screen();
      expect(field(other, t('devices.name')).props.value).toBe('Front lock');
      expect(field(other, t('devices.type')).props.value).toBe('lock');
      expect(field(other, t('devices.brand')).props.value).toBe('');
      expect(field(other, t('devices.note')).props.value).toBe('');
      expect(writes()).toEqual([]);
    });

    it('CONTROL-FB98A1E69B4D the bin asks, then deletes that device only and takes it off the list', async () => {
      db.seed('smart_devices', [LAMP, LOCK]);
      // Declined: nothing is deleted.
      answer = false;
      await click(byName(row(screen(), 'Hall lamp'), t('devices.delete'), 'button'));
      expect(asked).toEqual([t('devicesModule.deleteThisDevice')]);
      expect(writes()).toEqual([]);
      expect(db.table('smart_devices')).toHaveLength(2);

      answer = true;
      await click(byName(row(screen(), 'Hall lamp'), t('devices.delete'), 'button'));
      expect(asked).toHaveLength(2);
      expect(db.table('smart_devices').map((device) => device.id)).toEqual(['dev-lock']);
      expect(h.toasts.success).toEqual([t('devicesModule.deleted')]);
      const tree = screen();
      expect(has(tree, 'Hall lamp')).toBe(false);
      expect(has(tree, 'Front lock')).toBe(true);
      expect(text(tree)).toContain(`${t('devices.devices')}1`);
    });

    it('CONTROL-FB98A1E69B4D a delete the database fails or refuses is reported and the device stays', async () => {
      db.seed('smart_devices', [LAMP]);
      failing('delete');
      await click(byName(screen(), t('devices.delete'), 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(has(screen(), 'Hall lamp')).toBe(true);

      h.fault = null;
      const stale = screen();
      db.replace('smart_devices', []);
      await click(byName(stale, t('devices.delete'), 'button'));
      expect(h.toasts.error).toEqual([failed, notSaved]);
      expect(h.toasts.success).toEqual([]);
    });
  });

  describe('the device dialog', () => {
    it('CONTROL-4CE60929B76C Add device opens an empty dialog with the defaults', async () => {
      db.seed('smart_devices', [LAMP]);
      expect(dialogs(screen())).toEqual([]);

      const tree = await openAdd();

      expect(dialogs(tree).map((node) => node.props['aria-label'])).toEqual([t('dialogTitle.addDevice')]);
      expect(field(tree, t('devices.name')).props.value).toBe('');
      expect(field(tree, t('devices.type')).props.value).toBe('light');
      expect(field(tree, t('devices.room')).props.value).toBe('');
      expect(field(tree, t('devices.brand')).props.value).toBe('');
      expect(field(tree, t('devices.integration')).props.value).toBe('manual');
      expect(field(tree, t('devices.status')).props.value).toBe('unknown');
      expect(field(tree, t('devices.lastState')).props.value).toBe('');
      expect(field(tree, t('devices.note')).props.value).toBe('');
      expect(writes()).toEqual([]);
    });

    it('CONTROL-F736ABDAC79B the dialog’s own close dismisses it and saves nothing', async () => {
      const tree = await openAdd();
      fill(t('devices.name'), 'Half typed');
      const [dialog] = dialogs(tree);
      expect(dialog.props['aria-label']).toBe(t('dialogTitle.addDevice'));

      (dialog.props.onClose as () => void)();

      const closed = screen();
      expect(dialogs(closed)).toEqual([]);
      expect(db.table('smart_devices')).toEqual([]);
      // Reopened, it starts blank again rather than with the abandoned text.
      expect(field(await openAdd(), t('devices.name')).props.value).toBe('');
    });

    it('CONTROL-060D60FE221D Cancel closes the dialog without saving the edit', async () => {
      db.seed('smart_devices', [LAMP]);
      await openEdit('Hall lamp');
      const tree = fill(t('devices.name'), 'Renamed lamp');
      const cancel = byName(form(tree), t('devices.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      const closed = screen();
      expect(dialogs(closed)).toEqual([]);
      expect(writes()).toEqual([]);
      expect(stored('dev-lamp')).toMatchObject({ name: 'Hall lamp' });
      expect(has(closed, 'Hall lamp')).toBe(true);
      expect(has(closed, 'Renamed lamp')).toBe(false);
    });

    it('CONTROL-154EE0B973D0 submitting the form adds the device to this family, closes the dialog and shows it on the list', async () => {
      await openAdd();
      fill(t('devices.name'), '  Porch camera  ');
      fill(t('devices.type'), 'camera');
      fill(t('devices.room'), ' Porch ');
      fill(t('devices.brand'), ' Arlo ');
      fill(t('devices.integration'), 'google');
      fill(t('devices.status'), 'online');
      fill(t('devices.lastState'), ' Recording ');
      const tree = fill(t('devices.note'), ' Faces the drive ');

      await submit(form(tree));

      expect(db.table('smart_devices')).toHaveLength(1);
      expect(db.table('smart_devices')[0]).toMatchObject({
        family_id: FAMILY, created_by: h.app.userId, name: 'Porch camera', type: 'camera', room: 'Porch', brand: 'Arlo',
        integration: 'google', status: 'online', last_state: 'Recording', note: 'Faces the drive',
      });
      expect(h.toasts.success).toHaveLength(1);
      expect(h.toasts.error).toEqual([]);
      const after = screen();
      expect(dialogs(after)).toEqual([]);
      expect(nodes(after).filter((node) => node.type === 'h4').map((node) => text(node))).toEqual(['Porch']);
      expect(text(row(after, 'Porch camera'))).toBe('Porch cameracamera · Arlo · Google Home · Recording');
      expect(text(after)).toContain(`${t('devices.devices')}1${t('devices.online')}1${t('devices.offline')}0`);
    });

    it('CONTROL-154EE0B973D0 a save the database fails or refuses is reported, keeps the dialog and what was typed', async () => {
      db.seed('smart_devices', [LAMP]);
      await openEdit('Hall lamp');
      const tree = fill(t('devices.name'), 'Stair lamp');
      failing('update');

      await submit(form(tree));

      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(stored('dev-lamp')).toMatchObject({ name: 'Hall lamp' });
      let after = screen();
      expect(dialogs(after)).toHaveLength(1);
      expect(field(after, t('devices.name')).props.value).toBe('Stair lamp');
      expect(submitButton(after).props.disabled).toBe(false);

      // The row is gone (or RLS refused): zero rows written is not "Updated".
      h.fault = null;
      db.replace('smart_devices', []);
      await submit(form(after));
      expect(h.toasts.error).toEqual([failed, notSaved]);
      expect(h.toasts.success).toEqual([]);
      after = screen();
      expect(dialogs(after)).toHaveLength(1);

      // And a failed insert is reported the same way.
      await click(byName(form(after), t('devices.cancel'), 'button'));
      await openAdd();
      const adding = fill(t('devices.name'), 'Shed plug');
      failing('insert');
      await submit(form(adding));
      expect(h.toasts.error).toEqual([failed, notSaved, failed]);
      expect(db.table('smart_devices')).toEqual([]);
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('CONTROL-154EE0B973D0 submitting without a name says a name is required, saves nothing and keeps the dialog', async () => {
      db.seed('smart_devices', [LAMP]);
      await openAdd();
      fill(t('devices.room'), 'Garage');
      // Spaces are not a name either.
      const tree = fill(t('devices.name'), '   ');

      await submit(form(tree));

      expect(h.toasts.error).toEqual([t('actions.nameIsRequired')]);
      expect(h.toasts.success).toEqual([]);
      expect(writes()).toEqual([]);
      let after = screen();
      expect(dialogs(after)).toHaveLength(1);
      expect(field(after, t('devices.room')).props.value).toBe('Garage');
      expect(submitButton(after).props.disabled).toBe(false);

      // The same for an edit whose name was cleared: the device keeps its name.
      await click(byName(form(after), t('devices.cancel'), 'button'));
      await openEdit('Hall lamp');
      await submit(form(fill(t('devices.name'), '')));
      expect(h.toasts.error).toEqual([t('actions.nameIsRequired'), t('actions.nameIsRequired')]);
      expect(stored('dev-lamp')).toMatchObject({ name: 'Hall lamp' });
      after = screen();
      expect(dialogs(after)).toHaveLength(1);

      // Named, the same dialog then saves.
      await submit(form(fill(t('devices.name'), 'Stair lamp')));
      expect(stored('dev-lamp')).toMatchObject({ name: 'Stair lamp' });
      expect(dialogs(screen())).toEqual([]);
    });

    it('CONTROL-6DEB6D6571AC the Name field renames the device', async () => {
      db.seed('smart_devices', [LAMP]);
      const opened = await openEdit('Hall lamp');
      const name = field(opened, t('devices.name'));
      expect(name.type).toBe('input');
      expect(name.props.placeholder).toBe(t('devices.livingRoomLamp'));

      change(name, 'Landing lamp');
      const typed = screen();
      expect(field(typed, t('devices.name')).props.value).toBe('Landing lamp');
      await submit(form(typed));

      expect(stored('dev-lamp')).toMatchObject({ ...LAMP, name: 'Landing lamp' });
      const after = screen();
      expect(has(after, 'Landing lamp')).toBe(true);
      expect(has(after, 'Hall lamp')).toBe(false);
    });

    it('CONTROL-5B4A791FA390 the Type select offers every device type and saves the one picked', async () => {
      db.seed('smart_devices', [LAMP]);
      const opened = await openEdit('Hall lamp');
      const type = field(opened, t('devices.type'));
      expect(type.type).toBe('select');
      expect(optionValues(type)).toEqual(['light', 'lock', 'thermostat', 'camera', 'sensor', 'plug', 'hub', 'speaker', 'doorbell', 'vacuum', 'other']);

      change(type, 'thermostat');
      const picked = screen();
      expect(field(picked, t('devices.type')).props.value).toBe('thermostat');
      await submit(form(picked));

      expect(stored('dev-lamp')).toMatchObject({ ...LAMP, type: 'thermostat' });
      expect(text(row(screen(), 'Hall lamp'))).toBe('Hall lampthermostat · Hue · Apple HomeKit · On');
    });

    it('CONTROL-A199FCEB6583 the Room field moves the device to another room, and cleared leaves it unassigned', async () => {
      db.seed('smart_devices', [LAMP]);
      const opened = await openEdit('Hall lamp');
      const room = field(opened, t('devices.room'));
      expect(room.type).toBe('input');

      change(room, 'Attic');
      const typed = screen();
      expect(field(typed, t('devices.room')).props.value).toBe('Attic');
      await submit(form(typed));

      expect(stored('dev-lamp')).toMatchObject({ ...LAMP, room: 'Attic' });
      expect(nodes(screen()).filter((node) => node.type === 'h4').map((node) => text(node))).toEqual(['Attic']);

      await openEdit('Hall lamp');
      await submit(form(fill(t('devices.room'), '   ')));
      expect(stored('dev-lamp')).toMatchObject({ room: null });
      expect(nodes(screen()).filter((node) => node.type === 'h4').map((node) => text(node))).toEqual(['Unassigned']);
    });

    it('CONTROL-BC0C49B2E52C the Brand field saves the brand shown on the row', async () => {
      db.seed('smart_devices', [LAMP]);
      const opened = await openEdit('Hall lamp');
      const brand = field(opened, t('devices.brand'));
      expect(brand.type).toBe('input');

      change(brand, 'Nanoleaf');
      const typed = screen();
      expect(field(typed, t('devices.brand')).props.value).toBe('Nanoleaf');
      await submit(form(typed));

      expect(stored('dev-lamp')).toMatchObject({ ...LAMP, brand: 'Nanoleaf' });
      expect(text(row(screen(), 'Hall lamp'))).toBe('Hall lamplight · Nanoleaf · Apple HomeKit · On');
    });

    it('CONTROL-2FD6B28C99DD the Integration select offers every ecosystem by its name and saves the one picked', async () => {
      db.seed('smart_devices', [LAMP]);
      const opened = await openEdit('Hall lamp');
      const integration = field(opened, t('devices.integration'));
      expect(integration.type).toBe('select');
      expect(optionValues(integration)).toEqual(['homekit', 'google', 'alexa', 'smartthings', 'matter', 'manual', 'other']);
      expect(optionLabels(integration)).toEqual(['Apple HomeKit', 'Google Home', 'Amazon Alexa', 'SmartThings', 'Matter', 'Manual', 'Other']);

      change(integration, 'smartthings');
      const picked = screen();
      expect(field(picked, t('devices.integration')).props.value).toBe('smartthings');
      await submit(form(picked));

      expect(stored('dev-lamp')).toMatchObject({ ...LAMP, integration: 'smartthings' });
      expect(text(row(screen(), 'Hall lamp'))).toBe('Hall lamplight · Hue · SmartThings · On');
    });

    it('CONTROL-8FC44B67927B the Status select offers the three statuses and saves the one picked', async () => {
      db.seed('smart_devices', [LAMP]);
      const opened = await openEdit('Hall lamp');
      const status = field(opened, t('devices.status'));
      expect(status.type).toBe('select');
      expect(optionValues(status)).toEqual(['online', 'offline', 'unknown']);

      change(status, 'offline');
      const picked = screen();
      expect(field(picked, t('devices.status')).props.value).toBe('offline');
      await submit(form(picked));

      expect(stored('dev-lamp')).toMatchObject({ ...LAMP, status: 'offline' });
      const after = screen();
      expect(cycleButton(after, 'Hall lamp').props.className).toBe('text-danger');
      expect(text(after)).toContain(`${t('devices.online')}0${t('devices.offline')}1`);
    });

    it('CONTROL-290EC8A666F2 the Last state field saves the state shown on the row', async () => {
      db.seed('smart_devices', [LAMP]);
      const opened = await openEdit('Hall lamp');
      const lastState = field(opened, t('devices.lastState'));
      expect(lastState.type).toBe('input');
      expect(lastState.props.placeholder).toBe(t('devices.on72FLocked'));

      change(lastState, 'Dimmed 40%');
      const typed = screen();
      expect(field(typed, t('devices.lastState')).props.value).toBe('Dimmed 40%');
      await submit(form(typed));

      expect(stored('dev-lamp')).toMatchObject({ ...LAMP, last_state: 'Dimmed 40%' });
      expect(text(row(screen(), 'Hall lamp'))).toBe('Hall lamplight · Hue · Apple HomeKit · Dimmed 40%');
    });

    it('CONTROL-A2E399C57ED3 the Note field saves the note and shows it when the device is opened again', async () => {
      db.seed('smart_devices', [LAMP]);
      const opened = await openEdit('Hall lamp');
      const note = field(opened, t('devices.note'));
      expect(note.type).toBe('textarea');

      change(note, 'Replace before winter');
      const typed = screen();
      expect(field(typed, t('devices.note')).props.value).toBe('Replace before winter');
      await submit(form(typed));

      expect(stored('dev-lamp')).toMatchObject({ ...LAMP, note: 'Replace before winter' });
      expect(field(await openEdit('Hall lamp'), t('devices.note')).props.value).toBe('Replace before winter');
    });

    it('CONTROL-E5F0FE031DFA the submit button is the form’s submit, goes busy while the save is in flight and a second submit then writes nothing more', async () => {
      await openAdd();
      const tree = fill(t('devices.name'), 'Shed plug');
      const button = submitButton(tree);
      expect(button.props.disabled).toBe(false);
      expect(button.props['data-loading']).toBe(false);
      expect(button.props.onClick).toBeUndefined();

      // Pressing it submits the form: start that save and look before it lands.
      const first = submit(form(tree));
      const busy = screen();
      expect(submitButton(busy).props.disabled).toBe(true);
      expect(submitButton(busy).props['data-loading']).toBe(true);
      // Enter while it is busy reaches the form without touching the button.
      await submit(form(busy));
      await first;
      await settle();

      expect(db.table('smart_devices').map((device) => device.name)).toEqual(['Shed plug']);
      expect(h.toasts.success).toHaveLength(1);
      const after = screen();
      expect(dialogs(after)).toEqual([]);
      expect(allByName(after, t('devices.edit'), 'button')).toHaveLength(1);
    });
  });
});
