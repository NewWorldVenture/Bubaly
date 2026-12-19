// app/(app)/error.tsx — the error boundary inside the signed-in app shell.
// A page that throws renders this card in place of the page: the sidebar and
// nav stay, and the card offers two controls, "Try again" (the boundary's own
// reset) and a "Go home" link to the dashboard. Neither writes anything.
//
// The real AppError, rendered with tests/helpers/module-harness.tsx. The only
// boundary mocked is the stale-bundle reload, which would navigate the window.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const reload = vi.hoisted(() => vi.fn((_error: unknown) => false));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/lib/utils/stale-bundle-reload', () => ({ reloadOnceForChunkFailure: reload }));

const { default: AppError } = await import('@/app/(app)/error');

const failure = Object.assign(new Error('boom'), { digest: 'digest-456' });
const logged = vi.spyOn(console, 'error');

function page(reset: () => void, error: Error & { digest?: string } = failure) {
  return render(h.hooks, createElement(AppError, { error, reset }));
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  reload.mockClear();
  logged.mockReset().mockImplementation(() => {});
});
afterEach(() => { logged.mockReset(); });

describe('the in-app error card', () => {
  it('shows the snag heading, logs the error, offers a chunk reload and names the digest', () => {
    const tree = page(() => {});
    expect(text(tree)).toContain('This page hit a snag');
    expect(text(tree)).toContain('Something went wrong loading this section.');
    expect(logged).toHaveBeenCalledWith('[Bubaly] app route error:', failure);
    expect(reload).toHaveBeenCalledWith(failure);
    expect(text(tree)).toContain('digest-456');
  });

  it('leaves out the reference line when the error has no digest', () => {
    const tree = page(() => {}, new Error('plain'));
    expect(text(tree)).not.toContain('Reference');
  });

  it('CONTROL-23B8E5FA8D76 the Try again button is named and calls the boundary reset once', async () => {
    const reset = vi.fn();
    const tree = page(reset);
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

  it('CONTROL-81B87A7069F7 the Go home link is one named link to the dashboard route', () => {
    const tree = page(() => {});
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    const home = byName(tree, 'Go home', 'a');
    expect(home).toBe(links[0]);
    expect(home.props.href).toBe('/dashboard');
    expect(existsSync('app/(app)/dashboard/page.tsx')).toBe(true);
    expect(nodes(home).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(allByName(tree, 'Go home')).toHaveLength(1);
  });
});
