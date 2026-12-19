// components/bubaly-bot/ask-bubaly-provider.tsx — Ask Bubaly from any page
// (docs/design/bubaly-bot-home.md, principle 1).
//
// The REAL provider and sheet, rendered without a DOM: React's hooks are slots
// (tests/helpers/hook-slots), context is carried by the small tree walker
// below, and the browser is a stub that records key listeners and window
// events. Replaced boundaries: the dialog hook (recorded: whether it is open
// and what Escape calls; its own trap is tests/mobile-overlay-safe-area), the
// lazily loaded conversation (a stub that shows the props it was given), the
// router's pathname, the translator and the portal.
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { resetHookSlots, type HookSlots } from './helpers/hook-slots';

const h = vi.hoisted(() => ({
  slots: null as unknown as HookSlots,
  contexts: new Map<unknown, unknown>(),
  pathname: '/dashboard/calendar',
  dialog: { open: false, onClose: undefined as (() => void) | undefined },
  keydown: new Set<(event: Record<string, unknown>) => void>(),
  events: [] as { type: string; detail: unknown }[],
  composer: null as null | { tagName: string; value: string; focused: number; scrolled: number; focus(): void; scrollIntoView(): void; dispatchEvent(): void; querySelector(): null },
  assigned: [] as string[],
}));

vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  const { createHookSlots: make, withHookSlots } = await import('./helpers/hook-slots');
  h.slots = make();
  return {
    ...withHookSlots(react, h.slots),
    // The walker below records each provider's value as it descends.
    useContext: (context: { _currentValue?: unknown }) => (h.contexts.has(context) ? h.contexts.get(context) : context._currentValue ?? null),
  };
});
vi.mock('react-dom', async (original) => ({ ...await original<object>(), createPortal: (children: ReactNode) => children }));
vi.mock('next/navigation', () => ({ usePathname: () => h.pathname }));
vi.mock('next/dynamic', async () => {
  const { createElement: el } = await import('react');
  return {
    default: () => (props: Record<string, unknown>) => el('div', {
      'data-stub': 'conversation', 'data-engine': props.engine, 'data-variant': props.variant,
      'data-page-context': props.pageContext ?? '', 'data-autofocus': String(props.autoFocus),
    }),
  };
});
vi.mock('@/components/i18n/locale-provider', async () => {
  const { SOURCE_MESSAGES: messages, translate: tr } = await import('@/lib/i18n/messages');
  return { useTranslations: () => (key: string, vars?: Record<string, string | number>) => tr(messages, key, vars) };
});
vi.mock('@/lib/a11y/use-dialog-behavior', () => ({
  useDialogBehavior: (_ref: unknown, open: boolean, options: { onClose?: () => void }) => {
    h.dialog.open = open;
    h.dialog.onClose = options.onClose;
  },
}));

const { AskBubalyProvider, useAskBubaly, isAskBubalyShortcut, BUBALY_HOME_COMPOSER_ID } = await import('@/components/bubaly-bot/ask-bubaly-provider');
const { OPEN_COMMAND_BAR_EVENT, OPEN_QUICK_CAPTURE_EVENT, BUBALY_FOCUS_COMPOSER_EVENT } = await import('@/components/bubaly-bot/shell-events');

function t(key: string, params?: Record<string, string | number>): string {
  const value = translate(SOURCE_MESSAGES, key, params);
  if (value === key) throw new Error(`no catalogue entry for ${key}`);
  return value;
}

type Node = ReactElement<Record<string, unknown>>;
const CONTEXT = Symbol.for('react.context');

/** Call every function component depth first (hook slots keyed by position), carrying context values down. */
function expand(node: ReactNode, path = 'root'): ReactNode {
  if (Array.isArray(node)) return node.map((child, i) => expand(child, `${path}[${isValidElement(child) && child.key != null ? child.key : i}]`));
  if (!isValidElement<Record<string, unknown>>(node)) return node;
  const type = node.type as unknown;
  if (typeof type === 'function') {
    const id = `${path}>${(type as { name?: string }).name || 'anon'}`;
    const s = h.slots;
    const saved = { slots: s.slots, cursor: s.cursor };
    s.slots = s.byPath.get(id) ?? [];
    s.cursor = 0;
    let out: ReactNode;
    try { out = (type as (p: unknown) => ReactNode)(node.props); } finally { s.byPath.set(id, s.slots); s.slots = saved.slots; s.cursor = saved.cursor; }
    return expand(out, id);
  }
  if (type && typeof type === 'object' && (type as { $$typeof?: symbol }).$$typeof === CONTEXT) {
    const had = h.contexts.has(type);
    const previous = h.contexts.get(type);
    h.contexts.set(type, node.props.value);
    try { return createElement('ctx', null, expand(node.props.children as ReactNode, `${path}>ctx`)); } finally {
      if (had) h.contexts.set(type, previous); else h.contexts.delete(type);
    }
  }
  const children = node.props.children as ReactNode;
  const props = { ...node.props, key: node.key };
  return children === undefined ? createElement(type as string, props) : createElement(type as string, props, expand(children, `${path}>${String(type)}`));
}
function render(element: ReactElement): ReactNode {
  for (let pass = 0; pass < 40; pass++) {
    h.slots.pending = [];
    const tree = expand(element);
    const effects = h.slots.pending;
    h.slots.pending = [];
    if (!effects.length) return tree;
    for (const run of effects) run();
  }
  throw new Error('effects did not settle');
}
const nodes = (node: ReactNode): Node[] => (Array.isArray(node) ? node.flatMap(nodes)
  : isValidElement<Record<string, unknown>>(node) ? [node, ...nodes(node.props.children as ReactNode)] : []);
