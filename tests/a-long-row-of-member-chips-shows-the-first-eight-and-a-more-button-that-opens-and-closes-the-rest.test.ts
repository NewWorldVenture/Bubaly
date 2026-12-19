// components/family/capped-list.tsx — the helper that keeps a long row of
// member chips short: the first eight, then one "+N more" button that opens
// the rest and turns into "Show less".
//
// It is mounted in exactly one place, the member filter row of the chores
// board (components/modules/chores-module.tsx), so the button is driven there
// first, on the REAL ChoresModule with its own reads against an in-memory
// database. The second half renders the real `useCappedList` and the real
// `ShowMoreChip` under a five-line host, for what the board never asks of
// them: a caller's own cap and a caller's own class.
//
// The button reads nothing and writes nothing, so there is no role to refuse
// it: a child sees the same row a parent does, minus "Add Child".
//
// One rule goes past the cap: an item the caller says is in use (the member
// the board is filtered by) stays on a closed row, and the button counts only
// what is really hidden. "Show less" used to hide the selected member's chip
// and leave the board filtered to somebody the page no longer named.
import { createElement, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  chores: {
    createChoreAction: vi.fn(), deleteChoreAssignmentAction: vi.fn(), rejectChoreAssignmentAction: vi.fn(),
    respawnChoreAssignmentAction: vi.fn(), setChoreStatusAction: vi.fn(),
  },
  wallet: { payChoreRewardAction: vi.fn() },
  rewards: { requestRedemptionAction: vi.fn() },
  push: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).fetchedQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: server.push, refresh: () => {} }) }));
// Server actions are the board's module boundary. The chip must reach none of them.
vi.mock('@/app/(app)/dashboard/chores/actions', () => server.chores);
vi.mock('@/app/(app)/wallet/actions', () => server.wallet);
vi.mock('@/app/(app)/dashboard/rewards/actions', () => server.rewards);

const { ChoresModule } = await import('@/components/modules/chores-module');
const { MEMBER_CHIP_CAP, ShowMoreChip, useCappedList } = await import('@/components/family/capped-list');

const FAMILY = h.app.familyId;
// Eleven people, in the order the app hands them over: eight fit, three do not.
const PEOPLE = ['Ada', 'Bo', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal', 'Ivy', 'Jon', 'Kit'];
const idOf = (name: string) => `member-${PEOPLE.indexOf(name) + 1}`;
const member = (name: string) => ({
  id: idOf(name), family_id: FAMILY, display_name: name, role: name === 'Ada' ? 'parent' : 'child',
  is_active: true, color: null, birthday: null,
});

function household(names: string[], viewer: { name: string; role: string } = { name: 'Ada', role: 'parent' }) {
  h.app.members = names.map(member);
  h.app.selfMember = member(viewer.name);
  (h.app as Record<string, unknown>).role = viewer.role;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-13T12:00:00Z'));
  resetHookSlots(h.hooks);
  const db = createInMemorySupabase({
    defaults: {
      chores: { description: null, points: 10, priority: 'medium', recurrence: 'daily', due_at: null, requires_approval: true, icon: null, is_active: true, cash_cents: null },
      chore_assignments: { status: 'todo', due_at: null, submitted_at: null, approved_at: null, approved_by: null, points_awarded: null, ai_score: null, cash_awarded_cents: null, idempotency_key: null, disputed: false },
    },
  });
  // One chore for someone inside the first eight and one for someone past them.
  db.seed('chores', [
    { id: 'chore-cat', family_id: FAMILY, title: 'Feed the cat' },
    { id: 'chore-plants', family_id: FAMILY, title: 'Water the plants' },
  ]);
  db.seed('chore_assignments', [
    { id: 'asg-bo', family_id: FAMILY, chore_id: 'chore-cat', member_id: idOf('Bo'), created_at: '2026-10-12T08:00:00Z' },
    { id: 'asg-kit', family_id: FAMILY, chore_id: 'chore-plants', member_id: idOf('Kit'), created_at: '2026-10-12T09:00:00Z' },
  ]);
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  household(PEOPLE);
  vi.clearAllMocks();
});
afterEach(() => { vi.useRealTimers(); });

// ── reading the screen ───────────────────────────────────────────────────────

/** An element's own child elements, in order. */
function childElements(node: Node): Node[] {
  const flat = (value: ReactNode): Node[] => (Array.isArray(value)
    ? value.flatMap(flat)
    : isValidElement<Record<string, unknown>>(value) ? [value] : []);
  return flat(node.props.children as ReactNode);
}

