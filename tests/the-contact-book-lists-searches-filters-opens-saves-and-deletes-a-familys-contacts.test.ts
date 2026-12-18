// components/modules/contacts-module.tsx — the family's contact book. The page
// lists every contact, narrows the list by a search box and by category tabs,
// keeps the emergency contacts in a strip on top, opens one contact in a detail
// panel (call, email, copy, map, timeline, edit, delete), and adds or edits a
// contact in one dialog. Every control on the page and in the dialog is driven
// here the way a user would — click, type, pick, tick, submit — and the outcome
// is read back from the database, the screen and the toasts.
//
// The REAL ContactsModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the realtime
// hook, the Supabase client, app context, toast, the locale provider, next/link,
// the UI primitives (plain host elements) and the three browser globals the
// page calls (window.open, confirm, navigator.clipboard).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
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
vi.mock('@/components/ui/badge', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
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

const { ContactsModule } = await import('@/components/modules/contacts-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

const CONTACT_DEFAULTS = {
  family_id: FAMILY, created_by: 'user-1', relationship: '', category: 'other', phone: null, phone_alt: null, email: null,
  address: null, specialty: null, organization: null, notes: null, is_emergency: false, birthday_month: null, birthday_day: null,
};
const GRACE = {
  id: 'contact-grace', name: 'Grace Hopper', relationship: 'Pediatrician', category: 'doctor', phone: '+1 (555) 010-2000',
  phone_alt: '555-010-2001', email: 'grace@clinic.example', address: '1 Main St, Springfield', specialty: 'Pediatrics',
  organization: 'Riverside Clinic', notes: 'Closed on Fridays', is_emergency: true, birthday_month: 3, birthday_day: 9,
};
const ALAN = { id: 'contact-alan', name: 'Alan Turing', relationship: 'Soccer coach', category: 'coach', organization: 'Rovers FC' };
const NORA = { id: 'contact-nora', name: 'Nora Lin', relationship: 'Next door', category: 'neighbor', phone: '555-777-8888' };

let db: ReturnType<typeof createInMemorySupabase>;
/** While set, every database call waits on it: a write that is still in flight. */
let hold: Promise<void> | null;
let opened: unknown[][];
let copied: string[];
let confirmAnswer: boolean;
let confirmAsked: string[];

/** The same database, answering only once `hold` lets go. */
function held<T extends object>(target: T): T {
  const builder = (inner: object): object => {
    const proxy: object = new Proxy(inner, {
      get(object, key) {
        if (key === 'then') {
          return (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
            (hold ?? Promise.resolve()).then(() => (object as PromiseLike<unknown>).then(resolve, reject));
        }
        const value = Reflect.get(object, key);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          const result = Reflect.apply(value, object, args);
          return result === object ? proxy : result;
        };
      },
    });
    return proxy;
  };
  return new Proxy(target, {
    get(object, key, receiver) {
      if (key !== 'from') return Reflect.get(object, key, receiver);
      return (table: string) => builder((object as unknown as { from(name: string): object }).from(table));
    },
  });
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: { family_contacts: CONTACT_DEFAULTS } });
  hold = null;
  h.db = held(db);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  opened = []; copied = []; confirmAnswer = true; confirmAsked = [];
  vi.stubGlobal('window', { open: (...args: unknown[]) => { opened.push(args); return null; } });
  vi.stubGlobal('confirm', (question: string) => { confirmAsked.push(question); return confirmAnswer; });
  vi.stubGlobal('navigator', { clipboard: { writeText: async (value: string) => { copied.push(value); } } });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(ContactsModule));