const text = (node: ReactNode): string => (Array.isArray(node) ? node.map(text).join('')
  : isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');

// What a page inside the provider sees.
let seen: ReturnType<typeof useAskBubaly>;
function Probe() { seen = useAskBubaly(); return createElement('p', null, 'page'); }
const screen = (engine: 'personal' | 'family' | 'offline' = 'family') =>
  render(createElement(AskBubalyProvider, { engine, children: createElement(Probe) }));

const sheetRoot = (tree: ReactNode) => nodes(tree).find((n) => n.type === 'div' && cls(n).includes('z-[90]')) ?? null;
const dialog = (tree: ReactNode) => nodes(tree).find((n) => n.props.role === 'dialog') ?? null;
const conversation = (tree: ReactNode) => nodes(tree).find((n) => n.props['data-stub'] === 'conversation') ?? null;
const cls = (n: Node) => String(n.props.className ?? '');
const button = (tree: ReactNode, name: string) => {
  const found = nodes(tree).filter((n) => (n.type === 'button' || n.type === 'a') && ((n.props['aria-label'] ?? text(n)).toString().trim() === name));
  if (found.length !== 1) throw new Error(`expected one control named ${name}, found ${found.length}`);
  return found[0];
};
const press = (key: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}) => {
  const event = { key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods, defaultPrevented: false, preventDefault() { event.defaultPrevented = true; } };
  for (const listener of [...h.keydown]) listener(event);
  return event;
};

beforeEach(() => {
  resetHookSlots(h.slots);
  h.contexts.clear();
  h.pathname = '/dashboard/calendar';
  h.dialog.open = false; h.dialog.onClose = undefined;
  h.keydown.clear();
  h.events = [];
  h.composer = null;
  h.assigned = [];
  vi.stubGlobal('window', {
    addEventListener: (type: string, fn: (e: Record<string, unknown>) => void) => { if (type === 'keydown') h.keydown.add(fn); },
    removeEventListener: (type: string, fn: (e: Record<string, unknown>) => void) => { if (type === 'keydown') h.keydown.delete(fn); },
    dispatchEvent: (event: { type: string; detail?: unknown }) => { h.events.push({ type: event.type, detail: event.detail }); return true; },
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => undefined,
    matchMedia: () => ({ matches: false }),
    location: { assign: (href: string) => h.assigned.push(href) },
  });
  vi.stubGlobal('document', {
    body: {},
    getElementById: (id: string) => (id === BUBALY_HOME_COMPOSER_ID ? h.composer : null),
    querySelectorAll: () => [],
  });
  vi.stubGlobal('CustomEvent', class { type: string; detail: unknown; constructor(type: string, init?: { detail?: unknown }) { this.type = type; this.detail = init?.detail; } });
});

