// components/referrals/referral-home-card.tsx — the "Know another family?"
// card the Home page shows once the household has invited someone. It has two
// links into /referrals (a filled button from the sm breakpoint up, a plain
// text link below it) and a Dismiss button that saves the dismissal on the
// user's own preferences row and hides the card only when that save came back.
//
// The REAL ReferralHomeCard, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the server action, the toast, next/link,
// the locale provider (the real en-US catalogue) and React's hooks (slots).
// useTransition is modelled the way React 19 runs an async action: pending
// from the click until the action settles, and a rejection that escapes the
// action goes to the nearest error boundary (recorded in `boundary`), which on
// Home replaces the whole page.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { ArrowRight, Gift, X } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  dismissReferralHomeCardAction: vi.fn<() => Promise<{ ok: true } | { ok: false; reason: string }>>(),
}));
const boundary = vi.hoisted(() => [] as unknown[]);

vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [pending, setPending] = react.useState(false);
      return [pending, (run: () => unknown) => {
        setPending(true);
        void Promise.resolve()
          .then(run)
          .catch((cause: unknown) => { boundary.push(cause); })
          .finally(() => setPending(false));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/app/(app)/referrals/actions', () => actions);

const { ReferralHomeCard } = await import('@/components/referrals/referral-home-card');

const card = () => render(h.hooks, createElement(ReferralHomeCard, { give: '€10', get: '€15' }));
const section = (tree: ReturnType<typeof card>) => nodes(tree).find((node) => node.props['data-testid'] === 'referral-home-card');
const dismissButton = (tree: ReturnType<typeof card>) => byName(tree, 'Dismiss', 'button');
const classes = (node: Node) => String(node.props.className).split(/\s+/);

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  boundary.length = 0;
  actions.dismissReferralHomeCardAction.mockReset();
});

describe('the Home referral card', () => {
  it('is a region named for its prompt that shows the configured give and get amounts', () => {
    const tree = card();
    const region = section(tree);
    expect(region?.type).toBe('section');
    expect(region?.props['aria-label']).toBe('Know another family?');
    expect(text(tree)).toContain('Give €10, get €15 when a family you invite upgrades.');
    // The gift badge and the arrow are decoration, not controls.
    expect(nodes(tree).filter((node) => node.type === Gift)).toHaveLength(1);
    expect(nodes(tree).filter((node) => node.type === ArrowRight)).toHaveLength(1);
  });

  it('CONTROL-C95EE8094CC4 the wide-screen Get your link button opens the referrals page', () => {
    const tree = card();
    const links = allByName(tree, 'Get your link', 'a');
    expect(links).toHaveLength(2);
    const wide = links.filter((link) => classes(link).includes('sm:inline-flex'));
    expect(wide).toHaveLength(1);
    const [link] = wide;
    // Hidden on a phone, the filled button from the sm breakpoint up.
    expect(classes(link)).toContain('hidden');
    expect(classes(link)).not.toContain('sm:hidden');
    expect(link.props.href).toBe('/referrals');
    expect(nodes(link).some((node) => node.type === ArrowRight)).toBe(true);
    expect(existsSync('app/(app)/referrals/page.tsx')).toBe(true);
  });

  it('CONTROL-CDC6FAA1E9DE the phone Get your link text link opens the referrals page', () => {
    const tree = card();
    const narrow = allByName(tree, 'Get your link', 'a').filter((link) => classes(link).includes('sm:hidden'));
    expect(narrow).toHaveLength(1);
    const [link] = narrow;
    // Shown below the sm breakpoint, where the filled button is hidden.
    expect(classes(link)).not.toContain('hidden');
    expect(link.props.href).toBe('/referrals');
    expect(text(link).trim()).toBe('Get your link');
    expect(existsSync('app/(app)/referrals/page.tsx')).toBe(true);
  });

  it('CONTROL-2E6757ADB1BF the Dismiss button saves the dismissal, is disabled while it saves, and hides the card once saved', async () => {
    let answer!: (value: { ok: true }) => void;
    actions.dismissReferralHomeCardAction.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    let tree = card();
    const button = dismissButton(tree);
    expect(button.props.type).toBe('button');
    expect(button.props['aria-label']).toBe('Dismiss');
    expect(nodes(button).some((node) => node.type === X)).toBe(true);
    expect(button.props.disabled).toBe(false);

    await click(button);
    expect(actions.dismissReferralHomeCardAction).toHaveBeenCalledTimes(1);
    expect(actions.dismissReferralHomeCardAction).toHaveBeenCalledWith();
    tree = card();
    // Still on screen while the save is in flight, and not clickable twice.
    expect(section(tree)).toBeDefined();
    expect(dismissButton(tree).props.disabled).toBe(true);

    answer({ ok: true });
    await settle();
    await settle();
    expect(card()).toBeNull();
    expect(h.toasts.error).toEqual([]);
    expect(boundary).toEqual([]);
  });

  it('CONTROL-2E6757ADB1BF a refused dismissal keeps the card, says why, and lets the user try again', async () => {
    actions.dismissReferralHomeCardAction.mockResolvedValue({ ok: false, reason: 'Could not save your preference. Try again.' });
    await click(dismissButton(card()));
    await settle();
    const tree = card();
    expect(section(tree)).toBeDefined();
    expect(h.toasts.error).toEqual(['Could not save your preference. Try again.']);
    expect(dismissButton(tree).props.disabled).toBe(false);
    expect(boundary).toEqual([]);
  });

  it('CONTROL-2E6757ADB1BF a dismissal whose request fails outright keeps Home on screen and says it could not save', async () => {
    const failure = new TypeError('Failed to fetch');
    actions.dismissReferralHomeCardAction.mockRejectedValue(failure);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await click(dismissButton(card()));
    await settle();
    expect(logged).toHaveBeenCalledWith('[referrals/home-card] dismiss failed', failure);
    logged.mockRestore();
    // Not thrown to the error boundary, which would replace the whole Home page.
    expect(boundary).toEqual([]);
    const tree = card();
    expect(section(tree)).toBeDefined();
    expect(h.toasts.error).toEqual(['Could not save your preference. Try again.']);
    expect(dismissButton(tree).props.disabled).toBe(false);
  });
});
