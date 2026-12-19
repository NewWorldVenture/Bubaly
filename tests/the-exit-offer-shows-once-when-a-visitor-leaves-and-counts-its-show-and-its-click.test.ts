// components/marketing/exit-intent.tsx — mounted on every public marketing
// page by app/(marketing)/layout.tsx. It asks /api/exit-intent/resolve for the
// best offer for this visit, arms it, and when the pointer leaves through the
// top of the window shows it once as a dialog, counting an impression. The
// dialog has three ways out and one way in:
//   - the scrim behind it (a click dismisses the offer),
//   - the named close button,
//   - Escape (useDialogBehavior's onClose),
//   - the call-to-action link, which counts a conversion and goes to the offer.
//
// The REAL component is rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are stood in for: the network (`fetch`), the browser's
// window, document and localStorage, and the shared dialog/scroll-lock hooks,
// whose arguments are recorded so the Escape path is driven through the
// component's own onClose.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => ({
  ...(await import('./helpers/module-state')).createModuleState(),
  dialog: [] as { active: boolean; options: { onClose?: () => void; lockScroll?: boolean } }[],
  scrollLock: [] as boolean[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/lib/a11y/use-dialog-behavior', () => ({
  useDialogBehavior: (_ref: unknown, active: boolean, options: { onClose?: () => void; lockScroll?: boolean }) => {
    h.dialog.push({ active, options });
  },
}));
vi.mock('@/lib/hooks/use-lock-body-scroll', () => ({
  useLockBodyScroll: (active: boolean) => { h.scrollLock.push(active); },
}));

const { ExitIntent } = await import('@/components/marketing/exit-intent');

const OFFER = {
  id: 'offer-pricing-7',
  headline: 'Before you go: two months free',
  body: 'Plan the whole family in one place.',
  cta_label: 'Claim two free months',
  cta_href: '/signup?offer=pricing-7',
  trigger: { mode: 'mouseleave' as const, delayMs: 0, scrollPercent: 60 },
};

let storage: Map<string, string>;
let resolveBodies: Record<string, unknown>[];
let tracked: { id: string; kind: string; keepalive: unknown }[];
let listeners: Map<string, Set<(event: unknown) => void>>;
let answer: { offer: unknown };

function target() {
  return {
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: (event: unknown) => void) => { listeners.get(type)?.delete(fn); },
  };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.dialog.length = 0;
  h.scrollLock.length = 0;
  storage = new Map();
  resolveBodies = [];
  tracked = [];
  listeners = new Map();
  answer = { offer: OFFER };
  vi.stubGlobal('window', {
    location: { search: '?utm_source=newsletter&utm_medium=email&utm_campaign=winter', pathname: '/pricing' },
    innerHeight: 800,
    ...target(),
  });
  vi.stubGlobal('document', { documentElement: { scrollTop: 0, scrollHeight: 4000 }, ...target() });
  vi.stubGlobal('navigator', { userAgent: 'fixture', globalPrivacyControl: false });
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, String(value)); },
    removeItem: (key: string) => { storage.delete(key); },
  });
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    if (url === '/api/exit-intent/track') {
      tracked.push({ id: String(body.id), kind: String(body.kind), keepalive: init.keepalive });
      return Promise.resolve(new Response('{}'));
    }
    expect(url).toBe('/api/exit-intent/resolve');
    resolveBodies.push(body);
    return Promise.resolve(new Response(JSON.stringify(answer)));
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const page = () => render(h.hooks, createElement(ExitIntent));