describe('Ask Bubaly everywhere', () => {
  it('starts closed: no sheet in the page, nothing loaded', () => {
    const tree = screen();
    expect(text(tree)).toContain('page');
    expect(seen.isOpen).toBe(false);
    expect(dialog(tree)).toBeNull();
    expect(conversation(tree)).toBeNull();
  });

  it('open() shows an accessible modal sheet holding the sheet conversation, named and told which page it was opened from', () => {
    screen();
    seen.open();
    const tree = screen();
    expect(seen.isOpen).toBe(true);
    const sheet = dialog(tree)!;
    expect(sheet.props['aria-modal']).toBe('true');
    expect(sheet.props.tabIndex).toBe(-1);
    // Named by its heading.
    const heading = nodes(sheet).find((n) => n.type === 'h2')!;
    expect(sheet.props['aria-labelledby']).toBe(heading.props.id);
    expect(text(heading)).toBe('Ask Bubaly');
    expect(text(sheet)).toContain(t('bubalyShell.sheet.fromPage', { page: 'Calendar' }));
    // Bottom sheet on phones (85% high, safe-area padded), right drawer from lg.
    expect(cls(sheet)).toContain('max-h-[85dvh]');
    expect(cls(sheet)).toContain('lg:right-0');
    expect((sheet.props.style as Record<string, string>).paddingBottom).toBe('var(--safe-bottom)');
    expect(sheetRoot(tree)!.props.hidden).toBe(false);
    const chat = conversation(tree)!;
    expect(chat.props['data-variant']).toBe('sheet');
    expect(chat.props['data-engine']).toBe('family');
    expect(chat.props['data-page-context']).toBe('Calendar');
    expect(chat.props['data-autofocus']).toBe('true');
    expect(h.dialog.open).toBe(true);
  });

  it('passes the engine it was given, and the page in the shell\u2019s own words', () => {
    h.pathname = '/dashboard/todos';
    screen('offline');
    seen.open();
    const chat = conversation(screen('offline'))!;
    expect(chat.props['data-engine']).toBe('offline');
    expect(chat.props['data-page-context']).toBe('Lists');
  });

  it('closes on its close button, on the scrim, and on Escape (through the dialog hook); the thread stays mounted, hidden', () => {
    screen();
    seen.open();
    let tree = screen();
    const close = button(tree, t('bubalyShell.sheet.close'));
    expect(close.props.type).toBe('button');
    (close.props.onClick as () => void)();
    tree = screen();
    expect(seen.isOpen).toBe(false);
    expect(sheetRoot(tree)!.props.hidden).toBe(true);
    expect(conversation(tree)).not.toBeNull();
    expect(h.dialog.open).toBe(false);

    seen.open();
    tree = screen();
    const scrim = nodes(tree).find((n) => cls(n).includes('overlay-scrim'))!;
    expect(scrim.props['aria-hidden']).toBe(true);
    (scrim.props.onClick as () => void)();
    screen();
    expect(seen.isOpen).toBe(false);

    seen.open();
    screen();
    expect(h.dialog.open).toBe(true);
    h.dialog.onClose!(); // what the hook calls on Escape
    screen();
    expect(seen.isOpen).toBe(false);
  });

  it('Cmd+K and Ctrl+K open it and close it again; other chords and plain K do not', () => {
    screen();
    expect(press('k').defaultPrevented).toBe(false);
    expect(press('k', { metaKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    screen();
    expect(seen.isOpen).toBe(false);

    expect(press('k', { metaKey: true }).defaultPrevented).toBe(true);
    screen();
    expect(seen.isOpen).toBe(true);
    expect(press('K', { metaKey: true }).defaultPrevented).toBe(true);
    screen();
    expect(seen.isOpen).toBe(false);
    press('k', { ctrlKey: true });
    screen();
    expect(seen.isOpen).toBe(true);

    expect(isAskBubalyShortcut({ key: 'k', metaKey: false, ctrlKey: true, altKey: true, shiftKey: false })).toBe(false);
  });

  it('the shortcut does not stack Bubaly over another open dialog', () => {
    screen();
    vi.stubGlobal('document', {
      body: {}, getElementById: () => null,
      querySelectorAll: () => [{ closest: () => null }],
    });
    const event = press('k', { metaKey: true });
    screen();
    expect(event.defaultPrevented).toBe(false);
    expect(seen.isOpen).toBe(false);
  });

  it('on a page with the home conversation it focuses that composer (with the prompt) instead of opening a sheet', () => {
    h.pathname = '/home';
    h.composer = {
      tagName: 'TEXTAREA', value: '', focused: 0, scrolled: 0,
      focus() { this.focused += 1; }, scrollIntoView() { this.scrolled += 1; }, dispatchEvent() {}, querySelector: () => null,
    };
    vi.stubGlobal('HTMLTextAreaElement', class {});
    screen();
    seen.open('What is left today?');
    const tree = screen();
    expect(seen.isOpen).toBe(false);
    expect(dialog(tree)).toBeNull();
    expect(h.composer.focused).toBe(1);
    expect(h.composer.scrolled).toBe(1);
    expect(h.composer.value).toBe('What is left today?');
    expect(h.events).toContainEqual({ type: BUBALY_FOCUS_COMPOSER_EVENT, detail: { prompt: 'What is left today?' } });
    // Cmd+K there does the same.
    press('k', { metaKey: true });
    screen();
    expect(seen.isOpen).toBe(false);
    expect(h.composer.focused).toBe(2);
  });

  it('Quick capture and Search pages close the sheet and hand over to those tools; Open Bubaly home is a link', () => {
    screen();
    seen.open();
    let tree = screen();
    (button(tree, t('bubalyShell.sheet.quickCapture')).props.onClick as () => void)();
    tree = screen();
    expect(seen.isOpen).toBe(false);
    expect(h.events.map((e) => e.type)).toContain(OPEN_QUICK_CAPTURE_EVENT);

    seen.open();
    tree = screen();
    (button(tree, t('bubalyShell.sheet.searchPages') + '/').props.onClick as () => void)();
    screen();
    expect(seen.isOpen).toBe(false);
    expect(h.events.map((e) => e.type)).toContain(OPEN_COMMAND_BAR_EVENT);

    seen.open();
    tree = screen();
    const home = nodes(tree).filter((n) => n.props.href === '/home' && text(n).includes(t('bubalyShell.sheet.openHome')));
    expect(home.length).toBeGreaterThan(0);
  });

  it('a new page closes the sheet', () => {
    screen();
    seen.open();
    screen();
    expect(seen.isOpen).toBe(true);
    h.pathname = '/dashboard/messages';
    screen();
    expect(seen.isOpen).toBe(false);
  });

  it('outside the provider, asking goes to Bubaly\u2019s home rather than doing nothing', () => {
    render(createElement(Probe));
    expect(seen.isOpen).toBe(false);
    seen.open();
    expect(h.assigned).toEqual(['/home']);
  });
});
