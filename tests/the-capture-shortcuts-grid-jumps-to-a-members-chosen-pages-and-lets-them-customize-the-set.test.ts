// components/capture/capture-shortcuts.tsx — the "jump directly to" grid on
// /capture (components/capture/capture-shell.tsx) and in the global
// Quick-capture modal (components/app/quick-capture.tsx). It shows only the
// shortcuts the member picked; "Customize" turns each tile into a "tap to
// change" button with a ×, adds one "Add shortcut" tile while there is room,
// and every change saves at once through saveCaptureShortcutsAction.
//
// The real CaptureShortcuts, rendered with tests/helpers/module-harness.tsx.
// The module boundaries are the server actions (load + save), next/link, the
// Modal's portal, the toast and the browser's localStorage.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { allByName, byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({} as { load: Mock; save: Mock }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/modal', async () => ({ Modal: (await import('./helpers/module-harness')).ui.Modal }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/app/(app)/capture/shortcuts-actions', () => ({
  loadCaptureShortcuts: (...args: unknown[]) => server.load(...args),
  saveCaptureShortcutsAction: (...args: unknown[]) => server.save(...args),
}));

const { CaptureShortcuts, SHORTCUT_CATALOG } = await import('@/components/capture/capture-shortcuts');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const label = (key: string) => t(SHORTCUT_CATALOG.find((s) => s.key === key)!.labelKey);
const CACHE = 'bubaly.capture.shortcuts';
// The member's real layout, as their saved preferences hold it. Not the
// starter six, so nothing here can pass by falling back to the defaults.
const SAVED = ['notes', 'journal', 'habits'];

let store: Map<string, string>;
type Props = Parameters<typeof CaptureShortcuts>[0];
let props: Props;

