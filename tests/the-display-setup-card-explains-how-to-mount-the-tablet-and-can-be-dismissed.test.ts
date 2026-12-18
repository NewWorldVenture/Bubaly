// components/display/setup-card.tsx — the first-run "Set up this tablet" card
// on the kitchen display. It has three controls: the corner X (dismiss), the
// "Open the setup guide" link and the "Got it" button. Both dismiss controls
// call the card's onDismiss prop (DisplayGrid's dismissSetup, which writes the
// flag and hides the card) and are disabled, with the X showing a spinner,
// while that write is pending.
//
// The real DisplaySetupCard, rendered with tests/helpers/module-harness.tsx.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { Loader2, X } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, has, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { DisplaySetupCard, DISPLAY_REFRESH_SECONDS } = await import('@/components/display/setup-card');

type Props = Parameters<typeof DisplaySetupCard>[0];

function card(props: Partial<Props> = {}) {
  return render(h.hooks, createElement(DisplaySetupCard, { wakeLock: 'active', onDismiss: () => {}, ...props }));
}

const buttons = (tree: ReturnType<typeof card>) => nodes(tree).filter((node) => node.type === 'button');

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the display setup card', () => {
  it('is a labelled region with the setup steps and the refresh interval', () => {
    const tree = card();
    const region = nodes(tree).find((node) => node.type === 'section');
    expect(region?.props['aria-label']).toBe('Set up this tablet');
    expect(has(tree, 'Add Bubaly to the home screen so it opens without browser bars.')).toBe(true);
    expect(has(tree, `This screen refreshes itself every ${DISPLAY_REFRESH_SECONDS} seconds`)).toBe(true);
    expect(nodes(tree).filter((node) => node.type === 'li')).toHaveLength(4);
  });

  it('reports the measured wake-lock state, not a promise', () => {
    expect(has(card({ wakeLock: 'active' }), 'Keeping this screen awake.')).toBe(true);
    resetHookSlots(h.hooks);
    const blocked = card({ wakeLock: 'blocked' });
    expect(has(blocked, 'The browser would not keep the screen awake')).toBe(true);
    expect(has(blocked, 'Keeping this screen awake.')).toBe(false);
    resetHookSlots(h.hooks);
    expect(has(card({ wakeLock: 'unsupported' }), 'This browser has no screen lock')).toBe(true);
    resetHookSlots(h.hooks);
    expect(has(card({ wakeLock: 'idle' as Props['wakeLock'] }), 'Asking the browser to keep this screen awake')).toBe(true);
  });

  it('CONTROL-369800E6C847 the corner X is a named button that dismisses the card once', async () => {
    const onDismiss = vi.fn();
    const tree = card({ onDismiss });
    const dismiss = byName(tree, 'Hide this card', 'button');
    expect(dismiss).toBe(buttons(tree)[0]);
    expect(dismiss.props.type).toBe('button');
    expect(dismiss.props.disabled).toBe(false);
    // The X glyph is decorative: the name comes from aria-label.
    const icon = nodes(dismiss.props.children as never).find((node) => node.type === X);
    expect(icon?.props['aria-hidden']).toBe(true);

    expect(onDismiss).not.toHaveBeenCalled();
    await click(dismiss);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-369800E6C847 CONTROL-794141EA9A88 while the dismissal is saving both dismiss controls are disabled and the X spins', () => {
    const tree = card({ dismissing: true });
    const dismiss = byName(tree, 'Hide this card', 'button');
    const gotIt = byName(tree, 'Got it', 'button');
    expect(dismiss.props.disabled).toBe(true);
    expect(gotIt.props.disabled).toBe(true);
    const inner = nodes(dismiss.props.children as never);
    expect(inner.some((node) => node.type === Loader2)).toBe(true);
    expect(inner.some((node) => node.type === X)).toBe(false);
  });

  it('CONTROL-FB935CF713D9 Open the setup guide is one named link to the existing setup page', () => {
    const tree = card();
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    const guide = byName(tree, 'Open the setup guide', 'a');
    expect(guide).toBe(links[0]);
    expect(guide.props.href).toBe('/display/setup');
    expect(existsSync('app/(app)/display/setup/page.tsx')).toBe(true);
    // Not a button nested inside the link.
    expect(nodes(guide.props.children as never).some((node) => node.type === 'button')).toBe(false);
  });

  it('CONTROL-794141EA9A88 Got it is a named button that dismisses the card once', async () => {
    const onDismiss = vi.fn();
    const tree = card({ onDismiss });
    expect(buttons(tree)).toHaveLength(2);
    const gotIt = byName(tree, 'Got it', 'button');
    expect(gotIt).toBe(buttons(tree)[1]);
    expect(gotIt.props.type).toBe('button');
    expect(gotIt.props.disabled).toBe(false);
    expect(text(gotIt)).toBe('Got it');

    await click(gotIt);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
