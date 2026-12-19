// components/services/service-tooltip.tsx — the hover/focus card behind every
// entry of the "All Services" catalog (components/app/free-tier-sidebar.tsx),
// and the hook that feeds it its text.
//
// The wrapper div is the audited control: it takes no role and writes nothing,
// so there is no permission to refuse — it shows the same card to whoever
// points at, or tabs to, the entry it wraps.
//
// The real ServiceTooltip and useServiceDescriptions, rendered with
// tests/helpers/module-harness.tsx. Mocked: React's hooks (slots), react-dom's
// createPortal (there is no DOM to portal into, so the portal becomes a
// <portal> element that records its container) and the network (`fetch`).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { SERVICE_DESCRIPTIONS } from '@/lib/services/descriptions';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('react-dom', async (original) => {
  const react = await import('react');
  return {
    ...(await original<object>()),
    createPortal: (children: ReactNode, container: unknown) => react.createElement('portal', { container }, children),
  };
});

type TooltipModule = typeof import('@/components/services/service-tooltip');
/** A fresh copy of the module, so its page-lifetime overrides cache starts empty. */
async function load(): Promise<TooltipModule> {
  vi.resetModules();
  return import('@/components/services/service-tooltip');
}

const LABEL = 'Meal planner';
const DESCRIPTION = 'Plan the week of dinners and send the ingredients to the grocery list.';
const body = { nodeName: 'BODY' };
const logged = vi.spyOn(console, 'error');

type Rect = { top: number; bottom: number; left: number; width: number };
const MID_SCREEN: Rect = { top: 400, bottom: 440, left: 100, width: 200 };

/** Mount the tooltip around a real button, with the wrapper's ref attached as a mount would. */
async function mounted(rect: Rect, description = DESCRIPTION) {
  const { ServiceTooltip } = await load();
  // `children` is a required prop, handed over as createElement's third argument.
  const props = { label: LABEL, description } as Parameters<TooltipModule['ServiceTooltip']>[0];
  const element = createElement(ServiceTooltip, props, createElement('button', { type: 'button' }, 'Open meal planner'));
  const draw = () => render(h.hooks, element);
  const wrapper = () => nodes(draw()).filter((node) => node.type === 'div')[0];
  (wrapper().props.ref as { current: unknown }).current = { getBoundingClientRect: () => rect };
  return { draw, wrapper };
}

const fire = (node: Node, event: 'onMouseEnter' | 'onMouseLeave' | 'onFocusCapture' | 'onBlurCapture') => {
  (node.props[event] as () => void)();
};
const tooltips = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'tooltip');
const style = (node: Node) => node.props.style as { position: string; left: number; top: number; transform: string };

beforeEach(() => {
  resetHookSlots(h.hooks);
  vi.stubGlobal('document', { body });
  vi.stubGlobal('window', { innerWidth: 1024 });
  logged.mockReset().mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  logged.mockReset();
});

describe('the service tooltip', () => {
  it('CONTROL-69CB32793DC1 pointing at the wrapped entry shows its name and description in a tooltip above it, and moving away hides it', async () => {
    const { draw, wrapper } = await mounted(MID_SCREEN);
    // At rest: the wrapped control is there, the card is not.
    expect(text(draw())).toBe('Open meal planner');
    expect(tooltips(draw())).toHaveLength(0);

    fire(wrapper(), 'onMouseEnter');
    const shown = draw();
    expect(tooltips(shown)).toHaveLength(1);
    const card = tooltips(shown)[0];
    const lines = nodes(card).filter((node) => node.type === 'p').map(text);
    expect(lines).toEqual([LABEL, DESCRIPTION]);
    // Portalled to <body>, so the catalog's scroll container cannot clip it.
    const portal = nodes(shown).filter((node) => node.type === 'portal');
    expect(portal).toHaveLength(1);
    expect(portal[0].props.container).toBe(body);
    expect(nodes(portal[0])).toContain(card);
    // Centred over the entry, its bottom edge 8px above the entry's top.
    expect(style(card)).toMatchObject({ position: 'fixed', left: 200, top: 392, transform: 'translate(-50%, -100%)' });
    // The card never takes the pointer, so it cannot cause its own mouseleave.
    expect(String(card.props.className)).toContain('pointer-events-none');

    fire(wrapper(), 'onMouseLeave');
    expect(tooltips(draw())).toHaveLength(0);
    expect(text(draw())).toBe('Open meal planner');
  });

  it('tabbing to the wrapped entry shows the same tooltip and tabbing away hides it', async () => {
    const { draw, wrapper } = await mounted(MID_SCREEN);
    fire(wrapper(), 'onFocusCapture');
    expect(tooltips(draw())).toHaveLength(1);
    expect(text(tooltips(draw())[0])).toBe(LABEL + DESCRIPTION);
    fire(wrapper(), 'onBlurCapture');
    expect(tooltips(draw())).toHaveLength(0);
  });

  it('the wrapper adds no tab stop or role of its own in front of the entry it wraps', async () => {
    const { wrapper } = await mounted(MID_SCREEN);
    const div = wrapper();
    expect(div.props.role).toBeUndefined();
    expect(div.props.tabIndex).toBeUndefined();
    const buttons = nodes(div).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    expect(text(buttons[0])).toBe('Open meal planner');
  });

  it('an entry near the top of the screen gets its tooltip below it instead', async () => {
    const { draw, wrapper } = await mounted({ top: 100, bottom: 140, left: 100, width: 200 });
    fire(wrapper(), 'onMouseEnter');
    expect(style(tooltips(draw())[0])).toMatchObject({ left: 200, top: 148, transform: 'translate(-50%, 0)' });
  });

  it('the tooltip is kept on screen for an entry at the left edge and for one at the right edge', async () => {
    const left = await mounted({ ...MID_SCREEN, left: 0, width: 40 });
    fire(left.wrapper(), 'onMouseEnter');
    expect(style(tooltips(left.draw())[0]).left).toBe(160);

    resetHookSlots(h.hooks);
    const right = await mounted({ ...MID_SCREEN, left: 1000, width: 40 });
    fire(right.wrapper(), 'onMouseEnter');
    expect(style(tooltips(right.draw())[0]).left).toBe(1024 - 160);
  });

  it('an entry with no description shows no empty tooltip', async () => {
    const { draw, wrapper } = await mounted(MID_SCREEN, '');
    fire(wrapper(), 'onMouseEnter');
    expect(tooltips(draw())).toHaveLength(0);
    fire(wrapper(), 'onFocusCapture');
    expect(tooltips(draw())).toHaveLength(0);
  });
});

