// components/moments/moment-organizer.tsx — the "Right now" band at the top of
// the Moments page (app/(app)/dashboard/moments/page.tsx). Each card is a life
// moment the family is in, with links to the capabilities it pulls together,
// and an X that keeps the moment quiet for the rest of the day
// (dismissMomentAction). The dismissal hides the card at once; a refused
// dismissal brings it back and says why.
//
// The REAL MomentOrganizer, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the server action, the router, the
// toast, the locale provider and next/link (a plain anchor).
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { MOMENT_DEFS } from '@/lib/moments/organizer';
import { allByName, byName, click, has, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

// `useTransition` as React runs an async action: pending until the action's
// promise settles (the shared harness's version is never pending, and every
// dismiss button is disabled while `pending`).
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [running, setRunning] = react.useState(0);
      return [running > 0, (action: () => unknown) => {
        setRunning((n: number) => n + 1);
        void (async () => action())().finally(() => setRunning((n: number) => n - 1));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
const action = vi.hoisted(() => ({ dismissMomentAction: vi.fn(), engageMomentAction: vi.fn() }));
vi.mock('@/app/(app)/dashboard/moments/actions', () => action);

const { MomentOrganizer } = await import('@/components/moments/moment-organizer');
type Moment = Parameters<typeof MomentOrganizer>[0]['moments'][number];

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

// The page maps the lib's live moments straight onto these props.
const moment = (key: 'bedtime' | 'dinner', reason: string): Moment => {
  const def = MOMENT_DEFS[key];
  return { key: def.key, label: def.label, blurb: def.blurb, reason, capabilities: def.capabilities };
};
const BEDTIME = moment('bedtime', 'Lights out in 40 minutes');
const DINNER = moment('dinner', 'Dinner is at 18:30');
const MOMENTS = [BEDTIME, DINNER];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const screen = (moments: Moment[] = MOMENTS) => render(h.hooks, createElement(MomentOrganizer, { moments }));
const dismissOf = (tree: ReactNode, label: string) => byName(tree, t('itemAction.dismiss', { name: label }), 'button');

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  router.refresh.mockReset();
  action.dismissMomentAction.mockReset();
  action.engageMomentAction.mockReset();
});

describe('the Moments "Right now" band', () => {
  it('CONTROL-F8EC0212971E the X dismisses that moment for the day: it hides at once, every X waits while the server works, then the page refreshes', async () => {
    const tree = screen();
    expect(text(tree)).toContain(t('momentOrganizer.rightNow'));
    expect(has(tree, 'Bedtime')).toBe(true);
    expect(has(tree, 'Lights out in 40 minutes')).toBe(true);

    // One named X per card, each a plain button (not a form submit).
    const xs = nodes(tree).filter((node) => node.type === 'button');
    expect(xs).toHaveLength(2);
    const dismissBedtime = dismissOf(tree, 'Bedtime');
    expect(dismissBedtime.props['aria-label']).toBe('Dismiss Bedtime');
    expect(dismissBedtime.props.type).toBe('button');
    expect(dismissBedtime.props.disabled).toBe(false);
    expect(xs).toContain(dismissBedtime);

    const server = deferred<{ ok: boolean; error?: string }>();
    action.dismissMomentAction.mockReturnValueOnce(server.promise);
    await click(dismissBedtime);
    expect(action.dismissMomentAction).toHaveBeenCalledTimes(1);
    expect(action.dismissMomentAction).toHaveBeenCalledWith('bedtime');

    // Optimistic: Bedtime is gone, Dinner stays, and its X waits.
    const waiting = screen();
    expect(has(waiting, 'Bedtime')).toBe(false);
    expect(has(waiting, 'Dinner')).toBe(true);
    expect(allByName(waiting, 'Dismiss Bedtime')).toHaveLength(0);
    expect(dismissOf(waiting, 'Dinner').props.disabled).toBe(true);
    expect(router.refresh).not.toHaveBeenCalled();

    server.resolve({ ok: true });
    await settle();
    const done = screen();
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(has(done, 'Bedtime')).toBe(false);
    expect(dismissOf(done, 'Dinner').props.disabled).toBe(false);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-F8EC0212971E a refused dismissal brings the card back and shows the server\'s reason', async () => {
    const tree = screen();
    action.dismissMomentAction.mockResolvedValueOnce({ ok: false, error: 'You are offline' });
    await click(dismissOf(tree, 'Dinner'));
    expect(action.dismissMomentAction).toHaveBeenCalledWith('dinner');

    const after = screen();
    expect(has(after, 'Dinner')).toBe(true);
    expect(has(after, 'Dinner is at 18:30')).toBe(true);
    expect(dismissOf(after, 'Dinner').props.disabled).toBe(false);
    expect(h.toasts.error).toEqual(['You are offline']);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-F8EC0212971E dismissing the only moment removes the whole band', async () => {
    const tree = screen([DINNER]);
    action.dismissMomentAction.mockResolvedValueOnce({ ok: true });
    await click(dismissOf(tree, 'Dinner'));
    expect(screen([DINNER])).toBeNull();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-14665134142E each capability is a link, named by its label, to its page', () => {
    const tree = screen();
    const links = nodes(tree).filter((node) => node.type === 'a');
    const expected = [...BEDTIME.capabilities, ...DINNER.capabilities];
    expect(links).toHaveLength(expected.length);
    expect(links.map((link) => [text(link).trim(), link.props.href])).toEqual(expected.map((c) => [c.label, c.href]));
    const grocery = byName(tree, 'Grocery list', 'a');
    expect(grocery.props.href).toBe('/dashboard/grocery');
    // Bedtime's two calendar capabilities are both on screen, each named.
    expect(byName(tree, 'Routines', 'a').props.href).toBe('/dashboard/calendar');
    expect(byName(tree, 'Tomorrow’s plan', 'a').props.href).toBe('/dashboard/calendar');
  });

  it('CONTROL-14665134142E two capabilities that open the same page still get distinct React keys', () => {
    // Bedtime's "Routines" and "Tomorrow's plan" both open /dashboard/calendar.
    // Keyed by href alone, React sees two siblings with one key, which it warns
    // about and may drop or duplicate one of on the next render.
    resetHookSlots(h.hooks);
    const raw = MomentOrganizer({ moments: [BEDTIME] }) as ReactElement;
    const all = (node: ReactNode): ReactElement<Record<string, unknown>>[] => {
      if (Array.isArray(node)) return node.flatMap(all);
      if (!isValidElement<Record<string, unknown>>(node)) return [];
      return [node, ...all(node.props.children as ReactNode)];
    };
    const linkEls = all(raw).filter((el) => typeof el.props.href === 'string');
    expect(linkEls).toHaveLength(BEDTIME.capabilities.length);
    const keys = linkEls.map((el) => el.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
