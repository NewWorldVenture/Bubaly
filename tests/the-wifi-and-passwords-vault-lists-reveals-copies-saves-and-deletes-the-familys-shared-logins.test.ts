// components/modules/passwords-module.tsx — the Wi-Fi & Passwords vault. A
// family keeps its shared logins (public.family_credentials): each is a card
// with a masked secret that can be revealed or copied, a three-item menu (star,
// edit, delete), and one dialog to add or edit an entry. Every control on the
// screen and in its two dialogs is driven here the way a user would: click,
// type, pick, submit; and the outcome is read back from the database, the
// screen, the clipboard and the toasts.
//
// The REAL PasswordsModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, the locale provider,
// the UI primitives (plain host elements), the clipboard and `window`.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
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

const { PasswordsModule } = await import('@/components/modules/passwords-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TABLE = 'family_credentials';
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const notSaved = t('errors.thatChangeWasNotSaved');

const ADA = { id: 'member-1', display_name: 'Ada Lovelace', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben Kenobi', role: 'adult', is_active: true, color: null, birthday: null };

const DEFAULTS = {
  [TABLE]: { family_id: FAMILY, created_by: 'user-1', category: 'other', username: null, secret: '', url: null, notes: null, member_id: null, is_favorite: false, deleted_at: null },
};
const WIFI = { id: 'cred-wifi', category: 'wifi', label: 'Home Wi-Fi', username: 'TheNet', secret: 'hunter2hunter2' };
const NETFLIX = { id: 'cred-netflix', category: 'streaming', label: 'Netflix', username: 'ada@example.com', secret: 'popcorn', url: 'netflix.com', notes: 'Renews in May', member_id: 'member-2' };
const CARD = { id: 'cred-card', category: 'card', label: 'Travel card', username: '4111 1111', secret: '123' };
const ALARM = { id: 'cred-alarm', category: 'pin', label: 'Alarm panel', secret: '' };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
let clipboard: { writeText: ReturnType<typeof vi.fn<(value: string) => Promise<void>>> };
let keyListeners: ((event: { key: string }) => void)[];

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: DEFAULTS });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent' });
  clipboard = { writeText: vi.fn(async () => {}) };
  keyListeners = [];
  vi.stubGlobal('navigator', { clipboard });
  // The open menu listens for Escape on `window`; there is no DOM here.
  vi.stubGlobal('window', {
    addEventListener: (type: string, listener: (event: { key: string }) => void) => { if (type === 'keydown') keyListeners.push(listener); },
    removeEventListener: () => {},
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(PasswordsModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const stored = (id: string) => db.table(TABLE).find((row) => row.id === id);
/** The entry names on screen, in the order the cards are shown. */
const titles = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'p' && node.props.className === 'truncate font-semibold').map((node) => text(node));
const codes = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'code').map((node) => text(node));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]);
/** Type into (or pick in) the field with that label, on the screen as it is now. */
const fill = (label: string, value: string) => change(field(screen(), label), value);
const submitButton = (tree: ReactNode) => {
  const buttons = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(buttons).toHaveLength(1);
  return buttons[0];
};

async function open(tree: ReactNode, name: string | RegExp): Promise<ReactNode> {
  await click(byName(tree, name));
  return screen();
}
/** Open an entry's actions menu and return the screen with it open. */
const menu = (label: string) => open(screen(), t('passwordsModule.actionsFor', { name: label }));
/** Open the add dialog and give the entry a name, so it can be saved. */
async function adding(name = 'Garage keypad'): Promise<void> {
  await open(screen(), t('passwords.addEntry'));
  fill(t('passwords.name'), name);
}
const save = () => submit(form(screen()));