async function flush() {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Load the page, let the offer arrive, and leave through the top of the window. */
async function shownOffer() {
  expect(page()).toBeNull();
  await flush();
  expect(page()).toBeNull(); // armed, not yet shown
  const exits = [...(listeners.get('mouseout') ?? [])];
  expect(exits).toHaveLength(1);
  exits[0]({ clientY: 0, relatedTarget: null });
  await flush();
  const tree = page();
  expect(dialogOf(tree)).toBeDefined();
  return tree;
}

const dialogOf = (tree: ReturnType<typeof page>) => nodes(tree).find((node) => node.props.role === 'dialog');
const scrimOf = (tree: ReturnType<typeof page>) =>
  nodes(tree).find((node) => node.type === 'div' && node.props['aria-hidden'] === true && typeof node.props.onClick === 'function');

describe('the exit-intent offer', () => {
  it('CONTROL-DA4FE7535EC0 shows once as a named modal dialog on leaving through the top, counting one impression', async () => {
    const tree = await shownOffer();
    expect(resolveBodies).toEqual([{ path: '/pricing', source: 'newsletter', medium: 'email', campaign: 'winter' }]);

    const dialog = dialogOf(tree)!;
    expect(dialog.props['aria-modal']).toBe('true');
    const heading = nodes(dialog).find((node) => node.type === 'h2')!;
    expect(dialog.props['aria-labelledby']).toBe(heading.props.id);
    expect(text(heading)).toBe('Before you go: two months free');
    expect(text(dialog)).toContain('Plan the whole family in one place.');
    // The dialog has no click handler of its own and is not inside the scrim,
    // so a click on its content cannot reach the dismissal.
    expect(dialog.props.onClick).toBeUndefined();
    const scrim = scrimOf(tree)!;
    expect(nodes(scrim)).toEqual([scrim]);
    expect(nodes(scrim).includes(dialog)).toBe(false);

    expect(tracked).toEqual([{ id: 'offer-pricing-7', kind: 'impression', keepalive: true }]);
    expect(Number(storage.get('bubaly-ei-seen'))).toBeGreaterThan(0);
    expect(h.dialog.at(-1)!.active).toBe(true);
    expect(h.scrollLock.at(-1)).toBe(true);

    // A second exit gesture neither shows it again nor counts it again.
    for (const fn of [...(listeners.get('mouseout') ?? [])]) fn({ clientY: 0, relatedTarget: null });
    await flush();
    expect(tracked).toHaveLength(1);
  });

  it('CONTROL-DC7BB45BD812 a click on the scrim behind the offer dismisses it', async () => {
    const tree = await shownOffer();
    const scrim = scrimOf(tree)!;
    expect(scrim.props.className).toContain('bg-black/50');
    await click(scrim);
    expect(page()).toBeNull();
    expect(h.dialog.at(-1)!.active).toBe(false);
    expect(h.scrollLock.at(-1)).toBe(false);
    expect(tracked.map((entry) => entry.kind)).toEqual(['impression']);
  });

  it('CONTROL-56ACF45AF388 the close button is named Close and dismisses the offer without counting a conversion', async () => {
    const tree = await shownOffer();
    const close = byName(tree, 'Close', 'button');
    expect(nodes(dialogOf(tree)!).includes(close)).toBe(true);
    await click(close);
    expect(page()).toBeNull();
    expect(tracked.map((entry) => entry.kind)).toEqual(['impression']);
  });

  it('Escape (the dialog behaviour onClose) dismisses the offer', async () => {
    await shownOffer();
    const { options } = h.dialog.at(-1)!;
    expect(options.lockScroll).toBe(false);
    options.onClose!();
    expect(page()).toBeNull();
    expect(h.dialog.at(-1)!.active).toBe(false);
  });

  it('CONTROL-80486B058F29 the call-to-action link goes to the offer and counts one conversion for it', async () => {
    const tree = await shownOffer();
    const cta: Node = byName(tree, 'Claim two free months', 'a');
    expect(cta.props.href).toBe('/signup?offer=pricing-7');
    expect(nodes(dialogOf(tree)!).includes(cta)).toBe(true);
    await click(cta);
    expect(tracked).toEqual([
      { id: 'offer-pricing-7', kind: 'impression', keepalive: true },
      { id: 'offer-pricing-7', kind: 'conversion', keepalive: true },
    ]);
  });

  it('CONTROL-80486B058F29 a call-to-action without its own label falls back to the translated free-trial text', async () => {
    answer = { offer: { ...OFFER, cta_label: null } };
    const tree = await shownOffer();
    const cta = byName(tree, 'Start your free trial', 'a');
    expect(cta.props.href).toBe('/signup?offer=pricing-7');
  });
});