const screen = () => render(h.hooks, createElement(CaptureShortcuts, props));
type Tree = ReturnType<typeof screen>;
/** Mount, let the background read answer, and paint what it answered. */
const mount = async () => { screen(); await settle(); return screen(); };
const cached = () => JSON.parse(store.get(CACHE) ?? 'null') as string[] | null;
const dialogs = (tree: ReturnType<typeof screen>) => nodes(tree).filter((n) => n.props.role === 'dialog');
const links = (tree: ReturnType<typeof screen>) => nodes(tree).filter((n) => n.type === 'a');
const editTile = (tree: ReturnType<typeof screen>, key: string): Node => {
  const tile = byName(tree, new RegExp(`^${label(key)}${t('captureShortcuts.tapToChange')}$`), 'button');
  expect(tile.props.type).toBe('button');
  return tile;
};
const customize = (tree: ReturnType<typeof screen>): Node => {
  const button = byName(tree, 'Customize', 'button');
  expect(button.props.type).toBe('button');
  return button;
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.error = [];
  h.toasts.success = [];
  store = new Map();
  props = {};
  server.load = vi.fn(async () => ({ ok: true as const, keys: [...SAVED] }));
  server.save = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the capture shortcuts grid', () => {
  it('CONTROL-162C166D8BBD a shortcut tile is a link to its page and tells the host a jump happened', async () => {
    const onNavigate = vi.fn();
    props = { onNavigate };
    const tree = await mount();
    expect(server.load).toHaveBeenCalledTimes(1);
    // Only the member's own picks, in their order, each to its own page.
    expect(links(tree).map((a) => a.props.href)).toEqual(['/dashboard/notes', '/dashboard/journal', '/dashboard/habits']);
    const journal = links(tree)[1];
    expect(text(journal)).toBe(`${label('journal')}${t('captureShortcuts.journalHint')}`);
    expect(journal.props.onClick).toBe(onNavigate);

    await click(journal);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(server.save).not.toHaveBeenCalled();
  });

  it('CONTROL-B9E14D5DD34D Customize switches the grid into editing, shows the count, and Done switches it back', async () => {
    let tree: Tree = await mount();
    expect(has(tree, t('captureShortcuts.tapToChange'))).toBe(false);
    expect(allByName(tree, /^Remove /, 'button')).toHaveLength(0);

    await click(customize(tree));
    tree = screen();
    expect(links(tree)).toHaveLength(0);
    for (const key of SAVED) editTile(tree, key);
    expect(allByName(tree, /^Remove /, 'button')).toHaveLength(3);
    // The toggle now reads "3/10 · Done".
    expect(allByName(tree, 'Customize', 'button')).toHaveLength(0);
    const done = byName(tree, /^3\/10 ·\s+Done$/, 'button');
    expect(done.props.type).toBe('button');

    // Done also closes a picker left open.
    await click(editTile(tree, 'journal'));
    tree = screen();
    expect(dialogs(tree)).toHaveLength(1);
    await click(byName(tree, /Done$/, 'button'));
    tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(links(tree).map((a) => a.props.href)).toEqual(['/dashboard/notes', '/dashboard/journal', '/dashboard/habits']);
    customize(tree);
    expect(server.save).not.toHaveBeenCalled();
  });

  it('CONTROL-B9E14D5DD34D Customize, when the host controls editing, asks the host instead of flipping on its own', async () => {
    const onEditingChange = vi.fn();
    props = { editing: false, onEditingChange };
    let tree: Tree = await mount();
    await click(customize(tree));
    expect(onEditingChange).toHaveBeenCalledWith(true);
    tree = screen();
    // The host said nothing back, so the grid is still the plain links.
    expect(links(tree)).toHaveLength(3);
  });

  it('CONTROL-45034C39EFB0 the empty-grid prompt, after a member removed everything, opens editing', async () => {
    server.load = vi.fn(async () => ({ ok: true as const, keys: [] }));
    let tree: Tree = await mount();
    expect(links(tree)).toHaveLength(0);
    const prompt = byName(tree, 'No shortcuts yet — tap to add up to 10.', 'button');
    expect(prompt.props.type).toBe('button');

    await click(prompt);
    tree = screen();
    expect(allByName(tree, 'No shortcuts yet — tap to add up to 10.', 'button')).toHaveLength(0);
    expect(byName(tree, /^0\/10 ·\s+Done$/, 'button')).toBeTruthy();
    expect(byName(tree, /^Add shortcut/, 'button')).toBeTruthy();
  });

  it('CONTROL-853F14DEA435 tapping a tile while customizing opens "Change shortcut" with that tile marked and the other picks left out', async () => {
    let tree: Tree = await mount();
    await click(customize(tree));
    tree = screen();
    await click(editTile(tree, 'journal'));
    tree = screen();
    const [dialog] = dialogs(tree);
    expect(dialog.props['aria-label']).toBe('Change shortcut');
    const choices = nodes(dialog).filter((n) => n.type === 'button');
    const names = choices.map(text);
    // The tile being changed is offered (and marked); the member's OTHER picks are not.
    expect(names).toContain(label('journal'));
    expect(names).not.toContain(label('notes'));
    expect(names).not.toContain(label('habits'));
    expect(choices).toHaveLength(SHORTCUT_CATALOG.length - 2);
    const current = choices.find((c) => text(c) === label('journal'))!;
    expect(String(current.props.className)).toContain('border-brand bg-brand/10');
    const other = choices.find((c) => text(c) === label('pets'))!;
    expect(String(other.props.className)).not.toContain('border-brand bg-brand/10');
    expect(server.save).not.toHaveBeenCalled();
  });

  it('CONTROL-9171FEBF7999 picking a shortcut in "Change shortcut" swaps that one tile, saves the layout and shows it', async () => {
    let tree: Tree = await mount();
    await click(customize(tree));
    tree = screen();
    await click(editTile(tree, 'journal'));
    tree = screen();
    const pets = byName(dialogs(tree)[0], label('pets'), 'button');
    expect(pets.props.type).toBe('button');

    await click(pets);
    expect(server.save).toHaveBeenCalledTimes(1);
    expect(server.save).toHaveBeenCalledWith({ keys: ['notes', 'pets', 'habits'] });
    expect(cached()).toEqual(['notes', 'pets', 'habits']);
    tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    editTile(tree, 'pets');
    expect(allByName(tree, new RegExp(`^${label('journal')}`), 'button')).toHaveLength(0);
    // Done: the links now go where the member chose.
    await click(byName(tree, /Done$/, 'button'));
    tree = screen();
    expect(links(tree).map((a) => a.props.href)).toEqual(['/dashboard/notes', '/dashboard/pets', '/dashboard/habits']);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-9171FEBF7999 picking a shortcut in "Add a shortcut" appends it to the end and saves', async () => {
    let tree: Tree = await mount();
    await click(customize(tree));
    tree = screen();
    await click(byName(tree, /^Add shortcut/, 'button'));
    tree = screen();
    await click(byName(dialogs(tree)[0], label('calendar'), 'button'));
    expect(server.save).toHaveBeenCalledWith({ keys: ['notes', 'journal', 'habits', 'calendar'] });
    tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    editTile(tree, 'calendar');
    expect(byName(tree, /^4\/10 ·\s+Done$/, 'button')).toBeTruthy();
  });

  it('CONTROL-BED192A743CF the × on a tile removes that shortcut, saves the rest and drops it from the grid', async () => {
    let tree: Tree = await mount();
    await click(customize(tree));
    tree = screen();
    const remove = byName(tree, `Remove ${label('journal')}`, 'button');
    expect(remove.props.type).toBe('button');

    await click(remove);
    expect(server.save).toHaveBeenCalledTimes(1);
    expect(server.save).toHaveBeenCalledWith({ keys: ['notes', 'habits'] });
    expect(cached()).toEqual(['notes', 'habits']);
    tree = screen();
    expect(allByName(tree, `Remove ${label('journal')}`, 'button')).toHaveLength(0);
    editTile(tree, 'notes');
    editTile(tree, 'habits');
    expect(byName(tree, /^2\/10 ·\s+Done$/, 'button')).toBeTruthy();
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-BED192A743CF the × refuses to save, and says so, when the saved layout could not be read', async () => {
    server.load = vi.fn(async () => ({ ok: false as const, error: 'timeout' }));
    let tree: Tree = await mount();
    // The starter set is shown so the grid is usable…
    expect(links(tree).map((a) => a.props.href)).toEqual([
      '/dashboard/calendar', '/dashboard/chores', '/dashboard/grocery', '/dashboard/home', '/dashboard/health', '/dashboard/trips',
    ]);
    await click(customize(tree));
    tree = screen();
    await click(byName(tree, `Remove ${label('calendar')}`, 'button'));
    // …but a guess is never written over the member's real layout.
    expect(server.save).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([t('captureShortcuts.layoutUnavailable')]);
    tree = screen();
    editTile(tree, 'calendar');
  });

  it('CONTROL-BED192A743CF a save the server refuses is reported', async () => {
    server.save = vi.fn(async () => ({ ok: false, error: 'nope' }));
    let tree: Tree = await mount();
    await click(customize(tree));
    tree = screen();
    await click(byName(tree, `Remove ${label('habits')}`, 'button'));
    expect(server.save).toHaveBeenCalledWith({ keys: ['notes', 'journal'] });
    expect(h.toasts.error).toEqual([t('captureShortcuts.saveFailed')]);
  });

  it('CONTROL-FCCAD2C11005 the Add shortcut tile opens "Add a shortcut" listing only what is not pinned yet', async () => {
    let tree: Tree = await mount();
    expect(allByName(tree, /^Add shortcut/, 'button')).toHaveLength(0);
    await click(customize(tree));
    tree = screen();
    const add = byName(tree, /^Add shortcut/, 'button');
    expect(add.props.type).toBe('button');
    expect(text(add)).toBe('Add shortcut3/10');

    await click(add);
    tree = screen();
    const [dialog] = dialogs(tree);
    expect(dialog.props['aria-label']).toBe('Add a shortcut');
    const names = nodes(dialog).filter((n) => n.type === 'button').map(text);
    expect(names).toHaveLength(SHORTCUT_CATALOG.length - 3);
    for (const key of SAVED) expect(names).not.toContain(label(key));
    expect(names).toContain(label('pets'));
    expect(server.save).not.toHaveBeenCalled();
  });

  it('CONTROL-FCCAD2C11005 the Add shortcut tile is gone once ten shortcuts are pinned', async () => {
    const ten = SHORTCUT_CATALOG.slice(0, 10).map((s) => s.key);
    server.load = vi.fn(async () => ({ ok: true as const, keys: ten }));
    let tree: Tree = await mount();
    await click(customize(tree));
    tree = screen();
    expect(allByName(tree, /^Remove /, 'button')).toHaveLength(10);
    expect(allByName(tree, /^Add shortcut/, 'button')).toHaveLength(0);
    expect(byName(tree, /^10\/10 ·\s+Done$/, 'button')).toBeTruthy();
  });

  it('CONTROL-085320869DB6 closing the picker dialog dismisses it and changes nothing', async () => {
    let tree: Tree = await mount();
    await click(customize(tree));
    tree = screen();
    await click(editTile(tree, 'habits'));
    tree = screen();
    const [dialog] = dialogs(tree);
    expect(dialog.props['aria-label']).toBe('Change shortcut');

    (dialog.props.onClose as () => void)();
    tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(server.save).not.toHaveBeenCalled();
    for (const key of SAVED) editTile(tree, key);
  });
});
