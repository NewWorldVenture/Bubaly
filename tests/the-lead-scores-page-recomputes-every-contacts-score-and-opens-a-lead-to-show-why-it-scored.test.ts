// app/(app)/admin/marketing/lead-scores/lead-scores-client.tsx — the two
// client pieces of the admin Lead scores page: the Recompute button in the
// header, which reruns every contact's score through the server action and
// says how many it scored, and each ranked lead's row, which opens to show the
// factors its score is the sum of.
//
// The real RecomputeButton and LeadRow, rendered with
// tests/helpers/module-harness.tsx. Only the server action (a module boundary)
// is mocked. The action itself guards the role (requireMarketingAdmin), so the
// button takes none.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { ContactScoreFactor } from '@/lib/marketing/contact-score';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

// `useTransition` as React runs an async action: pending until the action's
// promise settles. The shared harness's version is never pending, and the
// button is disabled and relabelled on `pending`.
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [running, setRunning] = react.useState(0);
      return [running > 0, (action: () => unknown) => {
        setRunning((n: number) => n + 1);
        void Promise.resolve().then(action).finally(() => setRunning((n: number) => n - 1));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));

const recompute = vi.hoisted(() => ({ fn: (() => Promise.resolve({ scored: 0 })) as () => Promise<{ scored: number }>, calls: [] as unknown[][] }));
vi.mock('@/app/(app)/admin/marketing/lead-scores/actions', () => ({
  recomputeLeadScoresAction: (...args: unknown[]) => { recompute.calls.push(args); return recompute.fn(); },
}));

const { RecomputeButton, LeadRow } = await import('@/app/(app)/admin/marketing/lead-scores/lead-scores-client');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const button = () => render(h.hooks, createElement(RecomputeButton));
const buttonsIn = (tree: ReturnType<typeof render>) => nodes(tree).filter((node) => node.type === 'button');

const FACTORS: ContactScoreFactor[] = [
  { key: 'opened', label: 'Opened 3 emails', points: 15 },
  { key: 'visited', label: 'Visited the pricing page', points: 22 },
];

type RowProps = Parameters<typeof LeadRow>[0];
const ROW: RowProps = {
  name: 'Grace Hopper', email: 'grace@example.test', lifecycle: 'lead', score: 37,
  band: 'warm', bandLabel: 'Warm', bandTint: 'text-amber-300 bg-amber-500/15', factors: FACTORS,
};
const row = (props: Partial<RowProps> = {}) => render(h.hooks, createElement(LeadRow, { ...ROW, ...props }));

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  recompute.calls = [];
  recompute.fn = () => Promise.resolve({ scored: 0 });
});

describe('the Recompute button', () => {
  it('CONTROL-F0856AEEBC8B Recompute reruns every score through the action, is disabled and spinning while it runs, and toasts how many it scored', async () => {
    const pendingRun = deferred<{ scored: number }>();
    recompute.fn = () => pendingRun.promise;

    let tree = button();
    const buttons = buttonsIn(tree);
    expect(buttons).toHaveLength(1);
    const recomputeButton = byName(tree, 'Recompute', 'button');
    expect(recomputeButton).toBe(buttons[0]);
    expect(recomputeButton.props.disabled).toBe(false);
    const icon = nodes(recomputeButton).find((node) => typeof node.type !== 'string');
    expect(String(icon?.props.className)).not.toContain('animate-spin');
    expect(recompute.calls).toHaveLength(0);

    await click(recomputeButton);
    expect(recompute.calls).toEqual([[]]);

    // While the action runs: disabled, relabelled and spinning, so a second
    // tap cannot start a second recompute.
    tree = button();
    const running = buttonsIn(tree)[0];
    expect(text(running).trim()).toBe('Recomputing…');
    expect(running.props.disabled).toBe(true);
    const spinning = nodes(running).find((node) => typeof node.type !== 'string');
    expect(String(spinning?.props.className)).toContain('animate-spin');
    expect(h.toasts.success).toEqual([]);

    pendingRun.resolve({ scored: 42 });
    await settle();
    await settle();
    tree = button();
    expect(h.toasts.success).toEqual(['Recomputed 42 lead scores']);
    expect(h.toasts.error).toEqual([]);
    const after = byName(tree, 'Recompute', 'button');
    expect(after.props.disabled).toBe(false);
  });

  it('CONTROL-F0856AEEBC8B Recompute that scored one contact says so in the singular', async () => {
    recompute.fn = () => Promise.resolve({ scored: 1 });
    await click(byName(button(), 'Recompute', 'button'));
    await settle();
    expect(recompute.calls).toEqual([[]]);
    expect(h.toasts.success).toEqual(['Recomputed 1 lead score']);
  });

  it('CONTROL-F0856AEEBC8B Recompute that the action refuses shows an error toast and gives the button back', async () => {
    recompute.fn = () => Promise.reject(new Error('You do not have permission to manage marketing settings.'));
    await click(byName(button(), 'Recompute', 'button'));
    await settle();
    expect(recompute.calls).toEqual([[]]);
    expect(h.toasts.error).toEqual(['Could not recompute scores']);
    expect(h.toasts.success).toEqual([]);
    const tree = button();
    const again = byName(tree, 'Recompute', 'button');
    expect(again.props.disabled).toBe(false);
  });
});

describe('a lead row', () => {
  it('CONTROL-B2B513F6D461 the lead row button opens the score breakdown with each factor and its points, and closes it again', async () => {
    let tree = row();
    const buttons = buttonsIn(tree);
    expect(buttons).toHaveLength(1);
    const toggle = byName(tree, /^37Grace HopperWarmgrace@example\.test · lead/, 'button');
    expect(toggle).toBe(buttons[0]);
    // Closed: the score, name, band and contact line, and no breakdown.
    expect(text(tree)).not.toContain('Opened 3 emails');
    expect(text(tree)).not.toContain('The score is the sum of these factors, capped at 100.');
    const chevron = () => nodes(buttonsIn(tree)[0]).filter((node) => typeof node.type !== 'string').at(-1);
    expect(String(chevron()?.props.className)).not.toContain('rotate-180');

    await click(toggle);
    tree = row();
    const shown = text(tree);
    expect(shown).toContain('Opened 3 emails');
    expect(shown).toContain('+15');
    expect(shown).toContain('Visited the pricing page');
    expect(shown).toContain('+22');
    expect(shown).toContain('The score is the sum of these factors, capped at 100.');
    const bar = nodes(tree).find((node) => (node.props.style as { width?: string } | undefined)?.width !== undefined);
    expect((bar?.props.style as { width: string }).width).toBe('37%');
    expect(String(chevron()?.props.className)).toContain('rotate-180');

    await click(buttonsIn(tree)[0]);
    tree = row();
    expect(text(tree)).not.toContain('Opened 3 emails');
    expect(text(tree)).not.toContain('The score is the sum of these factors, capped at 100.');
    expect(String(chevron()?.props.className)).not.toContain('rotate-180');
  });

  it('CONTROL-B2B513F6D461 the lead row button opens a contact with no signals to say it scores 0', async () => {
    let tree = row({ name: 'Alan Turing', email: null, score: 0, band: 'cold', bandLabel: 'Cold', factors: [] });
    expect(text(tree)).toContain('Alan Turing');
    await click(buttonsIn(tree)[0]);
    tree = row({ name: 'Alan Turing', email: null, score: 0, band: 'cold', bandLabel: 'Cold', factors: [] });
    expect(text(tree)).toContain('No positive signals yet — this contact scores 0.');
    expect(text(tree)).not.toContain('Opened 3 emails');
  });
});
