// components/i18n/language-picker.tsx — the language control at the bottom of
// every layout. Its trigger opens a listbox of the eleven locales; picking one
// saves it through the setLocale server action and refreshes the router so the
// server-rendered page repaints in that language. Picking the language already
// in use just closes the list.
//
// The REAL LanguageBar, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the setLocale server action, the Next router
// and the locale provider (fed the real en-US catalogue and the real en-US
// locale entry). There is no DOM, so `document` is a small stand-in that holds
// the listeners the open list registers.
import { createElement, type ReactNode } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALES } from '@/lib/i18n/locales';
import { click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const boundary = vi.hoisted(() => ({
  setLocale: vi.fn<(code: string) => Promise<{ ok: boolean }>>(),
  refresh: vi.fn<() => void>(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => {
  const { localeProviderModule } = await import('./helpers/module-harness');
  const { LOCALES: all } = await import('@/lib/i18n/locales');
  const english = all.find((locale) => locale.code === 'en-US')!;
  return { ...localeProviderModule(h), useLocale: () => english };
});
vi.mock('@/lib/i18n/actions', () => ({ setLocale: (code: string) => boundary.setLocale(code) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => boundary.refresh() }) }));

const { LanguageBar } = await import('@/components/i18n/language-picker');

type Listener = (event: unknown) => void;
let listeners: Map<string, Set<Listener>>;

function stubDocument() {
  listeners = new Map();
  vi.stubGlobal('document', {
    activeElement: null,
    body: {},
    addEventListener: (type: string, fn: Listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: Listener) => { listeners.get(type)?.delete(fn); },
  });
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  stubDocument();
  boundary.setLocale.mockReset().mockImplementation(async () => ({ ok: true }));
  boundary.refresh.mockReset();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(LanguageBar));
const trigger = (tree: ReactNode): Node => {
  const found = nodes(tree).filter((node) => node.type === 'button' && node.props['aria-haspopup'] === 'listbox');
  expect(found).toHaveLength(1);
  return found[0];
};
const listbox = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'listbox');
const options = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'option');
const option = (tree: ReactNode, code: string): Node => {
  const found = options(tree).filter((node) => node.key === code);
  expect(found).toHaveLength(1);
  return found[0];
};
/** What a screen reader announces: the text, minus aria-hidden parts. */
function spoken(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(spoken).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    const props = (node as Node).props;
    if (props['aria-hidden'] === 'true' || props['aria-hidden'] === true) return '';
    return spoken(props.children as ReactNode);
  }
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
async function openList() {
  const before = screen();
  await click(trigger(before));
  const tree = screen();
  expect(listbox(tree)).toHaveLength(1);
  return tree;
}

