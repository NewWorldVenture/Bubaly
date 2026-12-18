// components/modules/notes-module.tsx — the family's shared notes board. A
// family searches, filters and lays out its notes, opens one to read it, pins,
// copies and deletes it from the card, the list row or the reader, and writes
// or edits a note in the editor (title, body, checklist items, AI assist).
// Every control on the screen and in its two dialogs is driven here the way a
// user would: click, type, submit; and the outcome is read back from the
// server action's arguments, the screen and the toasts.
//
// The REAL NotesModule, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the four notes
// server actions (a small stand-in server writing to the same in-memory
// database the screen re-reads), the network (`fetch`, for AI assist), the
// realtime hook, the Supabase client, app context, toast, confirm, the locale
// provider and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  saveNoteAction: vi.fn(), setNotePinnedAction: vi.fn(), deleteNoteAction: vi.fn(), duplicateNoteAction: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/app/(app)/dashboard/notes/actions', () => server);
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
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

const { NotesModule } = await import('@/components/modules/notes-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const REFUSED = 'The household does not allow that.';

let db: ReturnType<typeof createInMemorySupabase>;
let fetchMock: ReturnType<typeof vi.fn>;

// Three notes: one pinned, one plain, one checklist. `updated_at` fixes the order.
const PLAN = { id: 'note-plan', title: 'Holiday plan', body: 'Book the ferry to Hvar', is_pinned: true, updated_at: '2026-10-09T10:00:00Z' };
const SHOP = { id: 'note-shop', title: 'Shopping', body: '[x] Milk\n[ ] Bread\n[ ] Eggs', is_pinned: false, updated_at: '2026-10-08T10:00:00Z' };
const WIFI = { id: 'note-wifi', title: 'Wifi', body: 'Router is under the stairs', is_pinned: false, updated_at: '2026-10-07T10:00:00Z' };

const row = (id: string) => db.table('notes').find((note) => note.id === id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: { notes: { family_id: FAMILY, created_by: 'user-1', title: null, body: null, is_pinned: false } } });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  db.seed('notes', [PLAN, SHOP, WIFI]);

  // The stand-in server: what app/(app)/dashboard/notes/actions.ts does to the table.
  server.saveNoteAction.mockReset().mockImplementation(async (id: string | null, input: { title: string | null; body: string }) => {
    if (!id) {
      db.seed('notes', [{ id: 'note-new', title: input.title, body: input.body, updated_at: '2026-10-10T15:00:00Z' }]);
      return { ok: true, id: 'note-new' };
    }
    Object.assign(row(id)!, { title: input.title, body: input.body, updated_at: '2026-10-10T15:00:00Z' });
    return { ok: true, id };
  });
  server.setNotePinnedAction.mockReset().mockImplementation(async (id: string, pinned: boolean) => {
    Object.assign(row(id)!, { is_pinned: pinned });
    return { ok: true, id };
  });
  server.deleteNoteAction.mockReset().mockImplementation(async (id: string) => {
    db.replace('notes', db.table('notes').filter((note) => note.id !== id));
    return { ok: true, id };
  });
  server.duplicateNoteAction.mockReset().mockImplementation(async (id: string) => {
    const source = row(id)!;
    db.seed('notes', [{ id: `${id}-copy`, title: `Copy of ${String(source.title)}`, body: source.body, updated_at: '2026-10-10T15:00:00Z' }]);
    return { ok: true, id: `${id}-copy` };
  });
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(NotesModule));
const kids = (node: Node): ReactNode[] => (Array.isArray(node.props.children) ? node.props.children as ReactNode[] : [node.props.children as ReactNode]);
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
/** The reader: the one dialog the module opens without a title. */
function reader(tree: ReactNode): Node {
  const found = dialogs(tree).filter((node) => !node.props['aria-label']);
  expect(found).toHaveLength(1);
  return found[0];
}
/** The editor: the dialog titled New note or Edit note. */
function editor(tree: ReactNode, title: string): Node {
  const found = dialogs(tree).filter((node) => node.props['aria-label'] === title);
  expect(found).toHaveLength(1);
  return found[0];
}

/** A grid card, by the note's title. */
function card(tree: ReactNode, title: string): Node {
  const found = nodes(tree).filter((node) => node.props.role === 'presentation' && typeof node.props.onClick === 'function' && has(node, title));
  expect(found).toHaveLength(1);
  return found[0];
}
/** A list row, by the note's title. */
function listRow(tree: ReactNode, title: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'div' && typeof node.props.onClick === 'function'
    && String(node.props.className).includes('cursor-pointer') && node.props.role !== 'presentation' && has(node, title));
  expect(found).toHaveLength(1);
  return found[0];
}
/** The titles on the board, top to bottom, in grid or list layout. */
const board = (tree: ReactNode) => nodes(tree)
  .filter((node) => node.type === 'div' && typeof node.props.onClick === 'function' && String(node.props.className).includes('cursor-pointer'))
  .map((node) => [PLAN, SHOP, WIFI, { title: 'Copy of Shopping' }, { title: 'Copy of Wifi' }, { title: 'Dentist' }, { title: 'Holiday plan B' }]
    .filter((note) => has(node, note.title)).map((note) => note.title).sort((a, b) => b.length - a.length)[0]);
