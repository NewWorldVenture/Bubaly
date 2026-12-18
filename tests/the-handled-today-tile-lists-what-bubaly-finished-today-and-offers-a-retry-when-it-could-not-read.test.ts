// components/display/handled-today-tile.tsx — the "Bubaly handled today" tile
// on the kitchen display. It shows the family's count of completed runs and
// the latest three as links to their run pages, and when the server read
// failed it shows "could not read" with a Try again button instead of a zero.
//
// The tile is mounted by components/display/display-grid.tsx (without an
// onRetry, so on the wall Try again reloads the page). It writes nothing, so
// there is no role to refuse.
//
// The real HandledTodayTile, rendered with tests/helpers/module-harness.tsx.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { HandledTodayTile, HANDLED_TILE_ITEMS } = await import('@/components/display/handled-today-tile');
type Handled = Parameters<typeof HandledTodayTile>[0]['handled'];

function tile(handled: Handled, onRetry?: () => void) {
  return render(h.hooks, createElement(HandledTodayTile, { handled, onRetry }));
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  // A family zone that is none of the three test zones, so the times below
  // prove the tile uses the family's clock and not the machine's.
  h.timeZone = 'America/Chicago';
});
afterEach(() => {
  vi.unstubAllGlobals();
  h.timeZone = 'UTC';
});

describe('the handled today tile', () => {
  it('CONTROL-573501FB9C27 the Try again button calls the retry it was given, and shows no zero when the read failed', async () => {
    const onRetry = vi.fn();
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload } });
    const tree = tile({ status: 'error' }, onRetry);

    expect(text(tree)).toContain('Bubaly could not read what it finished');
    expect(text(tree)).not.toContain('finished today');
    expect(text(tree)).not.toMatch(/\b0\b/);

    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const retry = byName(tree, 'Try again', 'button');
    expect(retry).toBe(buttons[0]);
    expect(retry.props.type).toBe('button');

    expect(onRetry).not.toHaveBeenCalled();
    await click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it('CONTROL-573501FB9C27 the Try again button reloads the page when the wall grid passes no retry, including when no reading arrived at all', async () => {
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload } });

    const failed = tile({ status: 'error' });
    await click(byName(failed, 'Try again', 'button'));
    expect(reload).toHaveBeenCalledTimes(1);

    resetHookSlots(h.hooks);
    const missing = tile(undefined);
    expect(text(missing)).toContain('Bubaly could not read what it finished');
    await click(byName(missing, 'Try again', 'button'));
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('CONTROL-0DF421A58843 each finished run is a link to its run page, named by its title, with the family-zone time, capped at three', () => {
    const tree = tile({
      status: 'ok',
      count: 7,
      items: [
        { key: 'run:a', title: 'Booked the dentist', href: '/runs/a', at: '2026-12-18T20:05:00Z' },
        { key: 'run:b', title: 'Paid the swim club', href: '/runs/b', at: '2026-12-18T16:40:00Z' },
        { key: 'run:c', title: 'Renewed the library books', href: '/runs/c', at: '2026-12-18T15:00:00Z' },
        { key: 'run:d', title: 'A fourth run', href: '/runs/d', at: '2026-12-18T14:00:00Z' },
      ],
    });

    // The count is the server's count, not the length of the list.
    expect(text(tree)).toContain('7finished today');
    expect(HANDLED_TILE_ITEMS).toBe(3);

    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links.map((link) => link.props.href)).toEqual(['/runs/a', '/runs/b', '/runs/c']);
    const dentist = byName(tree, 'Booked the dentist', 'a');
    expect(dentist).toBe(links[0]);
    expect(dentist.props.href).toBe('/runs/a');
    expect(byName(tree, 'Paid the swim club', 'a').props.href).toBe('/runs/b');
    expect(allByName(tree, 'A fourth run')).toHaveLength(0);
    expect(text(tree)).not.toContain('A fourth run');

    // 20:05Z and 16:40Z are 2:05 PM and 10:40 AM in Chicago.
    const rows = nodes(tree).filter((node) => node.type === 'li');
    expect(rows).toHaveLength(3);
    expect(text(rows[0])).toMatch(/2:05\s?PM/);
    expect(text(rows[1])).toMatch(/10:40\s?AM/);

    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);
  });

  it('says nothing has finished yet, with no links, on a quiet day that was really read', () => {
    const tree = tile({ status: 'ok', count: 0, items: [] });
    expect(text(tree)).toContain('0finished today');
    expect(text(tree)).toContain('Nothing has finished yet today.');
    expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(0);
    expect(text(tree)).not.toContain('could not read');
  });
});