const isAllButton = (node: Node) => node.type === 'button' && text(node).trim() === 'All';

/** The board, after its two reads have answered. */
async function board(): Promise<ReactNode> {
  let tree = render(h.hooks, createElement(ChoresModule));
  for (let pass = 0; pass < 4; pass++) { await settle(); tree = render(h.hooks, createElement(ChoresModule)); }
  expect(text(tree)).toContain('Chores');
  return tree;
}
const again = () => render(h.hooks, createElement(ChoresModule));

/** The member filter row: the one container that starts with the "All" button. */
function chipRow(tree: ReactNode): Node {
  const rows = nodes(tree).filter((node) => node.type === 'div' && childElements(node).some(isAllButton));
  expect(rows).toHaveLength(1);
  return rows[0];
}

/**
 * A member chip is a row button keyed by its member's id. (The harness copies
 * every element, so an unkeyed button carries the string 'null', not null.)
 */
const isChip = (node: Node) => node.type === 'button' && String(node.key).startsWith('member-');
const memberChips = (tree: ReactNode) => childElements(chipRow(tree)).filter(isChip);
const shownPeople = (tree: ReactNode) => memberChips(tree).map((chip) => {
  const who = PEOPLE.filter((name) => idOf(name) === chip.key);
  expect(who).toHaveLength(1);
  expect(text(chip)).toContain(who[0]);
  return who[0];
});
const chipOf = (tree: ReactNode, name: string) => {
  const found = memberChips(tree).filter((chip) => chip.key === idOf(name));
  expect(found).toHaveLength(1);
  return found[0];
};
/** Every button in the row, by what it says, in the order it is laid out. */
const rowButtons = (tree: ReactNode) => childElements(chipRow(tree)).map((node) => {
  expect(node.type).toBe('button');
  return node;
});
const toggles = (tree: ReactNode) => allByName(tree, /more$|^Show less$/, 'button');
const choreTitles = (tree: ReactNode) => ['Feed the cat', 'Water the plants'].filter((title) => text(tree).includes(title));

