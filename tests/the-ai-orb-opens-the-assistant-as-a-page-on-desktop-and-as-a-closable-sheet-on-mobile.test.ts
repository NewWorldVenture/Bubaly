// components/app/ai-orb.tsx — the floating "Ask AI" orb the app shell mounts on
// every signed-in page (components/app/app-shell.tsx). On a desktop viewport a
// tap routes to the full assistant page; on a phone or tablet it opens the
// assistant as a sheet over the current screen, which closes from its backdrop,
// its own Close button, Escape (handed to useDialogBehavior) and navigation.
// The orb hides itself on the assistant page.
//
// The real AIOrb, rendered with tests/helpers/module-harness.tsx. Mocked only at
// module boundaries: the Next router and pathname, next/dynamic (the lazily
// fetched assistant chunk), and the DOM-bound dialog hook, whose arguments are
// recorded so Escape can be pressed by calling the handler it was given.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const env = vi.hoisted(() => ({
  pathname: '/dashboard' as string | null,
  pushed: [] as string[],
  dialog: { open: false as boolean, onClose: undefined as (() => void) | undefined, ref: null as unknown },
  queries: [] as string[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/navigation', () => ({
  usePathname: () => env.pathname,
  useRouter: () => ({ push: (href: string) => { env.pushed.push(href); }, replace: () => {}, back: () => {}, refresh: () => {}, prefetch: () => {} }),
}));
// The assistant is a separate lazily loaded chunk; the boundary is next/dynamic.
vi.mock('next/dynamic', () => ({
  default: () => function AssistantModule() { return createElement('section', { 'data-testid': 'assistant-module' }, 'assistant'); },
}));
vi.mock('@/lib/a11y/use-dialog-behavior', () => ({
  useDialogBehavior: (ref: unknown, open: boolean, options: { onClose?: () => void }) => {
    env.dialog.ref = ref;
    env.dialog.open = open;
    env.dialog.onClose = options.onClose;
  },
}));

const { AIOrb } = await import('@/components/app/ai-orb');

function viewport(desktop: boolean) {
  vi.stubGlobal('window', {
    matchMedia: (query: string) => { env.queries.push(query); return { matches: desktop && query === '(min-width: 1024px)' }; },
  });
}

const screen = () => render(h.hooks, createElement(AIOrb));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const orb = (tree: ReactNode): Node => byName(tree, 'Ask the AI assistant', 'button');

async function openSheet(): Promise<{ tree: ReactNode }> {
  viewport(false);
  const closed = screen();
  expect(dialogs(closed)).toHaveLength(0);
  await click(orb(closed));
  const tree = screen();
  expect(dialogs(tree)).toHaveLength(1);
  return { tree };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  env.pathname = '/dashboard';
  env.pushed = [];
  env.dialog = { open: false, onClose: undefined, ref: null };
  env.queries = [];
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the AI orb', () => {
  it('CONTROL-FA80466161D6 the orb button is named, advertises a dialog, routes to the assistant page on desktop and opens the sheet on mobile', async () => {
    viewport(true);
    let tree = screen();
    const button = orb(tree);
    expect(button.props['aria-haspopup']).toBe('dialog');
    expect(button.props['aria-expanded']).toBe(false);
    expect(text(button)).toBe('Ask AI');

    // Desktop: a full-page route, no overlay.
    await click(button);
    expect(env.queries).toEqual(['(min-width: 1024px)']);
    expect(env.pushed).toEqual(['/dashboard/assistant']);
    tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(orb(tree).props['aria-expanded']).toBe(false);

    // Mobile: the sheet opens over the current screen, nothing navigates.
    viewport(false);
    await click(orb(tree));
    expect(env.pushed).toEqual(['/dashboard/assistant']);
    tree = screen();
    const [dialog] = dialogs(tree);
    expect(dialog.props['aria-modal']).toBe('true');
    expect(dialog.props['aria-label']).toBe('AI assistant');
    expect(orb(tree).props['aria-expanded']).toBe(true);
    expect(nodes(tree).some((node) => node.props['data-testid'] === 'assistant-module')).toBe(true);
    // The focus trap, Escape and scroll lock are wired to the open sheet.
    expect(env.dialog.open).toBe(true);
    expect((env.dialog.ref as { current: unknown }).current).toBeNull();
    expect(dialog.props.ref).toBe(env.dialog.ref);
  });

  it('is not shown on the assistant page itself', () => {
    viewport(false);
    env.pathname = '/dashboard/assistant';
    expect(nodes(screen())).toHaveLength(0);
  });

  it('CONTROL-544E73099B15 tapping the dimmed backdrop (Close assistant) closes the sheet', async () => {
    let { tree } = await openSheet();
    const backdrop = byName(tree, 'Close assistant', 'button');
    expect(nodes(dialogs(tree)[0]).includes(backdrop)).toBe(true);
    await click(backdrop);
    tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(orb(tree).props['aria-expanded']).toBe(false);
    expect(env.dialog.open).toBe(false);
  });

  it('CONTROL-329F0677061C the sheet\'s own Close button closes the sheet', async () => {
    let { tree } = await openSheet();
    const close = byName(tree, 'Close', 'button');
    expect(close).not.toBe(byName(tree, 'Close assistant', 'button'));
    expect(nodes(dialogs(tree)[0]).includes(close)).toBe(true);
    await click(close);
    tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(orb(tree).props['aria-expanded']).toBe(false);
  });

  it('Escape (the dialog hook\'s onClose) closes the sheet', async () => {
    await openSheet();
    expect(env.dialog.onClose).toBeTypeOf('function');
    env.dialog.onClose!();
    expect(dialogs(screen())).toHaveLength(0);
    expect(env.dialog.open).toBe(false);
  });

  it('navigating to another page closes the sheet', async () => {
    await openSheet();
    env.pathname = '/dashboard/tasks';
    expect(dialogs(screen())).toHaveLength(0);
  });
});
