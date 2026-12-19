// components/app/section-error.tsx — the error boundary each authenticated
// section re-exports from its own error.tsx, so a failing page degrades to an
// inline card inside the section's AppFrame instead of unmounting the shell.
// It has two controls on the ordinary error card: "Try again" (the boundary's
// own reset) and a "Go home" link to the dashboard. A refused server action
// (a digest from lib/actions/refusal.ts) swaps the card for one that says what
// to change, with a single "Back to the form" button that is also reset().
// Nothing here writes, so there is no role to refuse.
//
// The real SectionError, rendered with tests/helpers/module-harness.tsx.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const reload = vi.hoisted(() => ({ fn: (() => {}) as (error: unknown) => void }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
// The chunk-failure reload touches window.location: a network/browser boundary.
vi.mock('@/lib/utils/stale-bundle-reload', () => ({ reloadOnceForChunkFailure: (error: unknown) => reload.fn(error) }));

const { SectionError } = await import('@/components/app/section-error');
const { default: DashboardError } = await import('@/app/(app)/dashboard/error');

const failure = Object.assign(new Error('boom'), { digest: 'digest-4711' });
const logged = vi.spyOn(console, 'error');
const reloaded = vi.fn();

function card(reset: () => void, error: Error & { digest?: string } = failure) {
  return render(h.hooks, createElement(SectionError, { error, reset }));
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  logged.mockReset().mockImplementation(() => {});
  reloaded.mockReset();
  reload.fn = reloaded;
});
afterEach(() => { logged.mockReset(); });

describe('the section error card', () => {
  it('is the boundary a section mounts, and says the page hit a snag with the reference', () => {
    expect(DashboardError).toBe(SectionError);
    const tree = card(() => {});
    expect(text(tree)).toContain('This page hit a snag');
    expect(text(tree)).toContain('Something went wrong loading this section.');
    expect(text(tree)).toContain('digest-4711');
    expect(logged).toHaveBeenCalledWith('[Bubaly] section error:', failure);
    expect(reloaded).toHaveBeenCalledWith(failure);
  });

  it('CONTROL-AD3D49755654 the Try again button is named and calls the boundary reset once', async () => {
    const reset = vi.fn();
    const tree = card(reset);
    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const retry = byName(tree, 'Try again', 'button');
    expect(retry).toBe(buttons[0]);
    expect(retry.props.type).toBe('button');
    expect(retry.props.disabled).toBe(false);

    expect(reset).not.toHaveBeenCalled();
    await click(retry);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-8CE8288BDB47 the Go home link is one named link to the dashboard route, not a button inside a link', () => {
    const tree = card(() => {});
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    const home = byName(tree, 'Go home', 'a');
    expect(home).toBe(links[0]);
    expect(home.props.href).toBe('/dashboard');
    expect(existsSync('app/(app)/dashboard/page.tsx')).toBe(true);
    expect(nodes(home).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(allByName(tree, 'Go home')).toHaveLength(1);
  });

  it('a refused action says what to change, and its Back to the form button resets once', async () => {
    const reset = vi.fn();
    const refused = Object.assign(new Error('taken'), { digest: 'ACTION_REFUSED:duplicate' });
    const tree = card(reset, refused);
    const alert = nodes(tree).find((node) => node.props.role === 'alert');
    expect(alert).toBeDefined();
    expect(text(tree)).toContain('That wasn’t saved');
    expect(text(tree)).toContain('Something with that name or address already exists.');
    expect(text(tree)).not.toContain('This page hit a snag');
    expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(0);
    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const back = byName(tree, 'Back to the form', 'button');
    expect(back).toBe(buttons[0]);
    await click(back);
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