describe('the language picker', () => {
  it('CONTROL-A95F42458C5F the Change language trigger is a named button that opens and closes the language list', async () => {
    let tree = screen();
    const button = trigger(tree);
    expect(button.props.type).toBe('button');
    expect(button.props['aria-label']).toBe('Change language');
    expect(button.props['aria-expanded']).toBe(false);
    expect(button.props['aria-controls']).toBeUndefined();
    // The current language is on the trigger.
    expect(text(button)).toContain('United States');
    expect(text(button)).toContain('English');
    expect(listbox(tree)).toHaveLength(0);

    await click(button);
    tree = screen();
    const open = trigger(tree);
    expect(open.props['aria-expanded']).toBe(true);
    const [list] = listbox(tree);
    expect(list.props['aria-label']).toBe('Choose your language');
    expect(open.props['aria-controls']).toBe(list.props.id);
    expect(options(tree)).toHaveLength(LOCALES.length);
    // The open list listens for Escape and outside clicks.
    expect(listeners.get('keydown')?.size).toBe(1);
    expect(listeners.get('pointerdown')?.size).toBe(1);

    await click(open);
    tree = screen();
    expect(trigger(tree).props['aria-expanded']).toBe(false);
    expect(listbox(tree)).toHaveLength(0);
    expect(boundary.setLocale).not.toHaveBeenCalled();
  });

  it('CONTROL-D2E3A2DF3EEF a language option saves that language, refreshes the page and closes the list', async () => {
    let tree: ReactNode = await openList();
    const deutsch = option(tree, 'de-DE');
    expect(deutsch.props.type).toBe('button');
    expect(deutsch.props['aria-selected']).toBe(false);
    expect(spoken(deutsch)).toBe('Deutsch (Deutschland)');
    const english = option(tree, 'en-US');
    expect(english.props['aria-selected']).toBe(true);
    expect(nodes(english).some((node) => node.type === Check)).toBe(true);
    // Regional variants of one language are told apart by name.
    expect(spoken(option(tree, 'es-MX'))).toBe('Español (México)');
    expect(spoken(option(tree, 'es-US'))).toBe('Español (Estados Unidos)');

    await click(deutsch);
    expect(boundary.setLocale).toHaveBeenCalledTimes(1);
    expect(boundary.setLocale).toHaveBeenCalledWith('de-DE');
    expect(boundary.refresh).toHaveBeenCalledTimes(1);
    tree = screen();
    expect(listbox(tree)).toHaveLength(0);
    expect(trigger(tree).props['aria-expanded']).toBe(false);
  });

  it('CONTROL-D2E3A2DF3EEF while a choice is saving, its option spins and every option refuses a second choice', async () => {
    let finish: (value: { ok: boolean }) => void = () => {};
    boundary.setLocale.mockImplementation(() => new Promise<{ ok: boolean }>((resolve) => { finish = resolve; }));
    let tree: ReactNode = await openList();
    await click(option(tree, 'fr-FR'));
    tree = screen();
    expect(boundary.setLocale).toHaveBeenCalledWith('fr-FR');
    for (const each of options(tree)) expect(each.props['aria-disabled']).toBe(true);
    expect(nodes(option(tree, 'fr-FR')).some((node) => node.type === Loader2)).toBe(true);
    expect(nodes(option(tree, 'it-IT')).some((node) => node.type === Loader2)).toBe(false);

    await click(option(tree, 'it-IT'));
    expect(boundary.setLocale).toHaveBeenCalledTimes(1);
    expect(boundary.refresh).not.toHaveBeenCalled();

    finish({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    tree = screen();
    expect(boundary.refresh).toHaveBeenCalledTimes(1);
    expect(listbox(tree)).toHaveLength(0);
    await click(trigger(tree));
    tree = screen();
    expect(options(tree).every((each) => each.props['aria-disabled'] === undefined)).toBe(true);
  });

  it('CONTROL-D2E3A2DF3EEF the language already in use closes the list without saving anything', async () => {
    let tree: ReactNode = await openList();
    await click(option(tree, 'en-US'));
    tree = screen();
    expect(boundary.setLocale).not.toHaveBeenCalled();
    expect(boundary.refresh).not.toHaveBeenCalled();
    expect(listbox(tree)).toHaveLength(0);
  });

  it('CONTROL-D2E3A2DF3EEF a refused save keeps the list open and usable and refreshes nothing', async () => {
    boundary.setLocale.mockImplementation(async () => ({ ok: false }));
    let tree: ReactNode = await openList();
    await click(option(tree, 'nl-NL'));
    tree = screen();
    expect(boundary.setLocale).toHaveBeenCalledWith('nl-NL');
    expect(boundary.refresh).not.toHaveBeenCalled();
    expect(listbox(tree)).toHaveLength(1);
    expect(options(tree).every((each) => each.props['aria-disabled'] === undefined)).toBe(true);
    expect(nodes(option(tree, 'nl-NL')).some((node) => node.type === Loader2)).toBe(false);

    // It can be tried again.
    boundary.setLocale.mockImplementation(async () => ({ ok: true }));
    await click(option(tree, 'pt-PT'));
    expect(boundary.setLocale).toHaveBeenLastCalledWith('pt-PT');
    expect(boundary.refresh).toHaveBeenCalledTimes(1);
    expect(listbox(screen())).toHaveLength(0);
  });

  const SAVE_FAILED = 'We could not change the language. Please try again.';
  const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert');

  it('CONTROL-D2E3A2DF3EEF a refused save tells the visitor it did not take, outside the list, until they try again', async () => {
    boundary.setLocale.mockImplementation(async () => ({ ok: false }));
    let tree: ReactNode = await openList();
    expect(alerts(tree)).toHaveLength(0);
    await click(option(tree, 'nl-NL'));
    tree = screen();
    expect(alerts(tree)).toHaveLength(1);
    expect(text(alerts(tree)[0])).toBe(SAVE_FAILED);
    // A listbox may only hold options: the message sits beside it.
    expect(nodes(listbox(tree)[0]).some((node) => node.props.role === 'alert')).toBe(false);

    boundary.setLocale.mockImplementation(() => new Promise<{ ok: boolean }>(() => {}));
    await click(option(tree, 'pt-PT'));
    tree = screen();
    expect(alerts(tree)).toHaveLength(0);
  });

  it('CONTROL-D2E3A2DF3EEF a save that throws is reported on screen, not lost, and the list stays usable', async () => {
    boundary.setLocale.mockImplementation(async () => { throw new Error('network down'); });
    let tree: ReactNode = await openList();
    await click(option(tree, 'it-IT'));
    tree = screen();
    expect(boundary.setLocale).toHaveBeenCalledWith('it-IT');
    expect(boundary.refresh).not.toHaveBeenCalled();
    expect(alerts(tree).map((node) => text(node))).toEqual([SAVE_FAILED]);
    expect(listbox(tree)).toHaveLength(1);
    expect(options(tree).every((each) => each.props['aria-disabled'] === undefined)).toBe(true);

    // Closing and reopening the list starts clean.
    await click(trigger(tree));
    tree = screen();
    expect(alerts(tree)).toHaveLength(0);
    await click(trigger(tree));
    tree = screen();
    expect(listbox(tree)).toHaveLength(1);
    expect(alerts(tree)).toHaveLength(0);
  });
});
