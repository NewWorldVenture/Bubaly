// components/modules/binder-module.tsx — the Household Binder. A family keeps
// its Wi-Fi passwords, alarm codes, shutoffs and key contacts here, grouped by
// category, with a sensitive value masked until someone taps the eye. An entry
// is added or edited in one dialog (category, label, value, note and the
// sensitive flag) and deleted after the browser's own "are you sure".
//
// The REAL BinderModule, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook,
// the Supabase client, app context, toast, the locale provider, the browser's
// confirm() and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { BINDER_CATEGORIES, binderCategoryLabel, maskValue } from '@/lib/home/binder';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the
// user sees it (as the tax vault's test does).
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { BinderModule } = await import('@/components/modules/binder-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const fail = { code: 'XX000', message: 'database unavailable' };

let db: ReturnType<typeof createInMemorySupabase>;
/** What the browser's own "are you sure" answers, and what it was asked. */
let confirmAnswer: boolean;
let asked: string[];

const ROUTER = { id: 'info-router', family_id: FAMILY, category: 'wifi', label: 'Home Wi-Fi', value: 'hunter2-wifi', note: 'Router is in the hall closet', is_sensitive: true, sort: 0, created_by: 'user-1' };
const ALARM = { id: 'info-alarm', family_id: FAMILY, category: 'code', label: 'Alarm code', value: '4417', note: null, is_sensitive: true, sort: 0, created_by: 'user-1' };
const WATER = { id: 'info-water', family_id: FAMILY, category: 'shutoff', label: 'Water main', value: 'Basement, left of the heater', note: null, is_sensitive: false, sort: 0, created_by: 'user-1' };

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  Object.assign(h.app, { role: 'parent' });
  confirmAnswer = true; asked = [];
  vi.stubGlobal('confirm', (question: string) => { asked.push(question); return confirmAnswer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(BinderModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const saved = () => db.table('household_info');
const writes = () => h.calls.filter((call) => call.table === 'household_info'
  && call.calls.some((method) => method === 'insert' || method === 'update' || method === 'delete'));

function seed() {
  db.seed('household_info', [ROUTER, ALARM, WATER]);
}

/** The control inside the dialog's field with this label. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(form(tree)).find((node) => node.type === 'label'
    && Array.isArray(node.props.children) && (node.props.children as ReactNode[])[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`the field labelled ${label} holds no control`);
  return control;
}
/** The sensitive checkbox, found through the label that names it. */
function sensitiveLabel(tree: ReactNode): Node {
  const label = nodes(form(tree)).find((node) => node.type === 'label' && text(node).includes(t('binder.sensitiveMaskByDefault')));
  if (!label) throw new Error('no sensitive label');
  return label;
}
function sensitiveBox(tree: ReactNode): Node {
  const box = nodes(sensitiveLabel(tree)).find((node) => node.type === 'input' && node.props.type === 'checkbox');
  if (!box) throw new Error('the sensitive label holds no checkbox');
  return box;
}
const tick = (box: Node, checked: boolean) => (box.props.onChange as (event: unknown) => void)({ target: { checked } });
const submitButton = (tree: ReactNode) => {
  const buttons = nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(buttons).toHaveLength(1);
  return buttons[0];
};

/** The entry's card on screen: its label, value, note and buttons. */
function card(tree: ReactNode, label: string): Node {
  const found = nodes(tree).find((node) => node.type === 'div'
    && typeof node.props.className === 'string' && node.props.className.includes('rounded-xl')
    && nodes(node).some((inner) => inner.type === 'p' && text(inner) === label));
  if (!found) throw new Error(`no entry called ${label} on screen`);
  return found;
}
const headings = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h4').map((node) => text(node));
const openAdd = () => click(byName(screen(), t('binder.addEntry'), 'button'));

describe('the household binder', () => {
  it('CONTROL-C7399DA5866F a failed read shows the error with a retry that re-reads the binder', async () => {
    seed();
    h.readErrors = { household_info: 'network down' };
    const broken = screen();
    const alert = nodes(broken).find((node) => node.props.role === 'alert');
    expect(text(alert)).toContain(t('binderModule.couldNotLoadHouseholdBinder'));
    expect(has(broken, WATER.label)).toBe(false);
    expect(allByName(broken, t('binder.addEntry'), 'button')).toHaveLength(0);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['household_info']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(healed, WATER.label)).toBe(true);
  });

  it('an empty binder says so, and a filled one groups entries by category in the binder\'s order with sensitive values masked', () => {
    const empty = screen();
    expect(has(empty, t('binder.yourBinderIsEmpty'))).toBe(true);
    expect(has(empty, t('binderModule.addTheThingsEveryoneForgets'))).toBe(true);

    seed();
    h.rows = {};
    const tree = screen();
    expect(has(tree, t('binder.yourBinderIsEmpty'))).toBe(false);
    expect(headings(tree)).toEqual([binderCategoryLabel('wifi'), binderCategoryLabel('shutoff'), binderCategoryLabel('code')]);
    // Masked: the secret itself is nowhere on screen.
    expect(has(tree, ROUTER.value)).toBe(false);
    expect(text(card(tree, ROUTER.label))).toContain(maskValue(ROUTER.value));
    expect(text(card(tree, ROUTER.label))).toContain(ROUTER.note);
    expect(has(tree, ALARM.value)).toBe(false);
    // Not sensitive: shown as typed.
    expect(text(card(tree, WATER.label))).toContain(WATER.value);
  });

  it('CONTROL-0C147C1EA017 the Add entry button opens a blank Add entry dialog', async () => {
    expect(dialogs(screen())).toHaveLength(0);

    await openAdd();

    const tree = screen();
    expect(dialogs(tree)).toHaveLength(1);
    expect(dialogs(tree)[0].props['aria-label']).toBe(t('dialogTitle.addEntry'));
    expect(field(tree, t('binder.category')).props.value).toBe('wifi');
    expect(field(tree, t('binder.label')).props.value).toBe('');
    expect(field(tree, t('binder.value')).props.value).toBe('');
    expect(field(tree, t('binder.note')).props.value).toBe('');
    expect(sensitiveBox(tree).props.checked).toBe(false);
  });

  describe('an entry on screen', () => {
    it('CONTROL-8731AB0F4805 the reveal button shows a sensitive value and masks it again, one entry at a time', async () => {
      seed();
      const tree = screen();
      // Only sensitive entries with a value have one.
      expect(allByName(tree, t('binder.reveal'), 'button')).toHaveLength(2);
      expect(allByName(card(tree, WATER.label), t('binder.reveal'), 'button')).toHaveLength(0);

      await click(byName(card(tree, ROUTER.label), t('binder.reveal'), 'button'));
      const shown = screen();
      expect(text(card(shown, ROUTER.label))).toContain(ROUTER.value);
      // The other secret stays masked.
      expect(has(shown, ALARM.value)).toBe(false);
      expect(text(card(shown, ALARM.label))).toContain(maskValue(ALARM.value));

      await click(byName(card(shown, ROUTER.label), t('binder.reveal'), 'button'));
      const hidden = screen();
      expect(has(hidden, ROUTER.value)).toBe(false);
      expect(text(card(hidden, ROUTER.label))).toContain(maskValue(ROUTER.value));
      expect(writes()).toHaveLength(0);
    });

    it('CONTROL-CEF72F9B2681 the edit button opens the entry in an Edit entry dialog, and saving updates that entry only', async () => {
      seed();
      await click(byName(card(screen(), ROUTER.label), t('binder.edit'), 'button'));

      const tree = screen();
      expect(dialogs(tree)).toHaveLength(1);
      expect(dialogs(tree)[0].props['aria-label']).toBe(t('dialogTitle.editEntry'));
      expect(field(tree, t('binder.category')).props.value).toBe('wifi');
      expect(field(tree, t('binder.label')).props.value).toBe(ROUTER.label);
      expect(field(tree, t('binder.value')).props.value).toBe(ROUTER.value);
      expect(field(tree, t('binder.note')).props.value).toBe(ROUTER.note);
      expect(sensitiveBox(tree).props.checked).toBe(true);

      change(field(screen(), t('binder.value')), '  correct-horse-staple  ');
      await submit(form(screen()));

      expect(h.toasts.error).toEqual([]);
      expect(h.toasts.success).toHaveLength(1);
      expect(dialogs(screen())).toHaveLength(0);
      const router = saved().find((row) => row.id === ROUTER.id);
      expect(router).toMatchObject({ value: 'correct-horse-staple', label: ROUTER.label, category: 'wifi', is_sensitive: true, note: ROUTER.note });
      expect(saved()).toHaveLength(3);
      expect(saved().find((row) => row.id === ALARM.id)).toMatchObject({ value: ALARM.value });
      // And the screen shows the new value at once: household_info sends no realtime events.
      const after = screen();
      await click(byName(card(after, ROUTER.label), t('binder.reveal'), 'button'));
      expect(text(card(screen(), ROUTER.label))).toContain('correct-horse-staple');
      expect(has(screen(), ROUTER.value)).toBe(false);
    });

    it('CONTROL-5E1C4503E1BE the delete button asks first, deletes only when confirmed, and says when the delete fails or did nothing', async () => {
      seed();
      const remove = (label: string) => click(byName(card(screen(), label), t('binder.delete'), 'button'));
      expect(allByName(screen(), t('binder.delete'), 'button')).toHaveLength(3);

      // Declined: nothing is touched.
      confirmAnswer = false;
      await remove(WATER.label);
      expect(asked).toEqual([t('binderModule.deleteThisEntry')]);
      expect(saved()).toHaveLength(3);
      expect(writes()).toHaveLength(0);

      // The database fails: the failure is said and the row stays.
      confirmAnswer = true;
      h.fault = (table, calls) => (table === 'household_info' && calls.includes('delete') ? fail : null);
      await remove(WATER.label);
      expect(h.toasts.error).toEqual([describeDbError(fail)]);
      expect(saved()).toHaveLength(3);
      expect(h.toasts.success).toEqual([]);
      h.fault = null;

      // Confirmed: that row goes, the others stay.
      await remove(WATER.label);
      expect(saved().map((row) => row.id)).toEqual([ROUTER.id, ALARM.id]);
      expect(h.toasts.success).toEqual([t('binderModule.deleted')]);
      // And the screen shows it gone, with its category heading.
      const after = screen();
      expect(has(after, WATER.label)).toBe(false);
      expect(headings(after)).toEqual([binderCategoryLabel('wifi'), binderCategoryLabel('code')]);
      expect(allByName(after, t('binder.delete'), 'button')).toHaveLength(2);

      // A row someone else already removed (or RLS refused): zero rows is not "Deleted".
      db.table('household_info').splice(db.table('household_info').findIndex((row) => row.id === ALARM.id), 1);
      await remove(ALARM.label);
      expect(h.toasts.error).toEqual([describeDbError(fail), t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toEqual([t('binderModule.deleted')]);
      // The entry that is no longer there stops being offered.
      expect(has(screen(), ALARM.label)).toBe(false);
    });

    it('the reveal, edit and delete icons are decoration inside named buttons', () => {
      seed();
      const router = card(screen(), ROUTER.label);
      for (const name of [t('binder.reveal'), t('binder.edit'), t('binder.delete')]) {
        const button = byName(router, name, 'button');
        expect(button.props['aria-label']).toBe(name);
        expect(text(button)).toBe('');
      }
    });
  });

  describe('the entry dialog', () => {
    it('CONTROL-443323990C45 closing the dialog dismisses it without saving', async () => {
      await openAdd();
      change(field(screen(), t('binder.label')), 'Half typed');
      const dialog = dialogs(screen())[0];
      expect(dialog.props['aria-label']).toBe(t('dialogTitle.addEntry'));

      (dialog.props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(saved()).toEqual([]);
      expect(writes()).toHaveLength(0);
      // Opened again, it starts blank.
      await openAdd();
      expect(field(screen(), t('binder.label')).props.value).toBe('');
    });

    it('CONTROL-00031900EA73 submitting the form files the entry for this family with everything typed, trimmed, and closes the dialog', async () => {
      await openAdd();
      change(field(screen(), t('binder.category')), 'insurance');
      change(field(screen(), t('binder.label')), '  Home policy  ');
      change(field(screen(), t('binder.value')), '  HO-778-2231  ');
      change(field(screen(), t('binder.note')), '  Agent: Rosa, 555-0100  ');

      await submit(form(screen()));

      expect(saved()).toHaveLength(1);
      expect(saved()[0]).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', category: 'insurance', label: 'Home policy',
        value: 'HO-778-2231', note: 'Agent: Rosa, 555-0100', is_sensitive: false,
      });
      expect(h.toasts.error).toEqual([]);
      expect(h.toasts.success).toHaveLength(1);
      expect(h.toasts.success[0]).not.toBe('');
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      // The binder shows the new entry without a reload, under its category.
      expect(has(after, t('binder.yourBinderIsEmpty'))).toBe(false);
      expect(headings(after)).toEqual([binderCategoryLabel('insurance')]);
      expect(text(card(after, 'Home policy'))).toContain('HO-778-2231');
      expect(text(card(after, 'Home policy'))).toContain('Agent: Rosa, 555-0100');
    });

    it('a blank value and note are stored as empty, not as blank text', async () => {
      await openAdd();
      change(field(screen(), t('binder.label')), 'Trash day');
      change(field(screen(), t('binder.value')), '   ');
      change(field(screen(), t('binder.note')), '   ');

      await submit(form(screen()));

      expect(saved()).toHaveLength(1);
      expect(saved()[0]).toMatchObject({ label: 'Trash day', value: null, note: null, category: 'wifi' });
    });

    it('a blank label is refused out loud, files nothing and keeps the dialog open', async () => {
      await openAdd();
      change(field(screen(), t('binder.label')), '   ');
      change(field(screen(), t('binder.value')), 'something');

      await submit(form(screen()));

      expect(saved()).toEqual([]);
      expect(writes()).toHaveLength(0);
      expect(dialogs(screen())).toHaveLength(1);
      expect(h.toasts.success).toEqual([]);
      expect(h.toasts.error).toEqual([t('binderModule.enterALabel')]);
      expect(h.toasts.error[0]).toBe('Enter a label.');
    });

    it('a failed save says why and keeps what was typed; a save RLS refused is not reported as saved', async () => {
      seed();
      h.fault = (table, calls) => (table === 'household_info' && calls.includes('insert') ? fail : null);
      await openAdd();
      change(field(screen(), t('binder.label')), 'Garage code');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([describeDbError(fail)]);
      expect(h.toasts.success).toEqual([]);
      expect(dialogs(screen())).toHaveLength(1);
      expect(field(screen(), t('binder.label')).props.value).toBe('Garage code');
      expect(saved()).toHaveLength(3);
      // Not stuck pending after the failure.
      expect(submitButton(screen()).props.disabled).toBe(false);
      h.fault = null;
      (dialogs(screen())[0].props.onClose as () => void)();

      // An edit of a row that is gone: zero rows written.
      await click(byName(card(screen(), WATER.label), t('binder.edit'), 'button'));
      db.table('household_info').splice(db.table('household_info').findIndex((row) => row.id === WATER.id), 1);
      change(field(screen(), t('binder.note')), 'moved');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([describeDbError(fail), t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toEqual([]);
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('CONTROL-A5FC52901D91 the category select offers every binder category by name and files the one picked', async () => {
      await openAdd();
      const select = field(screen(), t('binder.category'));
      expect(select.type).toBe('select');
      const options = nodes(select).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]);
      expect(options).toEqual(BINDER_CATEGORIES.map((c) => [c, binderCategoryLabel(c)]));

      change(select, 'emergency');
      expect(field(screen(), t('binder.category')).props.value).toBe('emergency');
      change(field(screen(), t('binder.label')), 'Poison control');
      await submit(form(screen()));

      expect(saved()[0]).toMatchObject({ category: 'emergency', label: 'Poison control' });
    });

    it('CONTROL-953121F70F46 the Label field is a labelled text box with a hint, and what is typed is the entry\'s label', async () => {
      await openAdd();
      const label = field(screen(), t('binder.label'));
      expect(label.type).toBe('input');
      expect(label.props.placeholder).toBe(t('binder.wiFiPasswordAlarmCode'));

      change(label, 'Guest Wi-Fi');
      expect(field(screen(), t('binder.label')).props.value).toBe('Guest Wi-Fi');
      await submit(form(screen()));

      expect(saved()[0]).toMatchObject({ label: 'Guest Wi-Fi' });
    });

    it('CONTROL-86E3F94F4EC0 the Value field is a labelled text box, and what is typed is the entry\'s value', async () => {
      await openAdd();
      const value = field(screen(), t('binder.value'));
      expect(value.type).toBe('input');

      change(value, 'welcome-guests-42');
      expect(field(screen(), t('binder.value')).props.value).toBe('welcome-guests-42');
      change(field(screen(), t('binder.label')), 'Guest Wi-Fi');
      await submit(form(screen()));

      expect(saved()[0]).toMatchObject({ value: 'welcome-guests-42' });
    });

    it('CONTROL-435A70456048 the Note field is a labelled text area with a hint, and what is typed is the entry\'s note', async () => {
      await openAdd();
      const note = field(screen(), t('binder.note'));
      expect(note.type).toBe('textarea');
      expect(note.props.placeholder).toBe(t('binder.whereWhoHow'));

      change(note, 'Valve is behind the blue panel');
      expect(field(screen(), t('binder.note')).props.value).toBe('Valve is behind the blue panel');
      change(field(screen(), t('binder.label')), 'Gas shutoff');
      await submit(form(screen()));

      expect(saved()[0]).toMatchObject({ note: 'Valve is behind the blue panel' });
    });

    it('CONTROL-93D0461D8854 CONTROL-EC0BDFCB5CD0 the Sensitive checkbox is named by its label and files the entry masked', async () => {
      await openAdd();
      const label = sensitiveLabel(screen());
      expect(text(label).trim()).toBe(t('binder.sensitiveMaskByDefault'));
      const box = sensitiveBox(screen());
      expect(box.props.checked).toBe(false);

      tick(box, true);
      expect(sensitiveBox(screen()).props.checked).toBe(true);
      change(field(screen(), t('binder.label')), 'Safe combination');
      change(field(screen(), t('binder.value')), '12-34-56');
      await submit(form(screen()));

      expect(saved()[0]).toMatchObject({ label: 'Safe combination', value: '12-34-56', is_sensitive: true });

      // And unticking an existing sensitive entry files it unmasked.
      seed();
      h.rows = {};
      await click(byName(card(screen(), ALARM.label), t('binder.edit'), 'button'));
      expect(sensitiveBox(screen()).props.checked).toBe(true);
      tick(sensitiveBox(screen()), false);
      await submit(form(screen()));
      expect(saved().find((row) => row.id === ALARM.id)).toMatchObject({ is_sensitive: false, value: ALARM.value });
    });

    it('only a parent or adult is offered the Sensitive checkbox, since the database refuses anyone else\'s sensitive entry', async () => {
      for (const role of ['child', 'teen', 'caregiver', 'guest']) {
        Object.assign(h.app, { role });
        resetHookSlots(h.hooks);
        await openAdd();
        const tree = screen();
        expect(nodes(form(tree)).some((node) => node.type === 'input' && node.props.type === 'checkbox')).toBe(false);
        expect(has(form(tree), t('binder.sensitiveMaskByDefault'))).toBe(false);
        // The rest of the form still files an ordinary entry.
        change(field(screen(), t('binder.label')), `Bin day ${role}`);
        await submit(form(screen()));
        expect(saved().find((row) => row.label === `Bin day ${role}`)).toMatchObject({ is_sensitive: false });
      }
      for (const role of ['parent', 'adult']) {
        Object.assign(h.app, { role });
        resetHookSlots(h.hooks);
        await openAdd();
        expect(sensitiveBox(screen()).props.checked).toBe(false);
      }
    });

    it('CONTROL-6C42BEFFC3B1 the Cancel button closes the dialog without saving', async () => {
      seed();
      await click(byName(card(screen(), ALARM.label), t('binder.edit'), 'button'));
      change(field(screen(), t('binder.value')), '0000');
      const cancel = byName(form(screen()), t('binder.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(saved().find((row) => row.id === ALARM.id)).toMatchObject({ value: ALARM.value });
    });

    it('CONTROL-15F8272E4D19 the submit button is the form\'s submit, is named for adding or saving, and is pending (one write) while a save is in flight', async () => {
      seed();
      await openAdd();
      const add = submitButton(screen());
      expect(add.props.type).toBe('submit');
      const addName = text(add).trim();
      expect(addName).not.toBe('');
      expect(add.props.disabled).toBe(false);

      change(field(screen(), t('binder.label')), 'Babysitter notes');
      const onSubmit = form(screen()).props.onSubmit as (event: unknown) => Promise<unknown>;
      const event = { preventDefault: vi.fn(), currentTarget: {} };
      const first = onSubmit(event);
      const busy = screen();
      expect(submitButton(busy).props.disabled).toBe(true);
      expect(submitButton(busy).props['data-loading']).toBe(true);
      // Enter pressed again while the first save is in flight: no second insert.
      const again = { preventDefault: vi.fn(), currentTarget: {} };
      const second = (form(busy).props.onSubmit as (event: unknown) => Promise<unknown>)(again);
      await Promise.all([first, second]);
      await settle();
      expect(again.preventDefault).toHaveBeenCalled();
      expect(saved().filter((row) => row.label === 'Babysitter notes')).toHaveLength(1);
      expect(writes()).toHaveLength(1);

      // In the edit dialog the same button is named differently.
      await click(byName(card(screen(), WATER.label), t('binder.edit'), 'button'));
      const save = submitButton(screen());
      expect(save.props.type).toBe('submit');
      expect(text(save).trim()).not.toBe('');
      expect(text(save).trim()).not.toBe(addName);
      expect(save.props.disabled).toBe(false);
    });
  });
});