/** The section under a heading: the heading's parent, which holds its note group. */
function section(tree: ReactNode, heading: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'div'
    && kids(node).some((child) => nodes(child)[0]?.type === 'h2' && text(child).trim() === heading));
  expect(found).toHaveLength(1);
  return found[0];
}
/** The strip of pin / copy / delete buttons on a card or row: it swallows clicks so they do not open the note. */
function actionStrip(holder: Node): Node {
  const found = nodes(holder.props.children as ReactNode).filter((node) => node.type === 'div' && typeof node.props.onClick === 'function');
  expect(found).toHaveLength(1);
  return found[0];
}
/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
/** The body textarea, found through the Content label that points at it. */
function content(tree: ReactNode): Node {
  const label = nodes(tree).find((node) => node.type === 'label' && text(node) === t('notes.content'));
  if (!label) throw new Error('no Content label');
  const target = nodes(tree).filter((node) => node.type === 'textarea' && node.props.id === label.props.htmlFor);
  expect(target).toHaveLength(1);
  return target[0];
}
const submitButton = (tree: ReactNode) => {
  const found = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
};
const searchBox = (tree: ReactNode) => {
  const found = nodes(tree).filter((node) => node.type === 'input' && node.props.placeholder === t('notes.searchNotes'));
  expect(found).toHaveLength(1);
  return found[0];
};
const tab = (tree: ReactNode, label: string) => {
  const found = nodes(tree).filter((node) => node.type === 'button' && String(node.props.className).includes('tab-item') && text(node).startsWith(label));
  expect(found).toHaveLength(1);
  return found[0];
};
const toList = async () => { await click(byName(screen(), t('a11y.listView'), 'button')); return screen(); };
async function openReader(title: string): Promise<ReactNode> {
  await click(card(screen(), title));
  return screen();
}
async function openNewNote(): Promise<ReactNode> {
  await click(byName(nodes(screen()).find((node) => node.type === 'header'), new RegExp(t('notes.newNote'))));
  return screen();
}
async function openEdit(title: string): Promise<ReactNode> {
  await click(byName(reader(await openReader(title)), t('notes.edit'), 'button'));
  return screen();
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe('the notes board', () => {
  it('CONTROL-44AF099D388A a failed read shows the error with a retry that re-reads the notes', async () => {
    h.readErrors = { notes: 'network down' };
    const broken = screen();
    expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain('network down');
    expect(has(broken, 'Holiday plan')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['notes']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(board(healed)).toEqual(['Holiday plan', 'Shopping', 'Wifi']);
  });

  describe('the header', () => {
    it('CONTROL-D1230093440D typing in the search box keeps only notes whose title or body holds the words, whatever the case', async () => {
      const tree = screen();
      expect(board(tree)).toEqual(['Holiday plan', 'Shopping', 'Wifi']);
      expect(searchBox(tree).props.value).toBe('');

      change(searchBox(tree), 'FERRY'); // in a body
      expect(searchBox(screen()).props.value).toBe('FERRY');
      expect(board(screen())).toEqual(['Holiday plan']);

      change(searchBox(screen()), 'wif'); // in a title
      expect(board(screen())).toEqual(['Wifi']);
    });

    it('CONTROL-D1230093440D a search that matches nothing says no notes match, not that the family has no notes yet', async () => {
      change(searchBox(screen()), 'zeppelin');

      const nothing = screen();
      expect(board(nothing)).toEqual([]);
      expect(has(nothing, 'No matching notes')).toBe(true);
      expect(has(nothing, t('notes.noMatchingNotesHint'))).toBe(true);
      expect(t('notes.noMatchingNotesHint')).not.toBe('notes.noMatchingNotesHint');
      expect(has(nothing, t('notes.noNotesYet'))).toBe(false);
      expect(has(nothing, t('notesModule.createNotesChecklistsMeetingMinutes'))).toBe(false);
      // The family's notes are still counted, and clearing the search brings them back.
      expect(text(tab(nothing, 'All Notes'))).toBe('All Notes3');
      await click(byName(nothing, t('a11y.clearSearch'), 'button'));
      expect(board(screen())).toEqual(['Holiday plan', 'Shopping', 'Wifi']);
    });

    it('CONTROL-B0F2831E7B75 the Pinned tab with nothing pinned says no notes match, not that the family has no notes yet', async () => {
      row('note-plan')!.is_pinned = false;
      await click(tab(screen(), 'Pinned'));

      const nothing = screen();
      expect(board(nothing)).toEqual([]);
      expect(has(nothing, t('notes.noMatchingNotes'))).toBe(true);
      expect(has(nothing, t('notes.noNotesYet'))).toBe(false);
    });

    it('CONTROL-40BB2045370C the clear button appears once there is a search, is named Clear search, and brings every note back', async () => {
      expect(allByName(screen(), t('a11y.clearSearch'))).toHaveLength(0);
      change(searchBox(screen()), 'wifi');
      const searching = screen();
      expect(board(searching)).toEqual(['Wifi']);
      const clear = byName(searching, 'Clear search', 'button');

      await click(clear);

      const cleared = screen();
      expect(searchBox(cleared).props.value).toBe('');
      expect(board(cleared)).toEqual(['Holiday plan', 'Shopping', 'Wifi']);
      expect(allByName(cleared, t('a11y.clearSearch'))).toHaveLength(0);
    });

    it('CONTROL-A06830F68B36 the layout button switches the board between cards and rows and is named for where it goes', async () => {
      const grid = screen();
      expect(nodes(grid).filter((node) => node.props.role === 'presentation')).toHaveLength(3);
      expect(allByName(grid, 'Grid view')).toHaveLength(0);

      await click(byName(grid, 'List view', 'button'));

      const list = screen();
      expect(nodes(list).filter((node) => node.props.role === 'presentation')).toHaveLength(0);
      expect(listRow(list, 'Shopping')).toBeTruthy();
      expect(board(list)).toEqual(['Holiday plan', 'Shopping', 'Wifi']);
      // A row says how far a checklist has got.
      expect(has(listRow(list, 'Shopping'), '1/3')).toBe(true);
      expect(allByName(list, 'List view')).toHaveLength(0);

      await click(byName(list, 'Grid view', 'button'));
      expect(nodes(screen()).filter((node) => node.props.role === 'presentation')).toHaveLength(3);
    });

    it('CONTROL-113281D3AF98 the header New Note button opens a blank editor titled New note', async () => {
      const tree = await openNewNote();
      const dialog = editor(tree, 'New note');
      expect(field(dialog, t('notes.titleOptional')).props.defaultValue).toBe('');
      expect(content(dialog).props.value).toBe('');
      expect(server.saveNoteAction).not.toHaveBeenCalled();
    });

    it('CONTROL-B0F2831E7B75 the Pinned tab keeps only pinned notes, All Notes brings the rest back, and each tab counts its notes', async () => {
      const all = screen();
      expect(text(tab(all, 'All Notes'))).toBe('All Notes3');
      expect(text(tab(all, 'Pinned'))).toBe('Pinned1');
      expect(tab(all, 'All Notes').props.className).toContain('tab-item-active');
      expect(tab(all, 'Pinned').props.className).toContain('tab-item-inactive');

      await click(tab(all, 'Pinned'));

      const pinned = screen();
      expect(board(pinned)).toEqual(['Holiday plan']);
      expect(tab(pinned, 'Pinned').props.className).toContain('tab-item-active');
      expect(tab(pinned, 'All Notes').props.className).toContain('tab-item-inactive');

      await click(tab(pinned, 'All Notes'));
      expect(board(screen())).toEqual(['Holiday plan', 'Shopping', 'Wifi']);
    });
  });

  it('CONTROL-A667954B36AC with no notes the empty state offers New Note, which opens the editor', async () => {
    db.replace('notes', []);
    const empty = screen();
    expect(has(empty, t('notes.noNotesYet'))).toBe(true);
    expect(has(empty, t('notesModule.createNotesChecklistsMeetingMinutes'))).toBe(true);
    // Two New Note buttons: the header's and the empty state's. This is the second.
    const offers = allByName(empty, new RegExp(t('notes.newNote')), 'button');
    expect(offers).toHaveLength(2);
    expect(nodes(nodes(empty).find((node) => node.type === 'header')).includes(offers[1])).toBe(false);

    await click(offers[1]);

    expect(editor(screen(), t('dialogTitle.newNote'))).toBeTruthy();
  });

  describe('the two groups', () => {
    it('CONTROL-1EFAA31C3738 pinned notes sit under a Pinned heading, and that group opens, unpins and deletes its notes', async () => {
      const tree = screen();
      const pinned = section(tree, t('notes.pinned'));
      expect(board(pinned)).toEqual(['Holiday plan']);

      // onOpen
      await click(card(pinned, 'Holiday plan'));
      expect(has(reader(screen()), 'Book the ferry to Hvar')).toBe(true);
      await (reader(screen()).props.onClose as () => void)();

      // onTogglePin: the pinned group's button unpins.
      await click(byName(card(section(screen(), t('notes.pinned')), 'Holiday plan'), 'Unpin', 'button'));
      expect(server.setNotePinnedAction).toHaveBeenCalledWith('note-plan', false);
      // Nothing is pinned now, so there is one unheaded group holding everything.
      const after = screen();
      expect(nodes(after).filter((node) => node.type === 'h2')).toHaveLength(0);
      expect(board(after)).toEqual(['Holiday plan', 'Shopping', 'Wifi']);
    });

    it('CONTROL-1EFAA31C3738 the pinned group deletes its note', async () => {
      await click(byName(card(section(screen(), t('notes.pinned')), 'Holiday plan'), t('a11y.delete'), 'button'));
      expect(server.deleteNoteAction).toHaveBeenCalledWith('note-plan');
      expect(board(screen())).toEqual(['Shopping', 'Wifi']);
    });

    it('CONTROL-1EFAA31C3738 the pinned group copies its note from a row', async () => {
      const list = await toList();
      await click(byName(listRow(section(list, t('notes.pinned')), 'Holiday plan'), t('a11y.copy'), 'button'));
      expect(server.duplicateNoteAction).toHaveBeenCalledWith('note-plan');
    });

    it('CONTROL-636100623FBC the other notes sit under a Notes heading while something is pinned, and that group opens, pins, copies and deletes its notes', async () => {
      const tree = screen();
      const rest = section(tree, t('notes.notes'));
      expect(board(rest)).toEqual(['Shopping', 'Wifi']);

      // onOpen
      await click(card(rest, 'Wifi'));
      expect(has(reader(screen()), 'Router is under the stairs')).toBe(true);
      await (reader(screen()).props.onClose as () => void)();

      // onTogglePin: the note moves up into the Pinned group.
      await click(byName(card(section(screen(), t('notes.notes')), 'Wifi'), 'Pin', 'button'));
      expect(server.setNotePinnedAction).toHaveBeenCalledWith('note-wifi', true);
      expect(board(section(screen(), t('notes.pinned'))).sort()).toEqual(['Holiday plan', 'Wifi']);
      expect(board(section(screen(), t('notes.notes')))).toEqual(['Shopping']);

      // onDuplicate (rows carry the copy button)
      const list = await toList();
      await click(byName(listRow(section(list, t('notes.notes')), 'Shopping'), t('a11y.copy'), 'button'));
      expect(server.duplicateNoteAction).toHaveBeenCalledWith('note-shop');
      expect(board(section(screen(), t('notes.notes')))).toEqual(['Copy of Shopping', 'Shopping']);

      // onDelete
      await click(byName(listRow(section(screen(), t('notes.notes')), 'Copy of Shopping'), t('a11y.delete'), 'button'));
      expect(server.deleteNoteAction).toHaveBeenCalledWith('note-shop-copy');
      expect(board(section(screen(), t('notes.notes')))).toEqual(['Shopping']);
    });
  });

  describe('a card in the grid', () => {
    it('CONTROL-D31449F01E18 clicking a card, or the button inside it named by its title and text, opens that note in the reader', async () => {
      const tree = screen();
      await click(card(tree, 'Wifi'));
      expect(has(reader(screen()), 'Router is under the stairs')).toBe(true);
      expect(has(reader(screen()), 'Book the ferry to Hvar')).toBe(false);
      await (reader(screen()).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      // The keyboard's way in: a real button around the title and the preview.
      const open = nodes(card(screen(), 'Holiday plan').props.children as ReactNode).filter((node) => node.type === 'button' && !node.props['aria-label']);
      expect(open).toHaveLength(1);
      expect(text(open[0])).toBe('Holiday planBook the ferry to Hvar');
      await click(open[0]);
      expect(has(reader(screen()), 'Book the ferry to Hvar')).toBe(true);
    });

    it('CONTROL-F9294502FB93 the strip holding a card’s pin and delete buttons swallows the click, so using them does not open the note', async () => {
      const strip = actionStrip(card(screen(), 'Wifi'));
      expect(allByName(strip, t('a11y.pin'), 'button')).toHaveLength(1);
      expect(allByName(strip, t('a11y.delete'), 'button')).toHaveLength(1);
      const stopPropagation = vi.fn();

      (strip.props.onClick as (event: unknown) => void)({ stopPropagation });

      expect(stopPropagation).toHaveBeenCalledTimes(1);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-704EE828F901 a card’s pin button pins the note and then offers Unpin; a refused pin is reported and changes nothing', async () => {
      await click(byName(card(screen(), 'Shopping'), 'Pin', 'button'));

      expect(server.setNotePinnedAction).toHaveBeenCalledTimes(1);
      expect(server.setNotePinnedAction).toHaveBeenCalledWith('note-shop', true);
      const pinned = screen();
      expect(board(section(pinned, t('notes.pinned'))).sort()).toEqual(['Holiday plan', 'Shopping']);
      expect(allByName(card(pinned, 'Shopping'), 'Unpin', 'button')).toHaveLength(1);
      expect(allByName(card(pinned, 'Shopping'), 'Pin', 'button')).toHaveLength(0);
      expect(text(tab(pinned, 'Pinned'))).toBe('Pinned2');

      server.setNotePinnedAction.mockResolvedValueOnce({ ok: false, error: REFUSED });
      await click(byName(card(screen(), 'Wifi'), 'Pin', 'button'));
      expect(server.setNotePinnedAction).toHaveBeenLastCalledWith('note-wifi', true);
      expect(h.toasts.error).toEqual([REFUSED]);
      expect(board(section(screen(), t('notes.notes')))).toEqual(['Wifi']);
      expect(h.refreshes).toHaveLength(1);
    });

    it('CONTROL-831507FB8A10 a card’s delete button asks first, deletes on yes, leaves the note on no, and reports a refusal', async () => {
      h.confirmAnswer = false;
      await click(byName(card(screen(), 'Wifi'), 'Delete', 'button'));
      expect(server.deleteNoteAction).not.toHaveBeenCalled();
      expect(board(screen())).toEqual(['Holiday plan', 'Shopping', 'Wifi']);

      h.confirmAnswer = true;
      server.deleteNoteAction.mockResolvedValueOnce({ ok: false, error: REFUSED });
      await click(byName(card(screen(), 'Wifi'), 'Delete', 'button'));
      expect(h.toasts).toEqual({ success: [], error: [REFUSED] });
      expect(board(screen())).toEqual(['Holiday plan', 'Shopping', 'Wifi']);

      await click(byName(card(screen(), 'Wifi'), 'Delete', 'button'));
      expect(server.deleteNoteAction).toHaveBeenLastCalledWith('note-wifi');
      expect(h.toasts.success).toEqual([t('notesModule.noteDeleted')]);
      const after = screen();
      expect(board(after)).toEqual(['Holiday plan', 'Shopping']);
      expect(text(tab(after, 'All Notes'))).toBe('All Notes2');
    });
  });

  describe('a row in the list', () => {
    it('CONTROL-EE2277B952C2 clicking a row, or the button inside it, opens that note in the reader', async () => {
      const list = await toList();
      await click(listRow(list, 'Wifi'));
      expect(has(reader(screen()), 'Router is under the stairs')).toBe(true);
      await (reader(screen()).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      const open = nodes(listRow(screen(), 'Shopping').props.children as ReactNode)
        .filter((node) => node.type === 'button' && typeof node.props.onClick === 'function' && !node.props['aria-label']);
      expect(open).toHaveLength(1);
      expect(text(open[0])).toContain('Shopping');
      await click(open[0]);
      // The reader shows the checklist line by line, ticked ones struck through.
      const reading = reader(screen());
      expect(has(reading, 'Milk')).toBe(true);
      expect(has(reading, '[x]')).toBe(false);
      const struck = nodes(reading).filter((node) => node.type === 'span' && String(node.props.className).includes('line-through'));
      expect(struck.map((node) => text(node))).toEqual(['Milk']);
    });

    it('CONTROL-590DC9B3D843 the strip holding a row’s pin, copy and delete buttons swallows the click, so using them does not open the note', async () => {
      const strip = actionStrip(listRow(await toList(), 'Wifi'));
      expect(nodes(strip.props.children as ReactNode).filter((node) => node.type === 'button').map((node) => node.props['aria-label']))
        .toEqual([t('a11y.pin'), t('a11y.copy'), t('a11y.delete')]);
      const stopPropagation = vi.fn();

      (strip.props.onClick as (event: unknown) => void)({ stopPropagation });

      expect(stopPropagation).toHaveBeenCalledTimes(1);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-C2F8E12B178F a row’s pin button unpins a pinned note and pins a plain one, and a refusal is reported', async () => {
      const list = await toList();
      await click(byName(listRow(list, 'Holiday plan'), 'Unpin', 'button'));
      expect(server.setNotePinnedAction).toHaveBeenLastCalledWith('note-plan', false);
      expect(allByName(listRow(screen(), 'Holiday plan'), 'Pin', 'button')).toHaveLength(1);
      expect(text(tab(screen(), 'Pinned'))).toBe('Pinned0');

      await click(byName(listRow(screen(), 'Wifi'), 'Pin', 'button'));
      expect(server.setNotePinnedAction).toHaveBeenLastCalledWith('note-wifi', true);
      expect(board(section(screen(), t('notes.pinned')))).toEqual(['Wifi']);

      server.setNotePinnedAction.mockResolvedValueOnce({ ok: false, error: REFUSED });
      await click(byName(listRow(screen(), 'Shopping'), 'Pin', 'button'));
      expect(h.toasts.error).toEqual([REFUSED]);
      expect(board(section(screen(), t('notes.pinned')))).toEqual(['Wifi']);
    });

    it('CONTROL-2FD2219A31EF a row’s copy button asks the server to copy that note by id and shows the copy; a refusal is reported', async () => {
      const list = await toList();
      await click(byName(listRow(list, 'Wifi'), 'Copy', 'button'));

      expect(server.duplicateNoteAction).toHaveBeenCalledTimes(1);
      expect(server.duplicateNoteAction).toHaveBeenCalledWith('note-wifi');
      expect(h.toasts.success).toEqual([t('notesModule.noteDuplicated')]);
      expect(board(screen())).toEqual(['Holiday plan', 'Copy of Wifi', 'Shopping', 'Wifi']);

      server.duplicateNoteAction.mockResolvedValueOnce({ ok: false, error: REFUSED });
      await click(byName(listRow(screen(), 'Shopping'), 'Copy', 'button'));
      expect(h.toasts).toEqual({ success: [t('notesModule.noteDuplicated')], error: [REFUSED] });
      expect(board(screen())).toHaveLength(4);
    });

    it('CONTROL-BAD8D0DECEB9 a row’s delete button asks first, deletes on yes and leaves the note on no', async () => {
      const list = await toList();
      h.confirmAnswer = false;
      await click(byName(listRow(list, 'Shopping'), 'Delete', 'button'));
      expect(server.deleteNoteAction).not.toHaveBeenCalled();
      expect(board(screen())).toEqual(['Holiday plan', 'Shopping', 'Wifi']);

      h.confirmAnswer = true;
      await click(byName(listRow(screen(), 'Shopping'), 'Delete', 'button'));
      expect(server.deleteNoteAction).toHaveBeenCalledWith('note-shop');
      expect(h.toasts.success).toEqual([t('notesModule.noteDeleted')]);
      expect(board(screen())).toEqual(['Holiday plan', 'Wifi']);
    });
  });

  describe('the reader', () => {
    it('CONTROL-273C59C7FC94 the reader shows the note’s title and text, and closing it takes the dialog away', async () => {
      const tree = await openReader('Wifi');
      const dialog = reader(tree);
      expect(text(nodes(dialog).find((node) => node.type === 'h2'))).toBe('Wifi');
      expect(has(dialog, 'Router is under the stairs')).toBe(true);
      expect(has(dialog, t('notes.updated'))).toBe(true);

      await (dialog.props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(board(screen())).toEqual(['Holiday plan', 'Shopping', 'Wifi']);
    });

    it('CONTROL-F3563A2F3A7B the reader’s pin button pins the note it shows, turns into Unpin, and a refusal leaves it as it was', async () => {
      const tree = await openReader('Wifi');
      await click(byName(reader(tree), 'Pin', 'button'));

      expect(server.setNotePinnedAction).toHaveBeenCalledWith('note-wifi', true);
      const pinned = screen();
      expect(allByName(reader(pinned), 'Unpin', 'button')).toHaveLength(1);
      expect(allByName(reader(pinned), 'Pin', 'button')).toHaveLength(0);
      expect(board(section(pinned, t('notes.pinned'))).sort()).toEqual(['Holiday plan', 'Wifi']);

      server.setNotePinnedAction.mockResolvedValueOnce({ ok: false, error: REFUSED });
      await click(byName(reader(pinned), 'Unpin', 'button'));
      expect(server.setNotePinnedAction).toHaveBeenLastCalledWith('note-wifi', false);
      expect(h.toasts.error).toEqual([REFUSED]);
      expect(allByName(reader(screen()), 'Unpin', 'button')).toHaveLength(1);
    });

    it('CONTROL-7746C3B7CD89 the reader’s copy button copies the note it shows, keeps the reader open and adds the copy to the board', async () => {
      const tree = await openReader('Wifi');
      await click(byName(reader(tree), 'Copy', 'button'));

      expect(server.duplicateNoteAction).toHaveBeenCalledWith('note-wifi');
      expect(h.toasts.success).toEqual([t('notesModule.noteDuplicated')]);
      const after = screen();
      expect(text(nodes(reader(after)).find((node) => node.type === 'h2'))).toBe('Wifi');
      expect(board(after)).toEqual(['Holiday plan', 'Copy of Wifi', 'Shopping', 'Wifi']);

      server.duplicateNoteAction.mockResolvedValueOnce({ ok: false, error: REFUSED });
      await click(byName(reader(after), 'Copy', 'button'));
      expect(h.toasts.error).toEqual([REFUSED]);
      expect(h.toasts.success).toHaveLength(1);
    });

    it('CONTROL-E09045B383DD the reader’s Edit button swaps the reader for the editor, filled with that note', async () => {
      const tree = await openReader('Wifi');
      await click(byName(reader(tree), 'Edit', 'button'));

      const editing = screen();
      expect(dialogs(editing)).toHaveLength(1);
      const dialog = editor(editing, 'Edit note');
      expect(field(dialog, t('notes.titleOptional')).props.defaultValue).toBe('Wifi');
      expect(content(dialog).props.value).toBe('Router is under the stairs');
    });

    it('CONTROL-278D60850E17 the reader’s delete button asks first; yes deletes the note and closes the reader, no and a refusal keep both', async () => {
      const tree = await openReader('Wifi');
      h.confirmAnswer = false;
      await click(byName(reader(tree), 'Delete', 'button'));
      expect(server.deleteNoteAction).not.toHaveBeenCalled();
      expect(reader(screen())).toBeTruthy();

      h.confirmAnswer = true;
      server.deleteNoteAction.mockResolvedValueOnce({ ok: false, error: REFUSED });
      await click(byName(reader(screen()), 'Delete', 'button'));
      expect(h.toasts).toEqual({ success: [], error: [REFUSED] });
      expect(reader(screen())).toBeTruthy();
      expect(board(screen())).toEqual(['Holiday plan', 'Shopping', 'Wifi']);

      await click(byName(reader(screen()), 'Delete', 'button'));
      expect(server.deleteNoteAction).toHaveBeenLastCalledWith('note-wifi');
      expect(h.toasts.success).toEqual([t('notesModule.noteDeleted')]);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(board(after)).toEqual(['Holiday plan', 'Shopping']);
    });
  });

  describe('the editor', () => {
    it('CONTROL-827027504C16 the editor opened from the board saves a new note, closes itself and the board re-reads to show it', async () => {
      const tree = await openNewNote();
      const title = field(editor(tree, t('dialogTitle.newNote')), t('notes.titleOptional'));
      expect(title.props.name).toBe('title');
      change(content(tree), 'Tuesday 9:40');

      await submit(form(screen()), { title: 'Dentist' });

      // onSaved re-reads; onClose (through the editor's own close) takes the dialog away.
      expect(h.refreshes).toEqual(['notes']);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(board(after)).toEqual(['Holiday plan', 'Dentist', 'Shopping', 'Wifi']);
      expect(has(card(after, 'Dentist'), 'Tuesday 9:40')).toBe(true);
    });

    it('CONTROL-1F160E96C44C the editor is titled New note for a new note and Edit note for an existing one, and its own close takes it away unsaved', async () => {
      const tree = await openEdit('Holiday plan');
      const dialog = editor(tree, 'Edit note');
      change(content(dialog), 'never saved');

      await (dialog.props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(server.saveNoteAction).not.toHaveBeenCalled();
      expect(has(card(screen(), 'Holiday plan'), 'Book the ferry to Hvar')).toBe(true);
    });

    it('CONTROL-1F160E96C44C a new note’s editor is titled New note and its own close takes it away', async () => {
      const dialog = editor(await openNewNote(), 'New note');
      await (dialog.props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(server.saveNoteAction).not.toHaveBeenCalled();
    });

    it('CONTROL-9B7A3361C6E7 submitting an edit sends the note’s id, the trimmed title and body, and what the editor opened with; the board then shows the edit', async () => {
      const tree = await openEdit('Holiday plan');
      const title = field(tree, t('notes.titleOptional'));
      expect(title.props.name).toBe('title');
      expect(title.props.defaultValue).toBe('Holiday plan');
      change(content(tree), '  Book the catamaran instead \n');

      await submit(form(screen()), { title: '  Holiday plan B ' });

      expect(server.saveNoteAction).toHaveBeenCalledTimes(1);
      expect(server.saveNoteAction).toHaveBeenCalledWith('note-plan', {
        title: 'Holiday plan B', body: 'Book the catamaran instead',
        base: { title: 'Holiday plan', body: 'Book the ferry to Hvar' },
      });
      expect(h.toasts).toEqual({ success: [t('notesModule.noteSaved')], error: [] });
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(has(card(after, 'Holiday plan B'), 'Book the catamaran instead')).toBe(true);
      expect(has(after, 'Book the ferry to Hvar')).toBe(false);
    });

    it('CONTROL-9B7A3361C6E7 a refused save, and a save that throws, are reported and leave the editor open with what was typed', async () => {
      const tree = await openEdit('Wifi');
      change(content(tree), 'Router moved to the attic');

      server.saveNoteAction.mockResolvedValueOnce({ ok: false, error: t('actions.thisNoteChangedSinceYouOpenedIt') });
      await submit(form(screen()));
      expect(h.toasts).toEqual({ success: [], error: [t('actions.thisNoteChangedSinceYouOpenedIt')] });

      server.saveNoteAction.mockRejectedValueOnce(Object.assign(new Error('boom'), { code: 'XX000' }));
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([t('actions.thisNoteChangedSinceYouOpenedIt'), t('actions.couldNotSaveThatNote')]);

      const still = screen();
      expect(content(editor(still, t('dialogTitle.editNote'))).props.value).toBe('Router moved to the attic');
      expect(submitButton(still).props.disabled).toBe(false);
      expect(h.refreshes).toEqual([]);
      expect(has(card(still, 'Wifi'), 'Router is under the stairs')).toBe(true);
    });

    it('CONTROL-9B7A3361C6E7 a note with neither title nor text is refused before it reaches the server', async () => {
      const tree = await openNewNote();
      change(content(tree), '   \n ');

      await submit(form(screen()), { title: '   ' });

      expect(server.saveNoteAction).not.toHaveBeenCalled();
      expect(h.toasts.error).toEqual([t('notesModule.noteMustHaveContent')]);
      expect(editor(screen(), t('dialogTitle.newNote'))).toBeTruthy();
    });

    it('CONTROL-62FBA64947CE the colour swatches are named, and the one picked is the one marked as pressed', async () => {
      const tree = await openNewNote();
      const group = nodes(tree).find((node) => node.props.role === 'group' && node.props['aria-label'] === 'Note color');
      const swatches = nodes(group!.props.children as ReactNode).filter((node) => node.type === 'button');
      expect(swatches.map((node) => node.props['aria-label'])).toEqual(['No color', 'Violet', 'Blue', 'Teal', 'Green', 'Yellow', 'Orange', 'Red', 'Pink']);
      expect(swatches.every((node) => node.props.type === 'button')).toBe(true);
      expect(swatches.filter((node) => node.props['aria-pressed']).map((node) => node.props['aria-label'])).toEqual(['No color']);

      await click(byName(tree, 'Yellow', 'button'));

      const picked = screen();
      expect(nodes(picked).filter((node) => node.type === 'button' && node.props['aria-pressed'] === true).map((node) => node.props['aria-label'])).toEqual(['Yellow']);
      expect(String(nodes(picked).find((node) => node.props.role === 'group')!.props.className)).toContain('bg-yellow-400/10');
    });

    it('CONTROL-57A6ECEEECD0 the Title field is the form’s title, starts blank for a new note, and a title alone is enough to save', async () => {
      const tree = await openNewNote();
      const title = field(tree, 'Title (optional)');
      expect(title.type).toBe('input');
      expect(title.props.name).toBe('title');
      expect(title.props.defaultValue).toBe('');
      expect(title.props.placeholder).toBe(t('notes.noteTitle'));
      expect(nodes(form(tree).props.children as ReactNode)).toContain(title);

      await submit(form(tree), { title: ' Dentist ' });

      expect(server.saveNoteAction).toHaveBeenCalledWith(null, { title: 'Dentist', body: '' });
      expect(board(screen())).toContain('Dentist');
    });

    it('CONTROL-B9D538FE93C9 the Content label points at the note’s textarea', async () => {
      const tree = await openNewNote();
      const label = nodes(tree).filter((node) => node.type === 'label' && text(node) === 'Content');
      expect(label).toHaveLength(1);
      expect(label[0].props.htmlFor).toBeTruthy();
      const target = nodes(tree).filter((node) => node.props.id === label[0].props.htmlFor);
      expect(target.map((node) => node.type)).toEqual(['textarea']);
    });

    it('CONTROL-4AB3F5BD83E8 Add checklist item appends an unticked box on its own line, and the saved note is shown as a checklist', async () => {
      const tree = await openNewNote();
      const add = byName(tree, new RegExp(t('notes.addChecklistItem')), 'button');
      expect(add.props.type).toBe('button');

      await click(add);
      expect(content(screen()).props.value).toBe('[ ] ');
      change(content(screen()), '[ ] Sunscreen');
      await click(byName(screen(), new RegExp(t('notes.addChecklistItem')), 'button'));
      expect(content(screen()).props.value).toBe('[ ] Sunscreen\n[ ] ');
      change(content(screen()), '[ ] Sunscreen\n[x] Towels');

      await submit(form(screen()), { title: 'Dentist' });

      expect(server.saveNoteAction).toHaveBeenCalledWith(null, { title: 'Dentist', body: '[ ] Sunscreen\n[x] Towels' });
      const saved = card(screen(), 'Dentist');
      expect(has(saved, '1/2')).toBe(true);
      expect(has(saved, '[ ]')).toBe(false);
    });

    it('CONTROL-035C6C54934B AI Assist sends the note’s text to the notes AI route, is disabled while it thinks, and shows the summary, to-dos and tags', async () => {
      const tree = await openNewNote();
      change(content(tree), '  Call the plumber about the leak  ');
      const reply = deferred<unknown>();
      fetchMock.mockReturnValueOnce(reply.promise);
      const assist = byName(screen(), /AI Assist/, 'button');
      expect(assist.props.type).toBe('button');
      expect(assist.props.disabled).toBe(false);

      const running = click(assist);
      await settle();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, { method: string; body: string }];
      expect(url).toBe('/api/ai/notes');
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body)).toEqual({ content: 'Call the plumber about the leak' });
      // While it thinks, the button cannot be pressed again.
      const thinking = nodes(screen()).filter((node) => node.type === 'button' && node.props.disabled === true);
      expect(thinking).toHaveLength(1);
      expect(thinking[0].props.type).toBe('button');
      expect(nodes(thinking[0].props.children as ReactNode).some((node) => String(node.props.className).includes('animate-pulse'))).toBe(true);
      expect(allByName(screen(), /AI Assist/, 'button')).toHaveLength(0);

      reply.resolve({ ok: true, json: async () => ({ insights: { summary: 'A leak needs a plumber.', actionItems: ['Call the plumber'], tags: ['home'] } }) });
      await running;

      const done = screen();
      expect(byName(done, /AI Assist/, 'button').props.disabled).toBe(false);
      expect(has(done, t('notes.aiSummary'))).toBe(true);
      expect(has(done, 'A leak needs a plumber.')).toBe(true);
      expect(nodes(done).filter((node) => node.type === 'li').map((node) => text(node).trim())).toEqual(['Call the plumber']);
      expect(has(done, '#home')).toBe(true);
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-035C6C54934B AI Assist asks for some text first, and says what the server said when it refuses', async () => {
      const tree = await openNewNote();
      await click(byName(tree, /AI Assist/, 'button'));
      expect(fetchMock).not.toHaveBeenCalled();
      expect(h.toasts.error).toHaveLength(1);

      change(content(screen()), 'Call the plumber');
      fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ error: t('notes.tooManyNoteAnalysisRequests') }) });
      await click(byName(screen(), /AI Assist/, 'button'));

      expect(h.toasts.error).toHaveLength(2);
      expect(h.toasts.error[1]).toBe(t('notes.tooManyNoteAnalysisRequests'));
      const after = screen();
      expect(has(after, t('notes.aiSummary'))).toBe(false);
      expect(byName(after, /AI Assist/, 'button').props.disabled).toBe(false);
      expect(content(after).props.value).toBe('Call the plumber');
    });

    it('CONTROL-035C6C54934B AI Assist says it failed, in plain words, when the route answers with something that is not JSON', async () => {
      const tree = await openNewNote();
      change(content(tree), 'Call the plumber');
      // What a gateway timeout page does to `res.json()`.
      fetchMock.mockResolvedValueOnce({
        ok: false,
        json: async () => { throw new SyntaxError('Unexpected token \'<\', "<!DOCTYPE "... is not valid JSON'); },
      });

      await click(byName(screen(), /AI Assist/, 'button'));

      expect(h.toasts.error).toEqual(['AI assist failed']);
      const after = screen();
      expect(byName(after, /AI Assist/, 'button').props.disabled).toBe(false);
      expect(has(after, t('notes.aiSummary'))).toBe(false);
      expect(content(after).props.value).toBe('Call the plumber');
    });

    it('CONTROL-B19DB0AEFE52 what is typed in the Content box is what is saved as the note’s body, and an edit starts from the note’s text', async () => {
      const tree = await openEdit('Wifi');
      const box = content(tree);
      expect(box.props.value).toBe('Router is under the stairs');
      expect(box.props.placeholder).toBe(t('notes.contentPlaceholder'));

      change(box, 'Password is on the fridge');
      expect(content(screen()).props.value).toBe('Password is on the fridge');
      await submit(form(screen()));

      expect(server.saveNoteAction).toHaveBeenCalledWith('note-wifi', {
        title: 'Wifi', body: 'Password is on the fridge', base: { title: 'Wifi', body: 'Router is under the stairs' },
      });
      expect(has(card(screen(), 'Wifi'), 'Password is on the fridge')).toBe(true);
    });

    describe('with an AI summary showing', () => {
      async function summarised(): Promise<ReactNode> {
        const tree = await openNewNote();
        change(content(tree), 'Call the plumber');
        fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ insights: { summary: 'A leak needs a plumber.', actionItems: ['Book a visit'], tags: ['home'] } }) });
        await click(byName(screen(), /AI Assist/, 'button'));
        const done = screen();
        expect(has(done, 'A leak needs a plumber.')).toBe(true);
        return done;
      }

      it('CONTROL-AC655503C761 the summary’s Close button dismisses it and leaves the note’s text alone', async () => {
        const done = await summarised();
        const close = byName(editor(done, t('dialogTitle.newNote')), 'Close', 'button');
        expect(close.props.type).toBe('button');

        await click(close);

        const after = screen();
        expect(has(after, 'A leak needs a plumber.')).toBe(false);
        expect(has(after, t('notes.aiSummary'))).toBe(false);
        expect(allByName(after, t('notes.addToNote'), 'button')).toHaveLength(0);
        expect(content(after).props.value).toBe('Call the plumber');
        expect(h.toasts.success).toEqual([]);
      });

      it('CONTROL-95CD33121A9B Add to note appends the summary, its to-dos as checklist items and its tags to the text, and they are saved with it', async () => {
        const done = await summarised();
        const add = byName(done, 'Add to note', 'button');
        expect(add.props.type).toBe('button');

        await click(add);

        const after = screen();
        const body = 'Call the plumber\n---\n🪄 AI summary\nA leak needs a plumber.\n\nAction items:\n[ ] Book a visit\n\nTags: #home';
        expect(content(after).props.value).toBe(body);
        expect(h.toasts.success).toEqual([t('notesModule.aiSummaryAddedToNote')]);
        expect(allByName(after, 'Add to note', 'button')).toHaveLength(0);

        await submit(form(after), { title: 'Dentist' });
        expect(server.saveNoteAction).toHaveBeenCalledWith(null, { title: 'Dentist', body });
      });
    });

    it('CONTROL-B33387593DAE Cancel closes the editor without saving, and a save still in flight when it is pressed stays quiet but refreshes the board', async () => {
      const tree = await openNewNote();
      change(content(tree), 'Tuesday 9:40');
      const cancel = byName(screen(), 'Cancel', 'button');
      expect(cancel.props.type).toBe('button');
      const reply = deferred<{ ok: true; id: string }>();
      server.saveNoteAction.mockImplementationOnce(async () => {
        const answer = await reply.promise;
        db.seed('notes', [{ id: 'note-new', title: 'Dentist', body: 'Tuesday 9:40', updated_at: '2026-10-10T15:00:00Z' }]);
        return answer;
      });
      const saving = submit(form(screen()), { title: 'Dentist' });
      await settle();

      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);

      reply.resolve({ ok: true, id: 'note-new' });
      await saving;
      expect(h.toasts).toEqual({ success: [], error: [] });
      expect(board(screen())).toContain('Dentist');
    });

    it('CONTROL-B33387593DAE Cancel on an untouched editor closes it and writes nothing', async () => {
      const tree = await openEdit('Wifi');
      await click(byName(editor(tree, t('dialogTitle.editNote')), t('notes.cancel'), 'button'));
      expect(dialogs(screen())).toHaveLength(0);
      expect(server.saveNoteAction).not.toHaveBeenCalled();
      expect(h.refreshes).toEqual([]);
    });

    it('CONTROL-13334E482EDD the form’s submit button creates the note, is disabled while the save is in flight, and the board then shows it', async () => {
      const tree = await openNewNote();
      const title = field(tree, t('notes.titleOptional'));
      expect(title.props.name).toBe('title');
      change(content(tree), 'Tuesday 9:40');
      const button = submitButton(screen());
      expect(button.props.type).toBe('submit');
      expect(button.props.disabled).toBe(false);

      const reply = deferred<void>();
      server.saveNoteAction.mockImplementationOnce(async () => {
        await reply.promise;
        db.seed('notes', [{ id: 'note-new', title: 'Dentist', body: 'Tuesday 9:40', updated_at: '2026-10-10T15:00:00Z' }]);
        return { ok: true, id: 'note-new' };
      });
      const saving = submit(form(screen()), { title: 'Dentist' });
      await settle();

      const pending = submitButton(screen());
      expect(pending.props.disabled).toBe(true);
      expect(pending.props['data-loading']).toBe(true);
      expect(server.saveNoteAction).toHaveBeenCalledWith(null, { title: 'Dentist', body: 'Tuesday 9:40' });

      reply.resolve();
      await saving;

      expect(h.toasts).toEqual({ success: [t('notesModule.noteCreated')], error: [] });
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(board(after)).toEqual(['Holiday plan', 'Dentist', 'Shopping', 'Wifi']);
    });
  });
});