describe('the service descriptions the tooltip is fed', () => {
  const ROUTE = '/dashboard/calendar';
  const OVERRIDE = 'The calendar, as the super admin rewrote it.';
  const answer = (ok: boolean, overrides: Record<string, string>) =>
    ({ ok, json: async () => (ok ? { overrides } : { error: 'unavailable' }) });

  /** A consumer of the hook, as one catalog would be: it prints one route's description. */
  function consumer(mod: TooltipModule) {
    function Catalog() {
      return createElement('p', null, mod.useServiceDescriptions()[ROUTE]);
    }
    const element = createElement(Catalog);
    return () => text(render(h.hooks, element));
  }

  it('start as the built-in descriptions and take a super admin override once it is fetched', async () => {
    const fetched = vi.fn(async () => answer(true, { [ROUTE]: `  ${OVERRIDE}  `, '/dashboard/meals': '   ' }));
    vi.stubGlobal('fetch', fetched);
    const mod = await load();
    const read = consumer(mod);
    expect(SERVICE_DESCRIPTIONS[ROUTE]).toBeTruthy();
    expect(read()).toBe(SERVICE_DESCRIPTIONS[ROUTE]);
    expect(fetched).toHaveBeenCalledWith('/api/services/descriptions', { cache: 'no-store' });
    await settle();
    expect(read()).toBe(OVERRIDE);

    // A second catalog on the same page shares the answer: no second request.
    resetHookSlots(h.hooks);
    expect(consumer(mod)()).toBe(OVERRIDE);
    await settle();
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('keep the built-in descriptions when the overrides cannot be read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const read = consumer(await load());
    expect(read()).toBe(SERVICE_DESCRIPTIONS[ROUTE]);
    await settle();
    expect(read()).toBe(SERVICE_DESCRIPTIONS[ROUTE]);
  });

  it('a failed overrides read is tried again by the next catalog rather than remembered as "no overrides"', async () => {
    const fetched = vi.fn()
      .mockImplementationOnce(async () => answer(false, {}))
      .mockImplementationOnce(async () => { throw new Error('offline'); })
      .mockImplementation(async () => answer(true, { [ROUTE]: OVERRIDE }));
    vi.stubGlobal('fetch', fetched);
    const mod = await load();

    // The route answers 503 while the database is down.
    const first = consumer(mod);
    first();
    await settle();
    expect(first()).toBe(SERVICE_DESCRIPTIONS[ROUTE]);

    // The catalog is reopened while the network is down.
    resetHookSlots(h.hooks);
    const second = consumer(mod);
    second();
    await settle();
    expect(second()).toBe(SERVICE_DESCRIPTIONS[ROUTE]);

    // Reopened once more after the outage: the override is on screen.
    resetHookSlots(h.hooks);
    const third = consumer(mod);
    third();
    await settle();
    expect(fetched).toHaveBeenCalledTimes(3);
    expect(third()).toBe(OVERRIDE);
  });
});