describe('the Wi-Fi & Passwords vault', () => {
  it('CONTROL-0664E0DC97A4 a failed read shows the error with a retry that re-reads the vault', async () => {
    db.seed(TABLE, [WIFI]);
    h.readErrors = { [TABLE]: 'network down' };
    const broken = screen();
    expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain('network down');
    expect(has(broken, 'Home Wi-Fi')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual([TABLE]);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(titles(healed)).toEqual(['Home Wi-Fi']);
  });

  describe('the header, search and category filter', () => {
    it('CONTROL-79B3219763E7 the header Add entry button opens a blank Add entry dialog', async () => {
      db.seed(TABLE, [WIFI]);
      const closed = screen();
      expect(dialogs(closed)).toHaveLength(0);
      const header = nodes(closed).find((node) => node.type === 'header');
      const tree = await open(header, t('passwords.addEntry'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addEntry')]);
      expect(field(tree, t('passwords.name')).props.value).toBe('');
      expect(field(tree, t('passwords.category')).props.value).toBe('wifi');
      expect(field(tree, 'Password').props.value).toBe('');
    });

    it('CONTROL-FE17ED7D78D1 the search box narrows the cards by name, username, link or note, and says so when nothing matches', () => {
      db.seed(TABLE, [WIFI, NETFLIX, CARD]);
      const search = () => byName(screen(), t('passwords.searchEntries'), 'input');
      expect(search().props.placeholder).toBe(t('passwords.searchEntries'));
      expect(titles(screen())).toEqual(['Home Wi-Fi', 'Netflix', 'Travel card']);

      change(search(), '  TRAVEL ');
      expect(search().props.value).toBe('  TRAVEL ');
      expect(titles(screen())).toEqual(['Travel card']);
      change(search(), 'thenet');
      expect(titles(screen())).toEqual(['Home Wi-Fi']);
      change(search(), 'netflix.com');
      expect(titles(screen())).toEqual(['Netflix']);
      change(search(), 'renews');
      expect(titles(screen())).toEqual(['Netflix']);

      change(search(), 'zzz');
      expect(titles(screen())).toEqual([]);
      expect(has(screen(), t('passwords.noMatches'))).toBe(true);
      expect(has(screen(), t('passwords.noEntriesYet'))).toBe(false);

      change(search(), '');
      expect(titles(screen())).toEqual(['Home Wi-Fi', 'Netflix', 'Travel card']);
    });

    it('CONTROL-34321C5D1385 the All chip counts every entry and clears the category filter', async () => {
      db.seed(TABLE, [WIFI, NETFLIX, CARD]);
      const all = () => byName(screen(), 'All (3)', 'button');
      expect(all().props.className).toContain('border-brand ');

      await click(byName(screen(), 'Card (1)', 'button'));
      expect(titles(screen())).toEqual(['Travel card']);
      expect(all().props.className).not.toContain('border-brand ');

      await click(all());
      expect(titles(screen())).toEqual(['Home Wi-Fi', 'Netflix', 'Travel card']);
      expect(all().props.className).toContain('border-brand ');
    });

    it('CONTROL-0BFF4EB3CD80 a category chip appears for each category in use, shows only that category, and a second click shows everything again', async () => {
      db.seed(TABLE, [WIFI, NETFLIX, CARD, { id: 'cred-guest', category: 'wifi', label: 'Guest Wi-Fi', secret: 'welcome' }]);
      const chips = () => allByName(screen(), /\(\d+\)$/, 'button').map((node) => text(node).trim());
      expect(chips()).toEqual(['All (4)', 'Wi-Fi (2)', 'Streaming (1)', 'Card (1)']);

      await click(byName(screen(), 'Wi-Fi (2)', 'button'));
      expect(titles(screen())).toEqual(['Home Wi-Fi', 'Guest Wi-Fi']);
      expect(byName(screen(), 'Wi-Fi (2)', 'button').props.className).toContain('border-brand ');

      await click(byName(screen(), 'Streaming (1)', 'button'));
      expect(titles(screen())).toEqual(['Netflix']);
      expect(byName(screen(), 'Wi-Fi (2)', 'button').props.className).not.toContain('border-brand ');

      await click(byName(screen(), 'Streaming (1)', 'button'));
      expect(titles(screen())).toEqual(['Home Wi-Fi', 'Netflix', 'Travel card', 'Guest Wi-Fi']);
    });

    it('CONTROL-0BFF4EB3CD80 when the last entry of the filtered category is deleted or moved to another category, the vault shows everything again instead of "No matches"', async () => {
      db.seed(TABLE, [WIFI, NETFLIX, CARD]);
      await click(byName(screen(), 'Card (1)', 'button'));
      expect(titles(screen())).toEqual(['Travel card']);

      // The Card chip leaves with its only entry, so nothing on screen could clear a Card filter.
      await click(byName(await open(await menu('Travel card'), t('passwords.delete')), t('passwords.delete'), 'button'));
      expect(db.table(TABLE)).toHaveLength(2);
      expect(allByName(screen(), /^Card \(/, 'button')).toHaveLength(0);
      expect(has(screen(), t('passwords.noMatches'))).toBe(false);
      expect(titles(screen())).toEqual(['Home Wi-Fi', 'Netflix']);
      expect(byName(screen(), 'All (2)', 'button').props.className).toContain('border-brand ');

      // The same when the only Streaming entry is re-filed as a website.
      await click(byName(screen(), 'Streaming (1)', 'button'));
      expect(titles(screen())).toEqual(['Netflix']);
      await open(await menu('Netflix'), t('passwords.edit'));
      fill(t('passwords.category'), 'website');
      await save();
      expect(stored('cred-netflix')).toMatchObject({ category: 'website' });
      expect(has(screen(), t('passwords.noMatches'))).toBe(false);
      expect(titles(screen())).toEqual(['Home Wi-Fi', 'Netflix']);
      expect(byName(screen(), 'All (2)', 'button').props.className).toContain('border-brand ');

      // A chip picked afterwards filters from a clean start: one click, not two.
      await click(byName(screen(), 'Website (1)', 'button'));
      expect(titles(screen())).toEqual(['Netflix']);
    });

    it('CONTROL-143028A2EA2F an empty vault offers Add your first entry, which opens the Add entry dialog', async () => {
      const empty = screen();
      expect(has(empty, t('passwords.noEntriesYet'))).toBe(true);
      expect(titles(empty)).toEqual([]);
      const tree = await open(empty, t('passwords.addYourFirstEntry'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addEntry')]);
      expect(field(tree, t('passwords.name')).props.value).toBe('');
    });
  });

  describe('an entry card', () => {
    it('CONTROL-57BFE35B703A the actions button is named for its entry, opens that entry\u2019s menu, and closes it on a second click or on Escape', async () => {
      db.seed(TABLE, [WIFI, NETFLIX]);
      expect(allByName(screen(), /^Actions for /, 'button').map((node) => node.props['aria-label'])).toEqual(['Actions for Home Wi-Fi', 'Actions for Netflix']);
      expect(allByName(screen(), t('passwords.edit'), 'button')).toHaveLength(0);

      const opened = await menu('Netflix');
      expect(allByName(opened, t('passwords.edit'), 'button')).toHaveLength(1);
      expect(allByName(opened, 'Star', 'button')).toHaveLength(1);
      expect(allByName(opened, t('passwords.delete'), 'button')).toHaveLength(1);

      const closed = await menu('Netflix');
      expect(allByName(closed, t('passwords.edit'), 'button')).toHaveLength(0);

      // Escape is the keyboard's way out of the open menu; any other key leaves it open.
      await menu('Home Wi-Fi');
      expect(keyListeners.length).toBeGreaterThan(0);
      keyListeners[keyListeners.length - 1]({ key: 'a' });
      expect(allByName(screen(), t('passwords.edit'), 'button')).toHaveLength(1);
      keyListeners[keyListeners.length - 1]({ key: 'Escape' });
      expect(allByName(screen(), t('passwords.edit'), 'button')).toHaveLength(0);
    });

    it('CONTROL-F237ABD1DA18 a click outside the open menu, on its scrim, closes it without changing the entry', async () => {
      db.seed(TABLE, [WIFI]);
      const opened = await menu('Home Wi-Fi');
      const scrims = nodes(opened).filter((node) => node.type === 'button' && node.props['aria-hidden'] === true);
      expect(scrims).toHaveLength(1);
      expect(scrims[0].props.tabIndex).toBe(-1);

      await click(scrims[0]);

      expect(allByName(screen(), t('passwords.edit'), 'button')).toHaveLength(0);
      expect(dialogs(screen())).toHaveLength(0);
      expect(stored('cred-wifi')).toMatchObject({ label: 'Home Wi-Fi', is_favorite: false });
    });

    it('CONTROL-43754830AAA2 Star pins an entry to the top, Unstar puts it back, and a refused or failed change is reported', async () => {
      db.seed(TABLE, [WIFI, NETFLIX]);
      await click(byName(await menu('Netflix'), 'Star', 'button'));

      expect(stored('cred-netflix')).toMatchObject({ is_favorite: true });
      expect(stored('cred-wifi')).toMatchObject({ is_favorite: false });
      expect(titles(screen())).toEqual(['Netflix', 'Home Wi-Fi']);
      expect(allByName(screen(), t('passwords.edit'), 'button')).toHaveLength(0);

      const again = await menu('Netflix');
      expect(allByName(again, 'Star', 'button')).toHaveLength(0);
      await click(byName(again, 'Unstar', 'button'));
      expect(stored('cred-netflix')).toMatchObject({ is_favorite: false });
      expect(titles(screen())).toEqual(['Home Wi-Fi', 'Netflix']);
      expect(h.toasts.error).toEqual([]);

      faultOn = (table, calls) => (table === TABLE && calls.some((c) => c.method === 'update') ? fail : null);
      await click(byName(await menu('Netflix'), 'Star', 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(stored('cred-netflix')).toMatchObject({ is_favorite: false });
      faultOn = null;

      // A change that matched no row (RLS, or the row is gone) is not done either.
      db.replace(TABLE, []);
      await click(byName(await menu('Netflix'), 'Star', 'button'));
      expect(h.toasts.error).toEqual([failed, notSaved]);
    });

    it('CONTROL-20716AC33043 Edit opens that entry in the Edit entry dialog with everything it holds, the secret hidden', async () => {
      db.seed(TABLE, [WIFI, { ...NETFLIX, is_favorite: true }]);
      const editing = await open(await menu('Netflix'), t('passwords.edit'));

      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editEntry')]);
      expect(allByName(editing, t('passwords.delete'), 'button')).toHaveLength(0);
      expect(field(editing, t('passwords.category')).props.value).toBe('streaming');
      expect(field(editing, t('passwords.name')).props.value).toBe('Netflix');
      expect(field(editing, 'Username / email').props.value).toBe('ada@example.com');
      expect(field(editing, 'Secret / password').props).toMatchObject({ value: 'popcorn', type: 'password' });
      expect(field(editing, t('passwords.linkOptional')).props.value).toBe('netflix.com');
      expect(field(editing, t('passwords.belongsToOptional')).props.value).toBe('member-2');
      expect(field(editing, t('passwords.notesOptional')).props.value).toBe('Renews in May');
      expect(nodes(editing).find((node) => node.type === 'input' && node.props.type === 'checkbox')?.props.checked).toBe(true);
      expect(text(submitButton(editing))).toBe('Save changes');
    });

    it('CONTROL-EC63BC300F2C Delete in the menu asks first, naming the entry, and deletes nothing yet', async () => {
      db.seed(TABLE, [WIFI, NETFLIX]);
      const asking = await open(await menu('Netflix'), t('passwords.delete'));

      expect(dialogTitles(asking)).toEqual([t('passwords.deleteEntry')]);
      expect(text(dialogs(asking)[0])).toContain('Delete Netflix? This removes it for the whole family.');
      expect(allByName(asking, t('passwords.edit'), 'button')).toHaveLength(0);
      expect(db.table(TABLE)).toHaveLength(2);
    });

    it('CONTROL-0D755FC7233D the username row is labelled for the kind of entry, shows the value, and is left out when there is none', () => {
      db.seed(TABLE, [WIFI, CARD, NETFLIX, ALARM]);
      const rows = nodes(screen())
        .filter((node) => node.type === 'span' && node.props.className === 'min-w-0 flex-1 truncate text-sm')
        .map((node) => text(node));
      expect(rows).toEqual(['TheNet', '4111 1111', 'ada@example.com']);
      expect(allByName(screen(), /^Copy (Network|Number|Username)$/, 'button').map((node) => node.props['aria-label']))
        .toEqual(['Copy Network', 'Copy Number', 'Copy Username']);
      const labels = nodes(screen()).filter((node) => node.type === 'span' && String(node.props.className).includes('uppercase')).map((node) => text(node));
      expect(labels).toEqual(['Network', 'Password', 'Number', 'Secret', 'Username', 'Secret', 'Code']);
    });

    it('CONTROL-653AFD35FB2E the row\u2019s copy button puts the username on the clipboard and says so, or says it could not', async () => {
      db.seed(TABLE, [WIFI, CARD]);
      await click(byName(screen(), 'Copy Number', 'button'));
      expect(clipboard.writeText.mock.calls).toEqual([['4111 1111']]);
      expect(h.toasts.success).toEqual([t('passwords.usernameCopied')]);

      clipboard.writeText.mockRejectedValueOnce(new Error('denied'));
      await click(byName(screen(), 'Copy Network', 'button'));
      expect(clipboard.writeText.mock.calls).toEqual([['4111 1111'], ['TheNet']]);
      expect(h.toasts.error).toEqual([t('passwordsModule.couldNotCopy')]);
      expect(h.toasts.success).toHaveLength(1);
    });

    it('CONTROL-75C4F1BADC5A Reveal shows that entry\u2019s secret and Hide masks it again; an empty secret reveals as a dash', async () => {
      db.seed(TABLE, [WIFI, CARD, ALARM]);
      // Masked: at least 6 dots, at most 12, never the secret.
      expect(codes(screen())).toEqual(['\u2022'.repeat(12), '\u2022'.repeat(6), '\u2022'.repeat(6)]);
      expect(has(screen(), 'hunter2hunter2')).toBe(false);
      expect(allByName(screen(), t('uiText.reveal'), 'button')).toHaveLength(3);

      await click(allByName(screen(), t('uiText.reveal'), 'button')[0]);
      expect(codes(screen())).toEqual(['hunter2hunter2', '\u2022'.repeat(6), '\u2022'.repeat(6)]);
      expect(allByName(screen(), t('uiText.hide'), 'button')).toHaveLength(1);
      expect(allByName(screen(), t('uiText.reveal'), 'button')).toHaveLength(2);

      await click(allByName(screen(), t('uiText.reveal'), 'button')[1]);
      expect(codes(screen())).toEqual(['hunter2hunter2', '\u2022'.repeat(6), '\u2014']);

      await click(allByName(screen(), t('uiText.hide'), 'button')[0]);
      expect(codes(screen())).toEqual(['\u2022'.repeat(12), '\u2022'.repeat(6), '\u2014']);
    });

    it('CONTROL-668236EACF06 Copy secret copies the secret without revealing it, reports a failure, and is disabled when there is no secret', async () => {
      db.seed(TABLE, [WIFI, ALARM]);
      const [wifi, alarm] = allByName(screen(), t('passwords.copySecret'), 'button');
      expect(wifi.props.disabled).toBe(false);
      expect(alarm.props.disabled).toBe(true);

      await click(wifi);
      expect(clipboard.writeText.mock.calls).toEqual([['hunter2hunter2']]);
      expect(h.toasts.success).toEqual([t('passwords.secretCopied')]);
      expect(has(screen(), 'hunter2hunter2')).toBe(false);

      clipboard.writeText.mockRejectedValueOnce(new Error('denied'));
      await click(wifi);
      expect(h.toasts.error).toEqual([t('passwordsModule.couldNotCopy')]);

      // Even if the disabled button is clicked, an empty secret is not copied or announced.
      await click(alarm);
      expect(clipboard.writeText).toHaveBeenCalledTimes(2);
      expect(h.toasts.success).toHaveLength(1);
    });

    it('CONTROL-DD20218C205E the link opens the saved address in a new tab, adding https:// to a bare domain, and is left out when there is none', () => {
      db.seed(TABLE, [NETFLIX, { id: 'cred-bank', category: 'website', label: 'Bank', secret: 's', url: 'http://bank.example/login' }, WIFI]);
      const links = nodes(screen()).filter((node) => node.type === 'a');
      expect(links.map((node) => [node.props.href, text(node).trim()])).toEqual([
        ['https://netflix.com', 'netflix.com'],
        ['http://bank.example/login', 'http://bank.example/login'],
      ]);
      expect(links.map((node) => [node.props.target, node.props.rel])).toEqual([['_blank', 'noopener noreferrer'], ['_blank', 'noopener noreferrer']]);
    });
  });

  describe('the Add / Edit entry dialog', () => {
    it('CONTROL-57065EA2AE19 the dialog is titled for adding or editing, and closing it puts it away without saving', async () => {
      db.seed(TABLE, [WIFI]);
      await adding('Never saved');
      const added = dialogs(screen());
      expect(added.map((node) => node.props['aria-label'])).toEqual([t('dialogTitle.addEntry')]);
      (added[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table(TABLE)).toHaveLength(1);

      const editing = dialogs(await open(await menu('Home Wi-Fi'), t('passwords.edit')));
      expect(editing.map((node) => node.props['aria-label'])).toEqual([t('dialogTitle.editEntry')]);
      (editing[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(h.calls.filter((call) => call.calls.some((c) => c === 'insert' || c === 'update'))).toHaveLength(0);
    });

    it('CONTROL-A40C4D1EAA9F submitting the form adds the entry for this family and shows it, saves edits to the same entry, and keeps the dialog open with the reason when it fails', async () => {
      db.seed(TABLE, [WIFI]);
      await adding('  Garage keypad  ');
      await save();

      expect(db.table(TABLE)).toHaveLength(2);
      const added = db.table(TABLE).find((row) => row.label === 'Garage keypad');
      expect(added).toMatchObject({ family_id: FAMILY, created_by: 'user-1', category: 'wifi', username: null, secret: '', url: null, notes: null, member_id: null, is_favorite: false });
      expect(h.toasts.success).toEqual(['Entry saved']);
      expect(dialogs(screen())).toHaveLength(0);
      expect(titles(screen())).toEqual(['Garage keypad', 'Home Wi-Fi']);

      // An edit updates the entry it was opened from, and adds nothing.
      await open(await menu('Home Wi-Fi'), t('passwords.edit'));
      fill(t('passwords.name'), 'Attic Wi-Fi');
      await save();
      expect(db.table(TABLE)).toHaveLength(2);
      expect(stored('cred-wifi')).toMatchObject({ label: 'Attic Wi-Fi', username: 'TheNet', secret: 'hunter2hunter2', category: 'wifi' });
      expect(h.toasts.success).toEqual(['Entry saved', 'Entry updated']);
      expect(dialogs(screen())).toHaveLength(0);
      expect(titles(screen())).toEqual(['Attic Wi-Fi', 'Garage keypad']);

      // A write the database refuses is reported and the dialog stays for another try.
      faultOn = (table, calls) => (table === TABLE && calls.some((c) => c.method === 'insert') ? fail : null);
      await adding('Shed');
      await save();
      expect(h.toasts.error).toEqual([failed]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.addEntry')]);
      expect(field(screen(), t('passwords.name')).props.value).toBe('Shed');
      expect(db.table(TABLE)).toHaveLength(2);
      expect(submitButton(screen()).props.disabled).toBe(false);
      faultOn = null;
      (dialogs(screen())[0].props.onClose as () => void)();

      // An edit that matched no row (RLS, or the entry is gone) is not "updated".
      await open(await menu('Attic Wi-Fi'), t('passwords.edit'));
      db.replace(TABLE, db.table(TABLE).filter((row) => row.id !== 'cred-wifi'));
      await save();
      expect(h.toasts.error).toEqual([failed, notSaved]);
      expect(h.toasts.success).toHaveLength(2);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.editEntry')]);
    });

    it('CONTROL-1E56FE7FCD24 the Category select offers the nine kinds, renames the fields to suit, and saves the kind picked', async () => {
      await adding('Visa');
      const category = () => field(screen(), t('passwords.category'));
      expect(category().type).toBe('select');
      expect(options(category())).toEqual([
        ['wifi', 'Wi-Fi'], ['website', 'Website'], ['app', 'App'], ['streaming', 'Streaming'], ['email', 'Email'],
        ['card', 'Card'], ['pin', 'PIN / Code'], ['membership', 'Membership'], ['other', 'Other'],
      ]);
      expect(field(screen(), 'Network name').props.value).toBe('');
      expect(field(screen(), 'Password').props.value).toBe('');

      change(category(), 'pin');
      expect(category().props.value).toBe('pin');
      expect(field(screen(), 'Username / email').props.value).toBe('');
      expect(field(screen(), 'Code').props.value).toBe('');

      change(category(), 'card');
      expect(field(screen(), 'Card number').props.value).toBe('');
      expect(field(screen(), 'Secret / password').props.value).toBe('');

      await save();
      expect(db.table(TABLE)).toHaveLength(1);
      expect(db.table(TABLE)[0]).toMatchObject({ label: 'Visa', category: 'card' });
      expect(has(screen(), 'Card')).toBe(true);
      expect(byName(screen(), 'Card (1)', 'button')).toBeTruthy();
    });

    it('CONTROL-FB63DE81098D the Name field is required, and what is typed there is the entry\u2019s name, trimmed', async () => {
      await open(screen(), t('passwords.addEntry'));
      const name = () => field(screen(), t('passwords.name'));
      expect(name().props).toMatchObject({ required: true, value: '', placeholder: t('passwords.eGHomeWiFi') });

      // A blank or all-space name is refused with the reason, and nothing is written.
      change(name(), '   ');
      await save();
      expect(h.toasts.error).toEqual([t('passwordsModule.aNameLabelIsRequired')]);
      expect(db.table(TABLE)).toHaveLength(0);
      expect(h.calls.filter((call) => call.calls.includes('insert'))).toHaveLength(0);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.addEntry')]);

      change(name(), '  Cabin router ');
      expect(name().props.value).toBe('  Cabin router ');
      await save();
      expect(db.table(TABLE).map((row) => row.label)).toEqual(['Cabin router']);
      expect(titles(screen())).toEqual(['Cabin router']);
    });

    it('CONTROL-0249BDB3E040 the username field saves what is typed, trimmed, and shows it on the card; left blank it saves nothing', async () => {
      await adding('Cabin router');
      const username = () => field(screen(), 'Network name');
      expect(username().props).toMatchObject({ autoComplete: 'off', placeholder: t('passwords.optional') });
      change(username(), '  CabinNet-5G ');
      expect(username().props.value).toBe('  CabinNet-5G ');
      await save();
      expect(db.table(TABLE)[0]).toMatchObject({ label: 'Cabin router', username: 'CabinNet-5G' });
      expect(byName(screen(), 'Copy Network', 'button')).toBeTruthy();
      expect(has(screen(), 'CabinNet-5G')).toBe(true);

      // Cleared in an edit, it is saved as none and its row leaves the card.
      await open(await menu('Cabin router'), t('passwords.edit'));
      expect(username().props.value).toBe('CabinNet-5G');
      change(username(), '   ');
      await save();
      expect(db.table(TABLE)[0]).toMatchObject({ username: null });
      expect(allByName(screen(), 'Copy Network', 'button')).toHaveLength(0);
    });

    it('CONTROL-2F8044AEE890 the secret field is typed hidden and saved exactly as typed', async () => {
      await adding('Cabin router');
      const secret = () => field(screen(), 'Password');
      expect(secret().props).toMatchObject({ type: 'password', autoComplete: 'off', value: '' });
      change(secret(), ' p4ss word! ');
      expect(secret().props).toMatchObject({ type: 'password', value: ' p4ss word! ' });
      await save();

      // Not trimmed: a leading or trailing space can be part of a password.
      expect(db.table(TABLE)[0]).toMatchObject({ label: 'Cabin router', secret: ' p4ss word! ' });
      expect(codes(screen())).toEqual(['\u2022'.repeat(12)]);
      await click(byName(screen(), t('uiText.reveal'), 'button'));
      expect(codes(screen())).toEqual([' p4ss word! ']);
    });

    it('CONTROL-812FB9BA9C7D the eye button beside the secret shows what is typed and hides it again, and never submits the form', async () => {
      await adding('Cabin router');
      fill('Password', 'open-sesame');
      const eye = () => nodes(form(screen()).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'button');
      expect(eye()).toHaveLength(1);
      expect(eye()[0].props['aria-label']).toBe(t('uiText.show'));
      expect(field(screen(), 'Password').props.type).toBe('password');

      await click(eye()[0]);
      expect(field(screen(), 'Password').props).toMatchObject({ type: 'text', value: 'open-sesame' });
      expect(eye()[0].props['aria-label']).toBe(t('uiText.hide'));

      await click(eye()[0]);
      expect(field(screen(), 'Password').props.type).toBe('password');
      expect(db.table(TABLE)).toHaveLength(0);

      // Shown, then closed: the next dialog starts hidden again.
      await click(eye()[0]);
      (dialogs(screen())[0].props.onClose as () => void)();
      await open(screen(), t('passwords.addEntry'));
      expect(field(screen(), 'Password').props).toMatchObject({ type: 'password', value: '' });
    });

    it('CONTROL-EF46C67289EB the Link field saves the address typed, trimmed, and the card links to it', async () => {
      await adding('Bank');
      const link = () => field(screen(), t('passwords.linkOptional'));
      expect(link().props).toMatchObject({ autoComplete: 'off', value: '' });
      change(link(), '  bank.example/login ');
      expect(link().props.value).toBe('  bank.example/login ');
      await save();
      expect(db.table(TABLE)[0]).toMatchObject({ label: 'Bank', url: 'bank.example/login' });
      expect(nodes(screen()).filter((node) => node.type === 'a').map((node) => node.props.href)).toEqual(['https://bank.example/login']);
    });

    it('CONTROL-0796467A5130 the Belongs to select offers the whole family or one member, and the card names the member it was saved for', async () => {
      await adding('Ben\u2019s phone');
      const owner = () => field(screen(), t('passwords.belongsToOptional'));
      expect(owner().type).toBe('select');
      expect(owner().props.value).toBe('');
      expect(options(owner())).toEqual([['', t('passwords.wholeFamily')], ['member-1', 'Ada Lovelace'], ['member-2', 'Ben Kenobi']]);

      change(owner(), 'member-2');
      expect(owner().props.value).toBe('member-2');
      await save();
      expect(db.table(TABLE)[0]).toMatchObject({ member_id: 'member-2' });
      expect(has(screen(), 'Wi-Fi \u00b7 Ben')).toBe(true);

      // Handed back to the whole family in an edit.
      await open(await menu('Ben\u2019s phone'), t('passwords.edit'));
      expect(owner().props.value).toBe('member-2');
      change(owner(), '');
      await save();
      expect(db.table(TABLE)[0]).toMatchObject({ member_id: null });
      expect(has(screen(), '\u00b7 Ben')).toBe(false);
    });

    it('CONTROL-59E09D3D5D04 the Notes box saves the note typed, trimmed, and the card shows it', async () => {
      await adding('Guest Wi-Fi');
      const notes = () => field(screen(), t('passwords.notesOptional'));
      expect(notes().type).toBe('textarea');
      expect(notes().props).toMatchObject({ value: '', placeholder: t('passwords.eGGuestNetworkResetsMonthly') });
      change(notes(), '  Resets on the 1st ');
      expect(notes().props.value).toBe('  Resets on the 1st ');
      await save();
      expect(db.table(TABLE)[0]).toMatchObject({ label: 'Guest Wi-Fi', notes: 'Resets on the 1st' });
      expect(nodes(screen()).filter((node) => node.type === 'p' && String(node.props.className).includes('line-clamp-2')).map((node) => text(node))).toEqual(['Resets on the 1st']);
    });

    const favoriteLabel = (tree: ReactNode) => {
      const labels = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'label' && text(node).trim() === t('passwords.pinToTopFavorite'));
      expect(labels).toHaveLength(1);
      return labels[0];
    };
    const favoriteBox = (tree: ReactNode) => {
      const boxes = nodes(favoriteLabel(tree).props.children as ReactNode).filter((node) => node.type === 'input');
      expect(boxes).toHaveLength(1);
      return boxes[0];
    };
    const tick = (checked: boolean) => (favoriteBox(screen()).props.onChange as (event: unknown) => void)({ target: { checked } });

    it('CONTROL-0D08F274B31F the "Pin to top (favorite)" label wraps its checkbox, so the words name it and toggle it', async () => {
      await adding('Front door');
      const label = favoriteLabel(screen());
      // The label holds exactly the checkbox and its words: no htmlFor needed.
      expect(label.props.htmlFor).toBeUndefined();
      expect(favoriteBox(screen()).props).toMatchObject({ type: 'checkbox', checked: false });
      expect(text(label).trim()).toBe('Pin to top (favorite)');

      tick(true);
      expect(favoriteBox(screen()).props.checked).toBe(true);
      tick(false);
      expect(favoriteBox(screen()).props.checked).toBe(false);
    });

    it('CONTROL-6BD043F08BE2 ticking the favorite checkbox saves the entry starred at the top, and unticking it in an edit unstars it', async () => {
      db.seed(TABLE, [WIFI]);
      await adding('Zebra cam');
      tick(true);
      expect(favoriteBox(screen()).props.checked).toBe(true);
      await save();

      expect(db.table(TABLE).find((row) => row.label === 'Zebra cam')).toMatchObject({ is_favorite: true });
      // Starred sorts first, though Z follows H.
      expect(titles(screen())).toEqual(['Zebra cam', 'Home Wi-Fi']);
      expect(allByName(await menu('Zebra cam'), 'Unstar', 'button')).toHaveLength(1);

      await open(screen(), t('passwords.edit'));
      expect(favoriteBox(screen()).props.checked).toBe(true);
      tick(false);
      await save();
      expect(db.table(TABLE).find((row) => row.label === 'Zebra cam')).toMatchObject({ is_favorite: false });
      expect(titles(screen())).toEqual(['Home Wi-Fi', 'Zebra cam']);
    });

    it('CONTROL-A4095A67B0C9 the Save button is the form\u2019s submit, is disabled until the entry has a name and while it is saving, and reads Save entry or Save changes', async () => {
      db.seed(TABLE, [WIFI]);
      await open(screen(), t('passwords.addEntry'));
      expect(submitButton(screen()).props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': false });
      expect(text(submitButton(screen()))).toBe('Save entry');

      fill(t('passwords.name'), '   ');
      expect(submitButton(screen()).props.disabled).toBe(true);
      fill(t('passwords.name'), 'Shed lock');
      expect(submitButton(screen()).props.disabled).toBe(false);

      // While the write is in flight the button is busy and cannot be pressed again.
      const during: Node[] = [];
      faultOn = (table, calls) => {
        if (table === TABLE && calls.some((c) => c.method === 'insert')) during.push(submitButton(screen()));
        return null;
      };
      await save();
      faultOn = null;
      expect(during).toHaveLength(1);
      expect(during[0].props).toMatchObject({ disabled: true, 'data-loading': true });
      expect(db.table(TABLE).map((row) => row.label).sort()).toEqual(['Home Wi-Fi', 'Shed lock']);
      expect(dialogs(screen())).toHaveLength(0);

      const editing = await open(await menu('Shed lock'), t('passwords.edit'));
      expect(submitButton(editing).props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });
      expect(text(submitButton(editing))).toBe('Save changes');
    });
  });

  describe('the Delete entry dialog', () => {
    const asking = async (label: string) => open(await menu(label), t('passwords.delete'));

    it('CONTROL-E1AE1ECF8BB6 the Delete entry dialog names the entry, and closing it keeps the entry', async () => {
      db.seed(TABLE, [WIFI, NETFLIX]);
      const open_ = dialogs(await asking('Home Wi-Fi'));
      expect(open_.map((node) => node.props['aria-label'])).toEqual([t('passwords.deleteEntry')]);
      expect(text(open_[0])).toContain('Home Wi-Fi');

      (open_[0].props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table(TABLE)).toHaveLength(2);
      expect(h.calls.filter((call) => call.calls.includes('delete'))).toHaveLength(0);
      expect(titles(screen())).toEqual(['Home Wi-Fi', 'Netflix']);
    });

    it('CONTROL-1D9E32C9EC5D Cancel closes the confirmation and deletes nothing', async () => {
      db.seed(TABLE, [WIFI, NETFLIX]);
      await click(byName(await asking('Netflix'), t('passwords.cancel'), 'button'));

      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table(TABLE)).toHaveLength(2);
      expect(h.calls.filter((call) => call.calls.includes('delete'))).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
      expect(titles(screen())).toEqual(['Home Wi-Fi', 'Netflix']);
    });

    it('CONTROL-F9BE5376A912 Delete removes that entry and its secret for good and takes it off the screen; a refused or failed delete is reported and the entry stays', async () => {
      db.seed(TABLE, [WIFI, NETFLIX, CARD]);
      await click(byName(await asking('Netflix'), t('passwords.delete'), 'button'));

      // A hard delete: no row, so no plaintext secret left behind a `deleted_at`.
      expect(db.table(TABLE).map((row) => row.id)).toEqual(['cred-wifi', 'cred-card']);
      expect(h.toasts.success).toEqual([t('passwordsModule.entryDeleted')]);
      expect(dialogs(screen())).toHaveLength(0);
      expect(titles(screen())).toEqual(['Home Wi-Fi', 'Travel card']);
      expect(byName(screen(), 'All (2)', 'button')).toBeTruthy();

      faultOn = (table, calls) => (table === TABLE && calls.some((c) => c.method === 'delete') ? fail : null);
      await click(byName(await asking('Travel card'), t('passwords.delete'), 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toHaveLength(1);
      expect(db.table(TABLE)).toHaveLength(2);
      expect(titles(screen())).toEqual(['Home Wi-Fi', 'Travel card']);
      faultOn = null;

      // A delete that matched no row (RLS filtered it) is not "deleted" either.
      const confirming = await asking('Travel card');
      db.replace(TABLE, db.table(TABLE).filter((row) => row.id !== 'cred-card'));
      await click(byName(confirming, t('passwords.delete'), 'button'));
      expect(h.toasts.error).toEqual([failed, notSaved]);
      expect(h.toasts.success).toHaveLength(1);
    });
  });
});