const contacts = () => db.table('family_contacts');
const stored = (id: string) => contacts().find((row) => row.id === id);
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const writes = () => h.calls.filter((call) => call.table === 'family_contacts' && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const within = (node: Node) => nodes(node.props.children as ReactNode);

/** The list's rows: the button that names a contact and says whether its panel is open. */
const rowButtons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button' && typeof node.props['aria-expanded'] === 'boolean');
const listed = (tree: ReactNode) => rowButtons(tree).map((node) => text(nodes(node).find((inner) => inner.type === 'p')));
function rowButton(tree: ReactNode, name: string): Node {
  const found = rowButtons(tree).find((node) => text(node).includes(name));
  if (!found) throw new Error(`no row for ${name}`);
  return found;
}
/** The whole row (its click target for the mouse), which holds the row button. */
function row(tree: ReactNode, name: string): Node {
  const found = nodes(tree).find((node) => node.type === 'div' && node.props.role === 'presentation' && text(node).includes(name));
  if (!found) throw new Error(`no row for ${name}`);
  return found;
}
/** The detail panel, or undefined when no contact is open. */
const panel = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'div' && String(node.props.className ?? '').includes('sticky top-4'));
function openPanel(tree: ReactNode): Node {
  const found = panel(tree);
  if (!found) throw new Error('no contact is open');
  return found;
}
/** Open a contact's detail panel from its row, and return the panel. */
async function select(name: string): Promise<Node> {
  await click(rowButton(screen(), name));
  return openPanel(screen());
}

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = within(wrapper).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
/** A radio or checkbox found by the label that wraps it, and that label. */
function choice(tree: ReactNode, type: 'radio' | 'checkbox', label: string): { label: Node; input: Node } {
  for (const wrapper of nodes(tree).filter((node) => node.type === 'label')) {
    const input = (wrapper.props.children as ReactNode[]).find?.((child) => nodes(child)[0]?.type === 'input' && nodes(child)[0].props.type === type);
    if (input && text(wrapper).trim().startsWith(label)) return { label: wrapper, input: nodes(input)[0] };
  }
  throw new Error(`no ${type} labelled ${label}`);
}
const options = (select: Node) => within(select).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]);
/** The dialog's submit: the button the browser fires the form's onSubmit from. */
function submitButton(tree: ReactNode): Node {
  const buttons = within(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(buttons).toHaveLength(1);
  return buttons[0];
}

/**
 * What the browser would post from the open form after the user's edits. Each
 * edit is keyed by the ELEMENT the test located, so a field that is not on the
 * form cannot be filled. Text fields post what was typed (or their default); a
 * radio posts its value only when it is the checked one of its group; a
 * checkbox posts "on" only when ticked.
 */
function posted(tree: ReactNode, edits: [Node, string | boolean][]): Record<string, string> {
  const fields = within(form(tree)).filter((node) => typeof node.props.name === 'string');
  for (const [node] of edits) expect(fields).toContain(node);
  const edit = new Map(edits);
  const out: Record<string, string> = {};
  for (const node of fields) {
    const name = node.props.name as string;
    if (node.props.type === 'radio') {
      const groupEdited = fields.some((other) => other.props.name === name && edit.get(other) === true);
      const checked = groupEdited ? edit.get(node) === true : Boolean(node.props.defaultChecked);
      if (checked) out[name] = String(node.props.value);
      else if (!(name in out)) out[name] = '';
    } else if (node.props.type === 'checkbox') {
      out[name] = (edit.has(node) ? edit.get(node) === true : Boolean(node.props.defaultChecked)) ? 'on' : '';
    } else {
      out[name] = edit.has(node) ? String(edit.get(node)) : String(node.props.defaultValue ?? '');
    }
  }
  // A radio group with nothing checked posts nothing at all.
  if (out.category === '') delete out.category;
  return out;
}
/** Fill the located fields and submit the form the dialog shows. */
async function save(tree: ReactNode, edits: [Node, string | boolean][]): Promise<void> {
  const values = posted(tree, edits);
  // An unticked checkbox is absent from the post; '' is what the harness can send, and it is not "on".
  await submit(form(tree), values);
}

async function openAdd(): Promise<ReactNode> {
  await click(byName(screen(), t('contacts.addContact'), 'button'));
  const tree = screen();
  expect(dialogTitles(tree)).toEqual([t('contactsModule.newContact')]);
  return tree;
}
async function openEdit(name: string): Promise<ReactNode> {
  const open = await select(name);
  await click(byName(open, t('contacts.edit'), 'button'));
  const tree = screen();
  expect(dialogTitles(tree)).toEqual([t('contactsModule.editContact')]);
  return tree;
}
/** Add a contact called Mae Jemison with one more located field filled, then open her panel. */
async function addWith(label: string, name: string, value: string): Promise<Node> {
  const tree = await openAdd();
  const control = field(tree, label);
  expect(control.props.name).toBe(name);
  await save(tree, [[field(tree, t('contacts.fullName')), 'Mae Jemison'], [control, value]]);
  expect(h.toasts.error).toEqual([]);
  expect(dialogs(screen())).toHaveLength(0);
  return select('Mae Jemison');
}
const added = () => contacts().find((entry) => entry.name === 'Mae Jemison');

describe('the contact book', () => {
  it('CONTROL-6C5AE4EF1A90 a failed read shows the error with a retry that re-reads the contacts', async () => {
    db.seed('family_contacts', [GRACE]);
    h.readErrors = { family_contacts: 'network down' };
    const broken = screen();
    expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain('network down');
    expect(has(broken, 'Grace Hopper')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['family_contacts']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(listed(healed)).toEqual(['Grace Hopper']);
  });

  describe('the header', () => {
    const searchBox = (tree: ReactNode) => {
      const found = nodes(tree).filter((node) => node.type === 'input' && node.props.placeholder === t('contacts.searchContacts'));
      expect(found).toHaveLength(1);
      return found[0];
    };

    it('CONTROL-6E6060A0F6B0 typing in the search box narrows the list by name, phone, email, relationship or organization', async () => {
      db.seed('family_contacts', [GRACE, ALAN, NORA]);
      expect(listed(screen())).toEqual(['Grace Hopper', 'Alan Turing', 'Nora Lin']);
      expect(searchBox(screen()).props.value).toBe('');

      change(searchBox(screen()), 'tUr');
      expect(searchBox(screen()).props.value).toBe('tUr');
      expect(listed(screen())).toEqual(['Alan Turing']);
      change(searchBox(screen()), '777');
      expect(listed(screen())).toEqual(['Nora Lin']);
      change(searchBox(screen()), 'CLINIC.example');
      expect(listed(screen())).toEqual(['Grace Hopper']);
      change(searchBox(screen()), 'next door');
      expect(listed(screen())).toEqual(['Nora Lin']);
      change(searchBox(screen()), 'rovers');
      expect(listed(screen())).toEqual(['Alan Turing']);

      change(searchBox(screen()), 'nobody at all');
      const none = screen();
      expect(listed(none)).toEqual([]);
      expect(has(none, t('contacts.noContactsFound'))).toBe(true);
      expect(has(none, t('contactsModule.emptySearch'))).toBe(true);
      expect(has(none, t('contactsModule.emptyContacts'))).toBe(false);
    });

    it('CONTROL-995B55B52D7C the Clear search button appears once something is typed and empties the search', async () => {
      db.seed('family_contacts', [GRACE, ALAN]);
      expect(allByName(screen(), t('reminders.clearSearch'), 'button')).toHaveLength(0);
      change(searchBox(screen()), 'grace');
      const narrowed = screen();
      expect(listed(narrowed)).toEqual(['Grace Hopper']);
      expect(t('reminders.clearSearch')).toBe('Clear search');

      await click(byName(narrowed, 'Clear search', 'button'));

      const cleared = screen();
      expect(searchBox(cleared).props.value).toBe('');
      expect(listed(cleared)).toEqual(['Grace Hopper', 'Alan Turing']);
      expect(allByName(cleared, 'Clear search', 'button')).toHaveLength(0);
    });

    it('CONTROL-07E5A7E662E7 CONTROL-AB22303CBDB7 the header Add Contact button opens a blank new-contact dialog', async () => {
      db.seed('family_contacts', [GRACE]);
      expect(dialogs(screen())).toHaveLength(0);
      await click(byName(screen(), 'Add Contact', 'button'));
      const tree = screen();
      expect(dialogTitles(tree)).toEqual(['New Contact']);
      expect(t('contactsModule.newContact')).toBe('New Contact');
      expect(field(tree, t('contacts.fullName')).props.defaultValue).toBe('');
      expect(field(tree, t('contacts.phone')).props.defaultValue).toBe('');
      expect(text(submitButton(tree))).toBe('Add Contact');
    });
  });

  describe('the emergency strip and the category tabs', () => {
    it('CONTROL-2F28CAAC34EC an emergency contact in the strip opens that contact in the detail panel', async () => {
      db.seed('family_contacts', [ALAN, GRACE]);
      const tree = screen();
      expect(has(tree, t('contacts.emergencyContacts'))).toBe(true);
      const strip = nodes(tree).filter((node) => node.type === 'button' && node.props['aria-expanded'] === undefined
        && text(node).includes('Grace Hopper'));
      expect(strip).toHaveLength(1);
      // The strip shows the number to ring, and lists nobody who is not an emergency contact.
      expect(text(strip[0])).toContain('+1 (555) 010-2000');
      expect(nodes(tree).filter((node) => node.type === 'button' && node.props['aria-expanded'] === undefined && text(node).includes('Alan Turing'))).toHaveLength(0);
      expect(panel(tree)).toBeUndefined();

      await click(strip[0]);

      const open = openPanel(screen());
      expect(has(open, 'Grace Hopper')).toBe(true);
      expect(has(open, 'Riverside Clinic')).toBe(true);
      expect(rowButton(screen(), 'Grace Hopper').props['aria-expanded']).toBe(true);
    });

    it('with no emergency contact there is no emergency strip', () => {
      db.seed('family_contacts', [ALAN]);
      expect(has(screen(), t('contacts.emergencyContacts'))).toBe(false);
    });

    it('CONTROL-0FF5F973EEA1 a category tab is offered for each category in use and narrows the list to it', async () => {
      db.seed('family_contacts', [GRACE, ALAN, NORA]);
      const tree = screen();
      const tabBar = nodes(tree).find((node) => node.type === 'div' && String(node.props.className ?? '').includes('tab-bar'));
      expect(within(tabBar!).filter((node) => node.type === 'button').map((node) => text(node).trim()))
        .toEqual(['All (3)', t('contactsModule.categoryDoctor'), t('sports.coach'), t('contactsModule.categoryNeighbor')]);

      await click(byName(tree, t('sports.coach'), 'button'));
      expect(listed(screen())).toEqual(['Alan Turing']);
      await click(byName(screen(), t('contactsModule.categoryDoctor'), 'button'));
      expect(listed(screen())).toEqual(['Grace Hopper']);
    });

    it('CONTROL-0FF5F973EEA1 CONTROL-EF1D48EB0214 the tabs say which filter is on, not only show it', async () => {
      db.seed('family_contacts', [GRACE, ALAN, NORA]);
      /** Each tab's name and its pressed state, as assistive technology is told it. */
      const pressed = (tree: ReactNode) => {
        const tabBar = nodes(tree).find((node) => node.type === 'div' && String(node.props.className ?? '').includes('tab-bar'));
        return within(tabBar!).filter((node) => node.type === 'button').map((node) => [text(node).trim(), node.props['aria-pressed']]);
      };
      const coach = t('sports.coach'); const doctor = t('contactsModule.categoryDoctor'); const neighbor = t('contactsModule.categoryNeighbor');
      expect(pressed(screen())).toEqual([['All (3)', true], [doctor, false], [coach, false], [neighbor, false]]);
      await click(byName(screen(), coach, 'button'));
      expect(pressed(screen())).toEqual([['All (3)', false], [doctor, false], [coach, true], [neighbor, false]]);
      await click(byName(screen(), 'All (3)', 'button'));
      expect(pressed(screen())).toEqual([['All (3)', true], [doctor, false], [coach, false], [neighbor, false]]);
    });

    it('CONTROL-EF1D48EB0214 the All tab counts every contact and lifts the category filter', async () => {
      db.seed('family_contacts', [GRACE, ALAN, NORA]);
      await click(byName(screen(), t('contactsModule.categoryNeighbor'), 'button'));
      const narrowed = screen();
      expect(listed(narrowed)).toEqual(['Nora Lin']);
      // The count is of the whole book, not of the tab that is open.
      await click(byName(narrowed, 'All (3)', 'button'));
      expect(listed(screen())).toEqual(['Grace Hopper', 'Alan Turing', 'Nora Lin']);
    });

    it('CONTROL-D16371B4697D an empty contact book offers Add First Contact, which opens the new-contact dialog', async () => {
      const empty = screen();
      expect(has(empty, t('contacts.noContactsFound'))).toBe(true);
      expect(has(empty, t('contactsModule.emptyContacts'))).toBe(true);
      expect(byName(empty, 'All (0)', 'button')).toBeTruthy();

      await click(byName(empty, 'Add First Contact', 'button'));

      expect(dialogTitles(screen())).toEqual([t('contactsModule.newContact')]);
    });
  });

  describe('a row in the list', () => {
    it('CONTROL-1EF4540715C4 clicking a row opens its contact in the detail panel, and clicking it again closes the panel', async () => {
      db.seed('family_contacts', [GRACE, ALAN]);
      expect(panel(screen())).toBeUndefined();

      await click(row(screen(), 'Alan Turing'));
      expect(has(openPanel(screen()), 'Rovers FC')).toBe(true);
      expect(rowButtons(screen()).map((node) => node.props['aria-expanded'])).toEqual([false, true]);

      // Another row moves the panel to that contact rather than closing it.
      await click(row(screen(), 'Grace Hopper'));
      expect(has(openPanel(screen()), 'Riverside Clinic')).toBe(true);
      expect(rowButtons(screen()).map((node) => node.props['aria-expanded'])).toEqual([true, false]);

      await click(row(screen(), 'Grace Hopper'));
      expect(panel(screen())).toBeUndefined();
      expect(rowButtons(screen()).map((node) => node.props['aria-expanded'])).toEqual([false, false]);
    });

    it('the row button toggles the panel from the keyboard and keeps the click from reaching the row a second time', async () => {
      db.seed('family_contacts', [GRACE]);
      const stop = vi.fn();
      const press = (node: Node) => (node.props.onClick as (event: unknown) => void)({ stopPropagation: stop });
      expect(rowButton(screen(), 'Grace Hopper').props.type).toBe('button');
      press(rowButton(screen(), 'Grace Hopper'));
      expect(stop).toHaveBeenCalledTimes(1);
      expect(rowButton(screen(), 'Grace Hopper').props['aria-expanded']).toBe(true);
      press(rowButton(screen(), 'Grace Hopper'));
      expect(stop).toHaveBeenCalledTimes(2);
      expect(panel(screen())).toBeUndefined();
    });

    it('CONTROL-9676622FDF87 the row call button dials the contact without opening the panel, and is absent without a phone', async () => {
      db.seed('family_contacts', [GRACE, ALAN]);
      const tree = screen();
      const call = allByName(row(tree, 'Grace Hopper'), 'Call Grace Hopper', 'button');
      expect(call).toHaveLength(1);
      expect(allByName(tree, 'Call Alan Turing')).toHaveLength(0);
      const stop = vi.fn();
      (call[0].props.onClick as (event: unknown) => void)({ stopPropagation: stop });

      // Dialled as digits: the tel: address drops the spaces, brackets and dashes.
      expect(opened).toEqual([['tel:+15550102000']]);
      expect(stop).toHaveBeenCalledTimes(1);
      expect(panel(screen())).toBeUndefined();
    });

    it('CONTROL-FAE16F4288BF the row email link is a named mailto link that does not open the panel, and is absent without an email', () => {
      db.seed('family_contacts', [GRACE, ALAN]);
      const tree = screen();
      const mail = allByName(row(tree, 'Grace Hopper'), 'Email Grace Hopper', 'a');
      expect(mail).toHaveLength(1);
      expect(mail[0].props.href).toBe('mailto:grace@clinic.example');
      expect(allByName(tree, 'Email Alan Turing')).toHaveLength(0);
      const stop = vi.fn();
      (mail[0].props.onClick as (event: unknown) => void)({ stopPropagation: stop });
      expect(stop).toHaveBeenCalledTimes(1);
      expect(panel(screen())).toBeUndefined();
    });
  });

  describe('the detail panel', () => {
    it('shows everything saved about the contact', async () => {
      db.seed('family_contacts', [GRACE]);
      const open = text(await select('Grace Hopper'));
      for (const shown of ['Grace Hopper', 'Pediatrician', 'Riverside Clinic', t('contactsModule.categoryDoctor'), t('contacts.emergency'),
        '+1 (555) 010-2000', `555-010-2001 ${t('contactsModule.alternatePhoneSuffix')}`, 'grace@clinic.example', '1 Main St, Springfield',
        'Pediatrics', `${t('family.birthday')}: March 9`, 'Closed on Fridays']) {
        expect(open, shown).toContain(shown);
      }
    });

    it('CONTROL-1714E8BE85AB the pencil button in the panel header opens that contact in the edit dialog', async () => {
      db.seed('family_contacts', [GRACE, ALAN]);
      const open = await select('Alan Turing');
      const pencil = within(open).filter((node) => node.type === 'button' && node.props['aria-label'] === 'Edit');
      expect(pencil).toHaveLength(1);

      await click(pencil[0]);

      const tree = screen();
      expect(dialogTitles(tree)).toEqual(['Edit Contact']);
      expect(t('contactsModule.editContact')).toBe('Edit Contact');
      expect(field(tree, t('contacts.fullName')).props.defaultValue).toBe('Alan Turing');
      expect(field(tree, t('contacts.organization')).props.defaultValue).toBe('Rovers FC');
      expect(choice(tree, 'radio', t('sports.coach')).input.props.defaultChecked).toBe(true);
    });

    it('CONTROL-A70970970E0B the Close button closes the detail panel', async () => {
      db.seed('family_contacts', [GRACE]);
      const open = await select('Grace Hopper');
      await click(byName(open, 'Close', 'button'));
      expect(panel(screen())).toBeUndefined();
      expect(rowButton(screen(), 'Grace Hopper').props['aria-expanded']).toBe(false);
      expect(listed(screen())).toEqual(['Grace Hopper']);
    });

    it('CONTROL-DD5BF3BE1DAD the Relationship timeline link goes to the open contact\'s timeline page', async () => {
      db.seed('family_contacts', [GRACE, ALAN]);
      const link = (open: Node) => allByName(open, t('contacts.relationshipTimeline'), 'a').map((node) => node.props.href);
      expect(link(await select('Grace Hopper'))).toEqual(['/dashboard/contacts/contact-grace']);
      expect(link(await select('Alan Turing'))).toEqual(['/dashboard/contacts/contact-alan']);
    });

    it('CONTROL-C2499179A8FC the Copy button puts the phone number on the clipboard', async () => {
      db.seed('family_contacts', [GRACE]);
      const open = await select('Grace Hopper');
      await click(byName(open, 'Copy', 'button'));
      expect(copied).toEqual(['+1 (555) 010-2000']);
      // ...and says so: without the toast nothing on screen shows the copy happened.
      expect(t('contactsModule.phoneNumberCopied')).toBe('Phone number copied');
      expect(h.toasts).toEqual({ success: ['Phone number copied'], error: [] });
    });

    it('CONTROL-C2499179A8FC a clipboard that refuses the write is reported, not lost', async () => {
      db.seed('family_contacts', [GRACE]);
      vi.stubGlobal('navigator', { clipboard: { writeText: async () => { throw new Error('NotAllowedError'); } } });
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
      process.on('unhandledRejection', onUnhandled);
      try {
        await click(byName(await select('Grace Hopper'), 'Copy', 'button'));
        await settle();
        await new Promise((resolve) => setTimeout(resolve, 0));
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
      expect(t('contactsModule.couldNotCopyPhoneNumber')).toBe('Could not copy the phone number');
      expect(h.toasts).toEqual({ success: [], error: ['Could not copy the phone number'] });
      expect(unhandled).toEqual([]);
    });

    it('CONTROL-C2499179A8FC a browser with no clipboard at all (an insecure page) is reported the same way', async () => {
      db.seed('family_contacts', [GRACE]);
      vi.stubGlobal('navigator', {});
      const open = await select('Grace Hopper');
      // The click must not throw out of the handler: that is a crash the user sees nothing of.
      await expect(click(byName(open, 'Copy', 'button'))).resolves.not.toThrow();
      await settle();
      expect(h.toasts).toEqual({ success: [], error: [t('contactsModule.couldNotCopyPhoneNumber')] });
    });

    it('CONTROL-91A3A30DF6D9 the phone icon beside the number dials the open contact', async () => {
      db.seed('family_contacts', [GRACE, NORA]);
      await click(byName(await select('Nora Lin'), 'Call Nora Lin', 'button'));
      expect(opened).toEqual([['tel:5557778888']]);
      await click(byName(await select('Grace Hopper'), 'Call Grace Hopper', 'button'));
      expect(opened).toEqual([['tel:5557778888'], ['tel:+15550102000']]);
    });

    it('CONTROL-FE57F52E85A0 the icon link beside the email address is a named mailto link to the open contact', async () => {
      db.seed('family_contacts', [GRACE, ALAN]);
      const mail = allByName(await select('Grace Hopper'), 'Email Grace Hopper', 'a');
      expect(mail).toHaveLength(1);
      expect(mail[0].props.href).toBe('mailto:grace@clinic.example');
      // Its only content is the icon, so the name is the aria-label.
      expect(text(mail[0]).trim()).toBe('');
      expect(nodes(await select('Alan Turing')).filter((node) => node.type === 'a' && String(node.props.href).startsWith('mailto:'))).toHaveLength(0);
    });

    it('CONTROL-3548A0B44CCB the Open in Maps button opens the address in a new tab that gets no handle back', async () => {
      db.seed('family_contacts', [GRACE, ALAN]);
      await click(byName(await select('Grace Hopper'), 'Open in Maps', 'button'));
      expect(opened).toEqual([['https://maps.google.com?q=1%20Main%20St%2C%20Springfield', '_blank', 'noopener,noreferrer']]);
      expect(t('findPhoneView.openInMaps')).toBe('Open in Maps');
      expect(allByName(await select('Alan Turing'), 'Open in Maps')).toHaveLength(0);
    });

    it('CONTROL-11B4A33EB569 the Call button dials the open contact, and is absent without a phone', async () => {
      db.seed('family_contacts', [GRACE, ALAN]);
      const open = await select('Grace Hopper');
      const call = within(open).filter((node) => node.type === 'button' && node.props['aria-label'] === undefined && text(node).trim() === 'Call');
      expect(call).toHaveLength(1);
      await click(call[0]);
      expect(opened).toEqual([['tel:+15550102000']]);
      expect(allByName(await select('Alan Turing'), 'Call', 'button')).toHaveLength(0);
    });

    it('CONTROL-76A9FB7AF64D the Email link is a mailto link to the open contact, and is absent without an email', async () => {
      db.seed('family_contacts', [GRACE, ALAN]);
      const mail = allByName(await select('Grace Hopper'), 'Email', 'a');
      expect(mail).toHaveLength(1);
      expect(mail[0].props.href).toBe('mailto:grace@clinic.example');
      expect(allByName(await select('Alan Turing'), 'Email', 'a')).toHaveLength(0);
    });

    it('CONTROL-C3450BBA51B8 the Edit button opens the open contact in the edit dialog with its saved values', async () => {
      db.seed('family_contacts', [GRACE, ALAN]);
      const open = await select('Grace Hopper');
      const edit = within(open).filter((node) => node.type === 'button' && node.props['aria-label'] === undefined && text(node).trim() === 'Edit');
      expect(edit).toHaveLength(1);

      await click(edit[0]);

      const tree = screen();
      expect(dialogTitles(tree)).toEqual([t('contactsModule.editContact')]);
      expect(field(tree, t('contacts.fullName')).props.defaultValue).toBe('Grace Hopper');
      expect(field(tree, t('contacts.relationship')).props.defaultValue).toBe('Pediatrician');
      expect(field(tree, t('contacts.phone')).props.defaultValue).toBe('+1 (555) 010-2000');
      expect(field(tree, t('contacts.alternatePhone')).props.defaultValue).toBe('555-010-2001');
      expect(field(tree, t('contacts.email')).props.defaultValue).toBe('grace@clinic.example');
      expect(field(tree, t('contacts.organization')).props.defaultValue).toBe('Riverside Clinic');
      expect(field(tree, t('contacts.specialtyRole')).props.defaultValue).toBe('Pediatrics');
      expect(field(tree, t('contacts.address')).props.defaultValue).toBe('1 Main St, Springfield');
      expect(field(tree, t('contacts.birthdayMonth')).props.defaultValue).toBe(3);
      expect(field(tree, t('contacts.birthdayDay')).props.defaultValue).toBe(9);
      expect(field(tree, t('contacts.notes')).props.defaultValue).toBe('Closed on Fridays');
      expect(choice(tree, 'radio', t('contactsModule.categoryDoctor')).input.props.defaultChecked).toBe(true);
      expect(choice(tree, 'radio', t('conciergeCalls.categoryOther')).input.props.defaultChecked).toBe(false);
      expect(choice(tree, 'checkbox', t('contacts.emergencyContact')).input.props.defaultChecked).toBe(true);
      expect(text(submitButton(tree))).toBe('Save Changes');
    });

    describe('the Delete button', () => {
      const deleteButton = (open: Node) => {
        const found = within(open).filter((node) => node.type === 'button' && /^(Delete|Working…)$/.test(text(node).trim()));
        expect(found).toHaveLength(1);
        return found[0];
      };

      it('CONTROL-40DFE117987F Delete asks first, removes the contact from the book and the screen on a yes, and leaves it on a no', async () => {
        db.seed('family_contacts', [GRACE, ALAN]);
        confirmAnswer = false;
        const open = await select('Grace Hopper');
        expect(text(deleteButton(open)).trim()).toBe('Delete');
        await click(deleteButton(open));
        expect(confirmAsked).toEqual([t('contactsModule.deleteThisContact')]);
        expect(writes()).toHaveLength(0);
        expect(contacts()).toHaveLength(2);
        expect(has(openPanel(screen()), 'Grace Hopper')).toBe(true);

        confirmAnswer = true;
        await click(deleteButton(openPanel(screen())));
        await settle();

        expect(contacts().map((entry) => entry.id)).toEqual(['contact-alan']);
        expect(h.toasts).toEqual({ success: [t('contactsModule.contactDeleted')], error: [] });
        const after = screen();
        expect(listed(after)).toEqual(['Alan Turing']);
        expect(panel(after)).toBeUndefined();
        expect(has(after, t('contacts.emergencyContacts'))).toBe(false);
        expect(byName(after, 'All (1)', 'button')).toBeTruthy();
      });

      it('Delete is disabled and reads Working… while the delete is in flight', async () => {
        db.seed('family_contacts', [GRACE]);
        const open = await select('Grace Hopper');
        expect(deleteButton(open).props.disabled).toBe(false);
        let release = () => {};
        hold = new Promise<void>((resolve) => { release = resolve; });

        await click(deleteButton(open));

        const busy = deleteButton(openPanel(screen()));
        expect(busy.props.disabled).toBe(true);
        expect(text(busy).trim()).toBe(t('vacationDisruption.working'));
        expect(contacts()).toHaveLength(1);

        hold = null; release();
        await settle(); await settle();
        expect(contacts()).toEqual([]);
        expect(writes()).toHaveLength(1);
        expect(listed(screen())).toEqual([]);
      });

      it('a delete the database fails or refuses is reported, and the contact stays on the screen', async () => {
        db.seed('family_contacts', [GRACE]);
        h.fault = (table, calls) => (table === 'family_contacts' && calls.includes('delete') ? fail : null);
        await click(deleteButton(await select('Grace Hopper')));
        expect(h.toasts).toEqual({ success: [], error: [failed] });
        expect(contacts()).toHaveLength(1);
        expect(has(openPanel(screen()), 'Grace Hopper')).toBe(true);
        expect(deleteButton(openPanel(screen())).props.disabled).toBe(false);

        // A delete that matched no row (RLS refused it, or the row is already gone) is not "deleted".
        h.fault = null;
        db.replace('family_contacts', []);
        await click(deleteButton(openPanel(screen())));
        expect(h.toasts).toEqual({ success: [], error: [failed, t('errors.thatChangeWasNotSaved')] });
      });
    });
  });

  describe('the contact dialog', () => {
    it('CONTROL-AE6DAB20AA3D the dialog is titled for a new or an edited contact, and its own close dismisses it without saving', async () => {
      db.seed('family_contacts', [GRACE]);
      const adding = await openAdd();
      (dialogs(adding)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      const editing = await openEdit('Grace Hopper');
      (dialogs(editing)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      // Closing an edit does not leave the next Add Contact pre-filled with that contact.
      expect(field(await openAdd(), t('contacts.fullName')).props.defaultValue).toBe('');
    });

    it('CONTROL-5DD9503B1A85 Cancel closes the dialog and saves nothing', async () => {
      const tree = await openAdd();
      const cancel = byName(tree, 'Cancel', 'button');
      expect(within(form(tree))).toContain(cancel);
      // Not a submit: pressing it must not post the form.
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(contacts()).toEqual([]);
    });

    it('CONTROL-B93900DB9052 submitting the new-contact form adds the contact to this family, closes the dialog and lists it', async () => {
      const tree = await openAdd();
      await save(tree, [[field(tree, t('contacts.fullName')), '  Mae Jemison  ']]);

      expect(contacts()).toHaveLength(1);
      // Blank optional fields are stored as null, a blank relationship as '' (the column is NOT NULL).
      expect(added()).toMatchObject({
        name: 'Mae Jemison', family_id: FAMILY, created_by: 'user-1', relationship: '', category: 'other', phone: null, phone_alt: null,
        email: null, address: null, specialty: null, organization: null, notes: null, is_emergency: false, birthday_month: null, birthday_day: null,
      });
      expect(h.toasts).toEqual({ success: [t('contactsModule.contactAdded')], error: [] });
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(listed(after)).toEqual(['Mae Jemison']);
      expect(byName(after, 'All (1)', 'button')).toBeTruthy();
    });

    it('submitting the edit form updates that contact only, and the open panel shows the change', async () => {
      db.seed('family_contacts', [GRACE, ALAN]);
      const tree = await openEdit('Alan Turing');
      const organization = field(tree, t('contacts.organization'));
      await save(tree, [[organization, 'United FC']]);

      expect(contacts()).toHaveLength(2);
      expect(stored('contact-alan')).toMatchObject({ name: 'Alan Turing', organization: 'United FC', category: 'coach', relationship: 'Soccer coach' });
      expect(typeof stored('contact-alan')!.updated_at).toBe('string');
      expect(stored('contact-grace')).toMatchObject({ organization: 'Riverside Clinic' });
      expect(h.toasts).toEqual({ success: [t('contactsModule.contactUpdated')], error: [] });
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      const open = text(openPanel(after));
      expect(open).toContain('United FC');
      expect(open).not.toContain('Rovers FC');
    });

    it('a save the database fails or refuses is reported, keeps the dialog open and changes nothing', async () => {
      db.seed('family_contacts', [ALAN]);
      const tree = await openEdit('Alan Turing');
      const edits: [Node, string][] = [[field(tree, t('contacts.organization')), 'United FC']];
      h.fault = (table, calls) => (table === 'family_contacts' && calls.includes('update') ? fail : null);
      await save(tree, edits);
      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(stored('contact-alan')).toMatchObject({ organization: 'Rovers FC' });
      expect(dialogTitles(screen())).toEqual([t('contactsModule.editContact')]);
      expect(submitButton(screen()).props['aria-disabled']).toBeUndefined();

      // An update that matched no row (RLS refused it, or the row is gone) is not "updated".
      h.fault = null;
      db.replace('family_contacts', []);
      await save(tree, edits);
      expect(h.toasts).toEqual({ success: [], error: [failed, t('errors.thatChangeWasNotSaved')] });
      expect(dialogTitles(screen())).toEqual([t('contactsModule.editContact')]);

      // The same for an insert the database refuses.
      (dialogs(screen())[0].props.onClose as () => void)();
      const adding = await openAdd();
      h.fault = (table, calls) => (table === 'family_contacts' && calls.includes('insert') ? fail : null);
      await save(adding, [[field(adding, t('contacts.fullName')), 'Mae Jemison']]);
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved'), failed]);
      expect(contacts()).toEqual([]);
      expect(dialogTitles(screen())).toEqual([t('contactsModule.newContact')]);
    });

    it('CONTROL-36E4A7E004C8 the submit button is the form\'s submit, is named for add or save, and marks itself busy and refuses a second submit while saving', async () => {
      db.seed('family_contacts', [ALAN]);
      expect(text(submitButton(await openEdit('Alan Turing')))).toBe('Save Changes');
      (dialogs(screen())[0].props.onClose as () => void)();

      const tree = await openAdd();
      const button = submitButton(tree);
      expect(button.props.type).toBe('submit');
      expect(text(button)).toBe('Add Contact');
      expect(button.props['aria-disabled']).toBeUndefined();
      // Never natively disabled: it keeps the keyboard focus while saving.
      expect(button.props.disabled).toBe(false);

      let release = () => {};
      hold = new Promise<void>((resolve) => { release = resolve; });
      const edits: [Node, string][] = [[field(tree, t('contacts.fullName')), 'Mae Jemison']];
      const first = save(tree, edits);
      await settle();
      const busy = submitButton(screen());
      expect(busy.props['aria-disabled']).toBe(true);
      expect(busy.props.disabled).toBe(false);
      // A second Enter while the first is in flight writes nothing more.
      await (form(screen()).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {}, currentTarget: {} });
      hold = null; release();
      await first;
      await settle();

      expect(writes()).toHaveLength(1);
      expect(contacts().map((entry) => entry.name)).toEqual(['Alan Turing', 'Mae Jemison']);
      expect(h.toasts.success).toEqual([t('contactsModule.contactAdded')]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-441FB11D8839 the Full name field names the contact, is required, and is capped at 120 characters', async () => {
      const tree = await openAdd();
      const name = field(tree, t('contacts.fullName'));
      expect(name.props.name).toBe('name');

      await save(tree, [[name, '   ']]);
      expect(h.toasts.error).toEqual([t('contactsModule.nameIsRequired')]);
      await save(tree, [[name, 'x'.repeat(121)]]);
      expect(h.toasts.error).toEqual([t('contactsModule.nameIsRequired'), t('contactsModule.nameTooLong', { max: 120 })]);
      expect(writes()).toHaveLength(0);
      expect(dialogTitles(screen())).toEqual([t('contactsModule.newContact')]);

      await save(tree, [[name, 'Katherine Johnson']]);
      expect(contacts().map((entry) => entry.name)).toEqual(['Katherine Johnson']);
      expect(listed(screen())).toEqual(['Katherine Johnson']);
      expect(has(await select('Katherine Johnson'), 'Katherine Johnson')).toBe(true);
    });

    it('CONTROL-29076BCE56C9 the Relationship field is saved and shown under the contact\'s name', async () => {
      const open = await addWith(t('contacts.relationship'), 'relationship', "Emma's piano teacher");
      expect(added()).toMatchObject({ relationship: "Emma's piano teacher" });
      expect(has(open, "Emma's piano teacher")).toBe(true);
      expect(text(rowButton(screen(), 'Mae Jemison'))).toContain("Emma's piano teacher");
    });

    it('CONTROL-BAE7563FA626 CONTROL-43477B7A682B the category choices offer every category, start on Other, and the one picked is saved and shown', async () => {
      const tree = await openAdd();
      const radios = within(form(tree)).filter((node) => node.type === 'input' && node.props.type === 'radio');
      expect(radios.map((node) => node.props.name)).toEqual(Array(11).fill('category'));
      expect(radios.map((node) => node.props.value)).toEqual(['emergency', 'family', 'doctor', 'dentist', 'teacher', 'coach', 'babysitter', 'neighbor', 'work', 'friend', 'other']);
      expect(radios.filter((node) => node.props.defaultChecked).map((node) => node.props.value)).toEqual(['other']);
      // The group is named: one fieldset holds all eleven radios and its legend is the "Category" the user reads.
      const groups = within(form(tree)).filter((node) => node.type === 'fieldset');
      expect(groups).toHaveLength(1);
      const [legend] = (groups[0].props.children as ReactNode[]).map((child) => nodes(child)[0]);
      expect(legend.type).toBe('legend');
      expect(text(legend)).toBe(t('contacts.category'));
      expect(within(groups[0]).filter((node) => node.type === 'input' && node.props.type === 'radio')).toEqual(radios);
      // No <label> stands for the group: a label names one control, and one that wraps eleven names none of them.
      expect(nodes(tree).filter((node) => node.type === 'label' && text(node).trim().startsWith(t('contacts.category')))).toEqual([]);
      const dentist = choice(tree, 'radio', t('contactsModule.categoryDentist'));
      // The label wraps its radio, so clicking the label picks it; the label's text is the radio's name.
      expect(dentist.label.type).toBe('label');
      expect(text(dentist.label).trim()).toBe('Dentist');
      expect(dentist.input.props).toMatchObject({ name: 'category', value: 'dentist' });

      await save(tree, [[field(tree, t('contacts.fullName')), 'Mae Jemison'], [dentist.input, true]]);

      expect(added()).toMatchObject({ category: 'dentist' });
      const after = screen();
      expect(byName(after, 'Dentist', 'button')).toBeTruthy();
      expect(text(row(after, 'Mae Jemison'))).toContain('Dentist');
      expect(text(await select('Mae Jemison'))).toContain('Dentist');
    });

    it('CONTROL-37426330E919 the Phone field is saved and shown, and a number that is not one is refused', async () => {
      const tree = await openAdd();
      const phone = field(tree, t('contacts.phone'));
      expect(phone.props).toMatchObject({ name: 'phone', type: 'tel' });
      const name: [Node, string] = [field(tree, t('contacts.fullName')), 'Mae Jemison'];
      await save(tree, [name, [phone, 'call me']]);
      expect(h.toasts.error).toEqual([t('contactsModule.enterAValidPhoneNumber')]);
      expect(writes()).toHaveLength(0);

      await save(tree, [name, [phone, '(555) 123-4567']]);
      expect(added()).toMatchObject({ phone: '(555) 123-4567' });
      const open = await select('Mae Jemison');
      expect(has(open, '(555) 123-4567')).toBe(true);
      expect(allByName(open, 'Call Mae Jemison', 'button')).toHaveLength(1);
    });

    it('CONTROL-3A796F99E4B3 the Alternate phone field is saved and shown as the alternate, and a number that is not one is refused', async () => {
      const tree = await openAdd();
      const alternate = field(tree, t('contacts.alternatePhone'));
      expect(alternate.props).toMatchObject({ name: 'phone_alt', type: 'tel' });
      const name: [Node, string] = [field(tree, t('contacts.fullName')), 'Mae Jemison'];
      await save(tree, [name, [alternate, '12']]);
      expect(h.toasts.error).toEqual([t('contactsModule.theAlternatePhoneNumberLooks')]);
      expect(writes()).toHaveLength(0);

      await save(tree, [name, [alternate, '+44 20 7946 0958']]);
      expect(added()).toMatchObject({ phone: null, phone_alt: '+44 20 7946 0958' });
      expect(has(await select('Mae Jemison'), `+44 20 7946 0958 ${t('contactsModule.alternatePhoneSuffix')}`)).toBe(true);
    });

    it('CONTROL-74B83A177D94 the Email field is saved and shown, and an address that is not one is refused', async () => {
      const tree = await openAdd();
      const email = field(tree, t('contacts.email'));
      expect(email.props).toMatchObject({ name: 'email', type: 'email' });
      const name: [Node, string] = [field(tree, t('contacts.fullName')), 'Mae Jemison'];
      await save(tree, [name, [email, 'mae at nasa']]);
      expect(h.toasts.error).toEqual([t('contactsModule.emailInvalid')]);
      expect(writes()).toHaveLength(0);

      await save(tree, [name, [email, 'mae@nasa.example']]);
      expect(added()).toMatchObject({ email: 'mae@nasa.example' });
      const open = await select('Mae Jemison');
      expect(has(open, 'mae@nasa.example')).toBe(true);
      expect(allByName(open, 'Email Mae Jemison', 'a').map((node) => node.props.href)).toEqual(['mailto:mae@nasa.example']);
    });

    it('CONTROL-1F1803342968 the Organization field is saved and shown on the row and in the panel', async () => {
      const open = await addWith(t('contacts.organization'), 'organization', 'Lakeside Elementary');
      expect(added()).toMatchObject({ organization: 'Lakeside Elementary' });
      expect(has(open, 'Lakeside Elementary')).toBe(true);
      expect(text(rowButton(screen(), 'Mae Jemison'))).toContain('Lakeside Elementary');
    });

    it('CONTROL-4C5C9A6EF853 the Specialty / role field is saved and shown in the panel', async () => {
      const open = await addWith(t('contacts.specialtyRole'), 'specialty', 'Orthodontist');
      expect(added()).toMatchObject({ specialty: 'Orthodontist' });
      expect(has(open, 'Orthodontist')).toBe(true);
    });

    it('CONTROL-3C187B096EFF the Address field is saved and shown with a map button for it', async () => {
      const open = await addWith(t('contacts.address'), 'address', '42 Elm Rd, Shelbyville');
      expect(added()).toMatchObject({ address: '42 Elm Rd, Shelbyville' });
      expect(has(open, '42 Elm Rd, Shelbyville')).toBe(true);
      await click(byName(open, t('findPhoneView.openInMaps'), 'button'));
      expect(opened).toEqual([['https://maps.google.com?q=42%20Elm%20Rd%2C%20Shelbyville', '_blank', 'noopener,noreferrer']]);
    });

    it('CONTROL-D9DDF5748299 the Birthday month select offers the twelve months by name and the one picked is saved and shown', async () => {
      const tree = await openAdd();
      const month = field(tree, t('contacts.birthdayMonth'));
      expect(month.type).toBe('select');
      expect(month.props.name).toBe('birthday_month');
      expect(month.props.defaultValue).toBe('');
      expect(options(month)).toEqual([['', t('contacts.month')], [1, 'January'], [2, 'February'], [3, 'March'], [4, 'April'], [5, 'May'], [6, 'June'],
        [7, 'July'], [8, 'August'], [9, 'September'], [10, 'October'], [11, 'November'], [12, 'December']]);

      await save(tree, [[field(tree, t('contacts.fullName')), 'Mae Jemison'], [month, '10'], [field(tree, t('contacts.birthdayDay')), '17']]);

      expect(added()).toMatchObject({ birthday_month: 10, birthday_day: 17 });
      expect(has(await select('Mae Jemison'), `${t('family.birthday')}: October 17`)).toBe(true);
    });

    it('CONTROL-722462EE074A the Birthday day field takes 1 to 31, and the day typed is saved and shown', async () => {
      const tree = await openAdd();
      const day = field(tree, t('contacts.birthdayDay'));
      expect(day.props).toMatchObject({ name: 'birthday_day', type: 'number', min: 1, max: 31 });
      const rest: [Node, string][] = [[field(tree, t('contacts.fullName')), 'Mae Jemison'], [field(tree, t('contacts.birthdayMonth')), '1']];
      await save(tree, [...rest, [day, '32']]);
      await save(tree, [...rest, [day, '-4']]);
      expect(h.toasts.error).toEqual([t('contactsModule.birthdayDayMustBeBetween'), t('contactsModule.birthdayDayMustBeBetween')]);
      expect(writes()).toHaveLength(0);

      await save(tree, [...rest, [day, '31']]);
      expect(added()).toMatchObject({ birthday_month: 1, birthday_day: 31 });
      expect(has(await select('Mae Jemison'), `${t('family.birthday')}: January 31`)).toBe(true);
    });

    it('CONTROL-D4DA31C90365 the Notes box is saved and shown in the panel', async () => {
      const tree = await openAdd();
      expect(field(tree, t('contacts.notes')).type).toBe('textarea');
      (dialogs(tree)[0].props.onClose as () => void)();
      const open = await addWith(t('contacts.notes'), 'notes', 'Authorised for school pickup');
      expect(added()).toMatchObject({ notes: 'Authorised for school pickup' });
      expect(has(open, 'Authorised for school pickup')).toBe(true);
    });

    it('CONTROL-5C743FBBFB66 CONTROL-1B2C1C06BB72 ticking Emergency contact saves the contact as one and puts them in the emergency strip; unticking takes them out', async () => {
      const tree = await openAdd();
      const emergency = choice(tree, 'checkbox', t('contacts.emergencyContact'));
      // The label wraps the checkbox, names it and says what ticking it does.
      expect(emergency.label.type).toBe('label');
      expect(text(emergency.label)).toBe(`${t('contacts.emergencyContact')}${t('contacts.appearsInTheEmergencyContactsStrip')}`);
      expect(emergency.input.props).toMatchObject({ name: 'is_emergency', type: 'checkbox', defaultChecked: false });
      expect(has(tree, t('contacts.emergencyContacts'))).toBe(false);

      await save(tree, [[field(tree, t('contacts.fullName')), 'Mae Jemison'], [emergency.input, true]]);

      expect(added()).toMatchObject({ is_emergency: true });
      const after = screen();
      expect(has(after, t('contacts.emergencyContacts'))).toBe(true);
      expect(text(rowButton(after, 'Mae Jemison'))).toContain(t('contacts.emergency'));

      const editing = await openEdit('Mae Jemison');
      const ticked = choice(editing, 'checkbox', t('contacts.emergencyContact'));
      expect(ticked.input.props.defaultChecked).toBe(true);
      await save(editing, [[ticked.input, false]]);
      expect(added()).toMatchObject({ is_emergency: false });
      const cleared = screen();
      expect(has(cleared, t('contacts.emergencyContacts'))).toBe(false);
      expect(text(rowButton(cleared, 'Mae Jemison'))).not.toContain(t('contacts.emergency'));
    });
  });
});
