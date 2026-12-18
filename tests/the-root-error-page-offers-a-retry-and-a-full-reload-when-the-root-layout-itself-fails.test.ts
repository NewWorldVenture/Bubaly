// app/global-error.tsx — the last-resort boundary Next.js renders in place of
// the whole document when the ROOT layout throws. It has two controls: "Try
// again" (the boundary's own reset) and "Reload Bubaly", a plain link that
// loads /home as a fresh document. Neither writes anything, so there is no role
// to refuse: whoever hit the error sees both.
//
// The real GlobalError, rendered with tests/helpers/module-harness.tsx. Only
// the stale-bundle reload helper is mocked: it is the boundary that touches
// window.location, and the test asserts the page hands it the error.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const reload = vi.hoisted(() => ({ reloadOnceForChunkFailure: vi.fn((_error: unknown) => false) }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/utils/stale-bundle-reload', () => reload);

const { default: GlobalError } = await import('@/app/global-error');

const failure = Object.assign(new Error('root layout broke'), { digest: 'digest-root-77' });
const logged = vi.spyOn(console, 'error');

function page(reset: () => void, error: Error & { digest?: string } = failure) {
  return render(h.hooks, createElement(GlobalError, { error, reset }));
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  reload.reloadOnceForChunkFailure.mockClear();
  logged.mockReset().mockImplementation(() => {});
});
afterEach(() => { logged.mockReset(); });

describe('the root error page', () => {
  it('renders its own document with a title, the English copy, the error reference, and hands the error to the chunk-reload check', () => {
    const tree = page(() => {});
    const html = nodes(tree).find((node) => node.type === 'html');
    expect(html?.props.lang).toBe('en');
    const title = nodes(tree).find((node) => node.type === 'title');
    expect(text(title)).toBe('Something went wrong · Bubaly');
    expect(text(nodes(tree).find((node) => node.type === 'h1'))).toBe('Something went wrong');
    expect(text(tree)).toContain('Bubaly hit an unexpected error. Your data is safe. Try again, or reload the app.');
    expect(text(tree)).toContain('digest-root-77');
    // No raw catalogue key leaks through.
    expect(text(tree)).not.toContain('globalError.');
    expect(logged).toHaveBeenCalledWith('[Bubaly] root error:', failure);
    expect(reload.reloadOnceForChunkFailure).toHaveBeenCalledTimes(1);
    expect(reload.reloadOnceForChunkFailure).toHaveBeenCalledWith(failure);
  });

  it('leaves the reference line out when the error carries no digest', () => {
    const tree = page(() => {}, new Error('no digest'));
    expect(text(tree)).not.toContain('Reference:');
  });

  it('CONTROL-5786845C3121 the Try again button is a named, enabled plain button that calls the boundary reset once', async () => {
    const reset = vi.fn();
    const tree = page(reset);
    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const retry = byName(tree, 'Try again', 'button');
    expect(retry).toBe(buttons[0]);
    expect(retry.props.type).toBe('button');
    expect(retry.props.disabled).toBeUndefined();
    expect(allByName(tree, 'Try again')).toHaveLength(1);

    expect(reset).not.toHaveBeenCalled();
    await click(retry);
    expect(reset).toHaveBeenCalledTimes(1);
    // Retrying neither logs again nor re-runs the reload check by itself.
    expect(reload.reloadOnceForChunkFailure).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-AE6FCECBA6B5 the Reload Bubaly control is one named plain link that loads the home route as a fresh document', () => {
    const tree = page(() => {});
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    const home = byName(tree, 'Reload Bubaly', 'a');
    expect(home).toBe(links[0]);
    expect(home.props.href).toBe('/home');
    expect(existsSync('app/(app)/home/page.tsx')).toBe(true);
    // A real <a>, not a client-router Link and not a button inside a link: the
    // root layout is gone, so only a full document load can bring it back.
    expect(home.props.onClick).toBeUndefined();
    expect(home.props.target).toBeUndefined();
    expect(nodes(home).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(allByName(tree, 'Reload Bubaly')).toHaveLength(1);
  });
});