const writes = () => h.calls.filter((call) => call.calls.some((method) => ['insert', 'update', 'upsert', 'delete'].includes(method)));
function expectNothingSentAnywhere() {
  const actions = [...Object.values(server.chores), ...Object.values(server.wallet), ...Object.values(server.rewards)];
  expect(actions.map((action) => action.mock.calls.length)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  expect(server.push).not.toHaveBeenCalled();
  expect(writes()).toEqual([]);
  expect(h.toasts).toEqual({ success: [], error: [] });
}

describe('the chores board member row', () => {
  it('CONTROL-0A180267A4EA the "+3 more" button opens the three members past the first eight, becomes "Show less", and closes them again', async () => {
    let tree: ReactNode = await board();

    // Closed: the first eight, in the household's order, and one button for the rest.
    expect(MEMBER_CHIP_CAP).toBe(8);
    expect(shownPeople(tree)).toEqual(['Ada', 'Bo', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal']);
    expect(toggles(tree)).toHaveLength(1);
    const more = byName(tree, '+3 more', 'button');
    expect(more).toBe(toggles(tree)[0]);
    // Named by its own words, a plain button (never a submit), and pressable.
    expect(more.props['aria-label']).toBeUndefined();
    expect(text(more)).toBe('+3 more');
    expect(more.props.type).toBe('button');
    expect(more.props.disabled).toBeUndefined();
    // It sits where the row was cut: after the last chip shown, before "Add Child".
    expect(rowButtons(tree).map((button) => (isChip(button) ? `chip:${button.key}` : text(button).trim()))).toEqual([
      'All', ...['Ada', 'Bo', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal'].map((name) => `chip:${idOf(name)}`), '+3 more', 'Add Child',
    ]);
    const readsBefore = h.refreshes.length;

    // Open: all eleven, same order, and the same button now offers the way back.
    await click(more);
    tree = again();
    expect(shownPeople(tree)).toEqual(PEOPLE);
    expect(toggles(tree)).toHaveLength(1);
    const less = byName(tree, 'Show less', 'button');
    expect(less).toBe(toggles(tree)[0]);
    expect(less.props.type).toBe('button');
    expect(allByName(tree, '+3 more', 'button')).toHaveLength(0);
    expect(rowButtons(tree).map((button) => (isChip(button) ? `chip:${button.key}` : text(button).trim()))).toEqual([
      'All', ...PEOPLE.map((name) => `chip:${idOf(name)}`), 'Show less', 'Add Child',
    ]);

    // Closed again: back to eight and "+3 more".
    await click(less);
    tree = again();
    expect(shownPeople(tree)).toEqual(['Ada', 'Bo', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal']);
    expect(toggles(tree)).toHaveLength(1);
    expect(byName(tree, '+3 more', 'button')).toBe(toggles(tree)[0]);
    expect(allByName(tree, 'Show less', 'button')).toHaveLength(0);

    // Opening and closing is a view change only: nothing re-read, written, sent or announced.
    expect(h.refreshes).toHaveLength(readsBefore);
    expectNothingSentAnywhere();
    // The board underneath did not move: both chores are still listed.
    expect(choreTitles(tree)).toEqual(['Feed the cat', 'Water the plants']);
  });

  it('a chip the button uncovered is a working filter: pressing Kit, the eleventh member, leaves only Kit\'s chore on the board', async () => {
    let tree: ReactNode = await board();
    expect(memberChips(tree).map((chip) => chip.key)).not.toContain(idOf('Kit'));
    expect(choreTitles(tree)).toEqual(['Feed the cat', 'Water the plants']);

    await click(byName(tree, '+3 more', 'button'));
    tree = again();
    await click(chipOf(tree, 'Kit'));
    tree = again();

    expect(choreTitles(tree)).toEqual(['Water the plants']);
    // Kit's chip is the highlighted one, and "All" no longer is.
    expect(String(chipOf(tree, 'Kit').props.className)).toContain('border-brand bg-brand/10');
    expect(String(chipOf(tree, 'Bo').props.className)).not.toContain('border-brand bg-brand/10');
    expect(String(byName(chipRow(tree), 'All', 'button').props.className)).not.toContain('border-brand bg-brand/10');
    // The row stays open while a filter is on.
    expect(shownPeople(tree)).toEqual(PEOPLE);
    expect(byName(tree, 'Show less', 'button').props.type).toBe('button');
  });

  // "Show less" used to cut the row back to the first eight whatever was
  // selected, so a board filtered to the eleventh member lost that member's
  // chip: one chore listed, nobody highlighted, "All" not highlighted either,
  // and nothing on the page saying whose chores these were.
  it('"Show less" keeps the chip of the member the board is filtered by, and counts only the members it really hides', async () => {
    let tree: ReactNode = await board();
    await click(byName(tree, '+3 more', 'button'));
    tree = again();
    await click(chipOf(tree, 'Kit'));
    tree = again();
    expect(choreTitles(tree)).toEqual(['Water the plants']);

    await click(byName(tree, 'Show less', 'button'));
    tree = again();
    // The board is still Kit's alone…
    expect(choreTitles(tree)).toEqual(['Water the plants']);
    // …so Kit's chip is still on the row, highlighted, after the first eight.
    expect(shownPeople(tree)).toEqual(['Ada', 'Bo', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal', 'Kit']);
    expect(String(chipOf(tree, 'Kit').props.className)).toContain('border-brand bg-brand/10');
    expect(String(byName(chipRow(tree), 'All', 'button').props.className)).not.toContain('border-brand bg-brand/10');
    // Two members are hidden now, Ivy and Jon, and the button says two.
    expect(toggles(tree).map((button) => text(button))).toEqual(['+2 more']);

    // Opening again puts Kit back in the household's order, after Ivy and Jon.
    await click(byName(tree, '+2 more', 'button'));
    tree = again();
    expect(shownPeople(tree)).toEqual(PEOPLE);
    expect(toggles(tree).map((button) => text(button))).toEqual(['Show less']);
    await click(byName(tree, 'Show less', 'button'));
    tree = again();
    expect(shownPeople(tree)).toEqual(['Ada', 'Bo', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal', 'Kit']);

    // Back to everyone: nothing is in use past the cap, so it is the plain first eight and "+3 more".
    await click(byName(chipRow(tree), 'All', 'button'));
    tree = again();
    expect(choreTitles(tree)).toEqual(['Feed the cat', 'Water the plants']);
    expect(shownPeople(tree)).toEqual(['Ada', 'Bo', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal']);
    expect(toggles(tree).map((button) => text(button))).toEqual(['+3 more']);
    expectNothingSentAnywhere();
  });

  it('with nine members and the ninth selected, closing the row hides nobody, so there is no button until the filter moves', async () => {
    const nine = PEOPLE.slice(0, 9);
    household(nine);
    let tree: ReactNode = await board();
    await click(byName(tree, '+1 more', 'button'));
    tree = again();
    await click(chipOf(tree, 'Ivy'));
    tree = again();
    // Everyone is on the row and would be closed or open: there is nothing to offer.
    expect(shownPeople(tree)).toEqual(nine);
    expect(String(chipOf(tree, 'Ivy').props.className)).toContain('border-brand bg-brand/10');
    expect(toggles(tree)).toHaveLength(0);

    // Filtering by someone inside the first eight brings the button back.
    await click(chipOf(tree, 'Bo'));
    tree = again();
    expect(choreTitles(tree)).toEqual(['Feed the cat']);
    expect(shownPeople(tree)).toEqual(nine);
    expect(toggles(tree).map((button) => text(button))).toEqual(['Show less']);
    await click(byName(tree, 'Show less', 'button'));
    tree = again();
    expect(shownPeople(tree)).toEqual(nine.slice(0, 8));
    expect(String(chipOf(tree, 'Bo').props.className)).toContain('border-brand bg-brand/10');
    expect(toggles(tree).map((button) => text(button))).toEqual(['+1 more']);
  });

  it('an opened row stays open on the other tabs that show it, and comes back open after a tab that does not', async () => {
    let tree: ReactNode = await board();
    await click(byName(tree, '+3 more', 'button'));
    tree = again();

    await click(byName(tree, /^Completed/, 'button'));
    tree = again();
    expect(shownPeople(tree)).toEqual(PEOPLE);
    expect(toggles(tree).map((button) => text(button))).toEqual(['Show less']);

    // Approvals has no member row at all, so no chip and no button.
    await click(byName(tree, /^Approvals/, 'button'));
    tree = again();
    expect(nodes(tree).filter(isAllButton)).toHaveLength(0);
    expect(toggles(tree)).toHaveLength(0);

    await click(byName(tree, 'All Chores', 'button'));
    tree = again();
    expect(shownPeople(tree)).toEqual(PEOPLE);
    expect(toggles(tree).map((button) => text(button))).toEqual(['Show less']);
  });

  it('a child sees the same "+3 more" button and it works for them: it is not a manager\'s control', async () => {
    household(PEOPLE, { name: 'Bo', role: 'child' });
    let tree: ReactNode = await board();
    // No "Add Child" for a child; the button is the last thing in the row.
    expect(rowButtons(tree).map((button) => (isChip(button) ? 'chip' : text(button).trim()))).toEqual([
      'All', 'chip', 'chip', 'chip', 'chip', 'chip', 'chip', 'chip', 'chip', '+3 more',
    ]);

    await click(byName(tree, '+3 more', 'button'));
    tree = again();
    expect(shownPeople(tree)).toEqual(PEOPLE);
    expect(toggles(tree).map((button) => text(button))).toEqual(['Show less']);
    expectNothingSentAnywhere();
  });

  it('a household of exactly eight has every member on the row and no button at all', async () => {
    const eight = PEOPLE.slice(0, 8);
    household(eight);
    const tree = await board();
    expect(shownPeople(tree)).toEqual(eight);
    expect(toggles(tree)).toHaveLength(0);
    expect(rowButtons(tree).map((button) => (isChip(button) ? 'chip' : text(button).trim()))).toEqual([
      'All', 'chip', 'chip', 'chip', 'chip', 'chip', 'chip', 'chip', 'chip', 'Add Child',
    ]);
  });

  it('a household of nine hides one member behind "+1 more"', async () => {
    const nine = PEOPLE.slice(0, 9);
    household(nine);
    let tree: ReactNode = await board();
    expect(shownPeople(tree)).toEqual(nine.slice(0, 8));
    expect(toggles(tree).map((button) => text(button))).toEqual(['+1 more']);

    await click(byName(tree, '+1 more', 'button'));
    tree = again();
    expect(shownPeople(tree)).toEqual(nine);
    expect(toggles(tree).map((button) => text(button))).toEqual(['Show less']);
  });
});

// ── the helper on its own ────────────────────────────────────────────────────

type RowProps = { items: string[]; cap?: number; className?: string; inUse?: string };

/** What a caller writes: the hook at the top, the slice, then the chip. */
function Row({ items, cap, className, inUse }: RowProps) {
  const list = useCappedList(items, cap, inUse === undefined ? undefined : (item) => item === inUse);
  return createElement('ul', null,
    list.shown.map((item) => createElement('li', { key: item }, item)),
    createElement(ShowMoreChip, { overflow: list.overflow, expanded: list.expanded, onToggle: list.toggle, className }));
}
const row = (props: RowProps) => render(h.hooks, createElement(Row, props));
const listed = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li').map((node) => text(node));
const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');

describe('a capped list with its show-more chip', () => {
  it('honours the caller\'s own cap: five items capped at two show two and "+3 more", then all five, then two again', async () => {
    const items = ['one', 'two', 'three', 'four', 'five'];
    let tree = row({ items, cap: 2 });
    expect(listed(tree)).toEqual(['one', 'two']);
    expect(buttons(tree).map((button) => text(button))).toEqual(['+3 more']);

    await click(byName(tree, '+3 more', 'button'));
    tree = row({ items, cap: 2 });
    expect(listed(tree)).toEqual(items);
    expect(buttons(tree).map((button) => text(button))).toEqual(['Show less']);

    await click(byName(tree, 'Show less', 'button'));
    tree = row({ items, cap: 2 });
    expect(listed(tree)).toEqual(['one', 'two']);
    expect(buttons(tree).map((button) => text(button))).toEqual(['+3 more']);
  });

  it('an item the caller says is in use stays on the closed row past the cap, in its own place, and is not counted as hidden', async () => {
    const items = ['one', 'two', 'three', 'four', 'five'];
    let tree = row({ items, cap: 2, inUse: 'four' });
    expect(listed(tree)).toEqual(['one', 'two', 'four']);
    expect(buttons(tree).map((button) => text(button))).toEqual(['+2 more']);

    await click(byName(tree, '+2 more', 'button'));
    tree = row({ items, cap: 2, inUse: 'four' });
    expect(listed(tree)).toEqual(items);
    expect(buttons(tree).map((button) => text(button))).toEqual(['Show less']);

    // Closed again, and the caller has moved on to an item inside the cap: nothing extra is kept.
    await click(byName(tree, 'Show less', 'button'));
    tree = row({ items, cap: 2, inUse: 'one' });
    expect(listed(tree)).toEqual(['one', 'two']);
    expect(buttons(tree).map((button) => text(button))).toEqual(['+3 more']);
  });

  it('when the one item past the cap is the one in use, nothing is hidden and no button is offered', () => {
    const tree = row({ items: ['one', 'two', 'three'], cap: 2, inUse: 'three' });
    expect(listed(tree)).toEqual(['one', 'two', 'three']);
    expect(buttons(tree)).toHaveLength(0);
  });

  it('with no cap given it keeps eight of ten and counts the other two', () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
    const tree = row({ items });
    expect(listed(tree)).toEqual(items.slice(0, 8));
    expect(buttons(tree).map((button) => text(button))).toEqual(['+2 more']);
  });

  it.each([
    { name: 'a list exactly at its cap', items: ['one', 'two'], cap: 2 },
    { name: 'a list under its cap', items: ['one'], cap: 2 },
    { name: 'an empty list', items: [] as string[], cap: 2 },
  ])('renders no button for $name, and shows every item', ({ items, cap }) => {
    const tree = row({ items, cap });
    expect(listed(tree)).toEqual(items);
    expect(buttons(tree)).toHaveLength(0);
  });

  it('the chip itself renders nothing when told nothing overflows, open or closed', () => {
    const onToggle = vi.fn();
    expect(render(h.hooks, createElement(ShowMoreChip, { overflow: 0, expanded: false, onToggle }))).toBeNull();
    expect(render(h.hooks, createElement(ShowMoreChip, { overflow: 0, expanded: true, onToggle }))).toBeNull();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('each press calls the caller\'s toggle exactly once, and the chip never flips on its own', async () => {
    const onToggle = vi.fn();
    const tree = render(h.hooks, createElement(ShowMoreChip, { overflow: 4, expanded: false, onToggle }));
    const chip = byName(tree, '+4 more', 'button');
    expect(onToggle).not.toHaveBeenCalled();
    await click(chip);
    expect(onToggle).toHaveBeenCalledTimes(1);
    await click(chip);
    expect(onToggle).toHaveBeenCalledTimes(2);
    // The label is the caller's `expanded`, nothing the chip keeps itself.
    const same = render(h.hooks, createElement(ShowMoreChip, { overflow: 4, expanded: false, onToggle }));
    expect(buttons(same).map((button) => text(button))).toEqual(['+4 more']);
  });

  it('a caller\'s class is added to the chip\'s own look rather than replacing it', () => {
    const tree = row({ items: ['one', 'two', 'three'], cap: 1, className: 'col-span-2' });
    const className = String(byName(tree, '+2 more', 'button').props.className).split(' ');
    expect(className).toContain('col-span-2');
    expect(className).toContain('rounded-xl');
    expect(className).toContain('border-border');
  });
});
