// components/modules/independence-module.tsx — the independence ladder at
// /dashboard/independence. A parent picks a child from the switcher, starts an
// age-matched skill from the suggestions, marks a skill in progress Achieved,
// or skips one that does not fit; the suggestions list folds to six with a
// Show all / Show fewer toggle.
//
// The REAL IndependenceModule, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the three server actions, the router,
// the toast and the locale provider. lib/independence/progression is real.
// After a write the page calls router.refresh(), which in the browser
// re-renders the server page with fresh rows; the tests hand the module those
// rows exactly where that refresh lands, and read the screen.
import { createElement, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { Tables } from '@/lib/database.types';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Result = { ok: boolean; error?: string; code?: string };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const io = vi.hoisted(() => ({
  pending: false,
  refresh: null as unknown as Mock<() => void>,
  start: null as unknown as Mock<(memberId: string, title: string) => Promise<Result>>,
  achieve: null as unknown as Mock<(id: string, evidence?: string) => Promise<Result>>,
  skip: null as unknown as Mock<(id: string) => Promise<Result>>,
  asked: [] as { title: string; body?: string; confirmLabel?: string }[],
}));

// useTransition with a real pending flag: true from `start` until the work it
// started settles, as React reports it.
vi.mock('react', async (original) => {
  const slots = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks);
  return {
    ...slots,
    useTransition: () => [io.pending, (run: () => unknown) => {
      io.pending = true;
      void Promise.resolve(run()).finally(() => { io.pending = false; });
    }],
  };
});
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
// useConfirm, recording each question as the reader would see it.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => { io.asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => io.refresh(), push: () => {} }) }));
vi.mock('@/app/(app)/dashboard/independence/actions', () => ({
  startMilestoneAction: (memberId: string, title: string) => io.start(memberId, title),
  achieveMilestoneAction: (id: string, evidence?: string) => io.achieve(id, evidence),
  skipMilestoneAction: (id: string) => io.skip(id),
}));

const { IndependenceModule } = await import('@/components/modules/independence-module');

type Row = Tables<'independence_milestones'>;
const FAMILY = '0f0f0f0f-0000-4000-8000-000000000001';
// Kit is 8 on the fixed day (the 7-9 band); Ada is 14 (13-15).
const KIT = { id: 'kid-kit', display_name: 'Kit', role: 'child', birthday: '2018-03-01', color: null };
const ADA = { id: 'kid-ada', display_name: 'Ada', role: 'teen', birthday: '2012-06-10', color: null };

function row(id: string, memberId: string, title: string, domain: string, ageBand: string, status: string, extra: Partial<Row> = {}): Row {
  return {
    id, family_id: FAMILY, member_id: memberId, domain, title, description: `${title} — described`, age_band: ageBand,
    status, points: 10, evidence: null, achieved_at: null, created_by: 'user-1',
    created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z', ...extra,
  } as Row;
}

const BED = row('m-bed', KIT.id, 'Makes their bed daily', 'chores', '7-9', 'in_progress');
const DISHES = row('m-dish', KIT.id, 'Helps with dishes', 'chores', '7-9', 'in_progress');
const TOYS = row('m-toys', KIT.id, 'Puts toys away', 'chores', '4-6', 'achieved', { achieved_at: '2026-11-02T23:30:00Z', evidence: 'Every night this week' });
const TRASH = row('m-trash', KIT.id, 'Takes out small trash', 'chores', '7-9', 'skipped');
const LAUNDRY = row('m-laundry', ADA.id, 'Full laundry independence', 'chores', '13-15', 'in_progress');
const ROWS = [BED, DISHES, TOYS, TRASH, LAUNDRY];

let rows: Row[] = ROWS;
const screen = (): ReactNode => render(h.hooks, createElement(IndependenceModule, { kids: [KIT, ADA], rows }));

/** The card (or suggestion row) React keys by `key`, and the controls inside it. */
function card(tree: ReactNode, key: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'div' && node.key === key);
  expect(found, `one card keyed ${key}`).toHaveLength(1);
  return found[0];
}
const buttonsIn = (node: ReactNode) => nodes(node).filter((n) => n.type === 'button');
const section = (tree: ReactNode, heading: string): Node => {
  const found = nodes(tree).filter((n) => n.type === 'section' && text(n).includes(heading));
  expect(found, `one section headed ${heading}`).toHaveLength(1);
  return found[0];
};
const startButtons = (tree: ReactNode) => buttonsIn(section(tree, 'Ready for')).filter((b) => text(b) === 'Start' || nodes(b).some((n) => n.type === Loader2));
const spins = (button: Node) => nodes(button).some((n) => n.type === Loader2);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-18T12:00:00Z'));
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.timeZone = 'UTC';
  rows = ROWS;
  Object.assign(h.app, { familyId: FAMILY, role: 'parent' });
  h.confirmAnswer = true;
  io.asked = [];
  io.pending = false;
  io.refresh = vi.fn();
  io.start = vi.fn();
  io.achieve = vi.fn();
  io.skip = vi.fn();
});
afterEach(() => { vi.useRealTimers(); });

describe('the independence ladder', () => {
  it('CONTROL-B580CE079A61 the kid switcher shows the tapped child\'s level, ladder and suggestions', async () => {
    let tree = screen();
    const kit = byName(tree, 'Kit', 'button');
    const ada = byName(tree, 'Ada', 'button');
    // Kit, the first child, is the one shown on arrival.
    expect(String(kit.props.className)).toContain('bg-brand text-brand-fg');
    expect(String(ada.props.className)).not.toContain('bg-brand text-brand-fg');
    expect(text(tree)).toContain('Ready for Kit (age 8)');
    expect(text(section(tree, 'Working on now'))).toContain('Makes their bed daily');
    expect(text(section(tree, 'Working on now'))).not.toContain('Full laundry independence');
    expect(text(section(tree, 'Achieved ('))).toContain('Puts toys away');

    await click(ada);
    tree = screen();
    expect(String(byName(tree, 'Ada', 'button').props.className)).toContain('bg-brand text-brand-fg');
    expect(String(byName(tree, 'Kit', 'button').props.className)).not.toContain('bg-brand text-brand-fg');
    expect(text(tree)).toContain('Ready for Ada (age 14)');
    const working = text(section(tree, 'Working on now'));
    expect(working).toContain('Full laundry independence');
    expect(working).not.toContain('Makes their bed daily');
    // Ada has no badge yet; Kit's does not leak across.
    expect(text(section(tree, 'Achieved ('))).toContain('Achieved (0)');
    expect(text(section(tree, 'Achieved ('))).toContain('No badges yet');
    // And the Start buttons now start skills on Ada's ladder.
    io.start.mockResolvedValue({ ok: true });
    await click(startButtons(tree)[0]);
    expect(io.start).toHaveBeenCalledWith(ADA.id, expect.any(String));
  });

  it('CONTROL-12D1A6E664E8 Achieved! marks that in-progress skill achieved, celebrates it, and the refreshed page moves it to Achieved', async () => {
    const gate = deferred<Result>();
    io.achieve.mockReturnValue(gate.promise);
    let tree = screen();
    expect(text(section(tree, 'Achieved ('))).toContain('Achieved (1)');
    const bedButton = byName(card(tree, BED.id), 'Achieved!', 'button');
    expect(bedButton.props.disabled).toBe(false);

    const clicking = click(bedButton);
    await settle();
    // Pending: the tapped button spins and every ladder control waits.
    tree = screen();
    expect(spins(buttonsIn(card(tree, BED.id))[0])).toBe(true);
    expect(spins(buttonsIn(card(tree, DISHES.id))[0])).toBe(false);
    for (const b of [...buttonsIn(card(tree, BED.id)), ...buttonsIn(card(tree, DISHES.id)), ...startButtons(tree)]) expect(b.props.disabled).toBe(true);

    gate.resolve({ ok: true });
    await clicking;
    await settle();
    expect(io.achieve).toHaveBeenCalledTimes(1);
    expect(io.achieve).toHaveBeenCalledWith(BED.id, undefined);
    expect(h.toasts).toEqual({ success: ['Kit achieved “Makes their bed daily” 🎉'], error: [] });
    expect(io.refresh).toHaveBeenCalledTimes(1);

    // The refresh lands: the server page now reads the rung as achieved.
    rows = ROWS.map((r) => (r.id === BED.id ? { ...r, status: 'achieved', achieved_at: '2026-12-18T12:00:00Z' } : r));
    tree = screen();
    expect(text(section(tree, 'Working on now'))).not.toContain('Makes their bed daily');
    const achieved = text(section(tree, 'Achieved ('));
    expect(achieved).toContain('Achieved (2)');
    expect(achieved).toContain('Makes their bed daily');
    expect(achieved).toContain('12/18/2026');
    expect(text(tree)).toContain('2 of 36 age-appropriate skills achieved.');
    expect(buttonsIn(card(tree, DISHES.id)).every((b) => b.props.disabled === false)).toBe(true);
  });

  it('CONTROL-12D1A6E664E8 a refused Achieved! shows the server\'s sentence, does not celebrate, and leaves the skill in progress', async () => {
    io.achieve.mockResolvedValue({ ok: false, error: 'Could not update that milestone.' });
    await click(byName(card(screen(), DISHES.id), 'Achieved!', 'button'));
    expect(io.achieve).toHaveBeenCalledWith(DISHES.id, undefined);
    expect(h.toasts).toEqual({ success: [], error: ['Could not update that milestone.'] });
    expect(io.refresh).not.toHaveBeenCalled();
    const tree = screen();
    const again = byName(card(tree, DISHES.id), 'Achieved!', 'button');
    expect(spins(again)).toBe(false);
    expect(again.props.disabled).toBe(false);
    expect(text(section(tree, 'Working on now'))).toContain('Helps with dishes');
  });

  it('CONTROL-0A1A60FC21C0 Skip is named for its skill, skips that one, and the refreshed page neither lists nor suggests it', async () => {
    let tree = screen();
    const skip = byName(card(tree, DISHES.id), 'Skip Helps with dishes', 'button');
    expect(allByName(tree, 'Skip Helps with dishes')).toHaveLength(1);
    expect(allByName(tree, 'Skip Makes their bed daily')).toHaveLength(1);
    expect(skip.props.disabled).toBe(false);

    const gate = deferred<Result>();
    io.skip.mockReturnValue(gate.promise);
    const clicking = click(skip);
    await settle();
    tree = screen();
    expect(spins(byName(card(tree, DISHES.id), 'Skip Helps with dishes', 'button'))).toBe(true);
    expect(byName(card(tree, BED.id), 'Skip Makes their bed daily', 'button').props.disabled).toBe(true);
    gate.resolve({ ok: true });
    await clicking;
    await settle();

    expect(io.asked).toEqual([{ title: 'Skip “Helps with dishes”?', body: 'It won’t be suggested again, and it can’t be put back from this page.', confirmLabel: 'Skip' }]);
    expect(io.skip).toHaveBeenCalledTimes(1);
    expect(io.skip).toHaveBeenCalledWith(DISHES.id);
    expect(io.achieve).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: ['Skipped — it won’t be suggested again.'], error: [] });
    expect(io.refresh).toHaveBeenCalledTimes(1);

    rows = ROWS.map((r) => (r.id === DISHES.id ? { ...r, status: 'skipped' } : r));
    tree = screen();
    expect(text(section(tree, 'Working on now'))).not.toContain('Helps with dishes');
    await click(byName(tree, /^Show all \d+$/, 'button'));
    tree = screen();
    expect(text(section(tree, 'Ready for'))).not.toContain('Helps with dishes');
    expect(text(section(tree, 'Ready for'))).not.toContain('Takes out small trash');
  });

  it('CONTROL-0A1A60FC21C0 a refused Skip says why and keeps the skill on screen', async () => {
    io.skip.mockResolvedValue({ ok: false, error: 'Only a parent can move the ladder.' });
    await click(byName(screen(), 'Skip Makes their bed daily', 'button'));
    expect(io.skip).toHaveBeenCalledWith(BED.id);
    expect(h.toasts).toEqual({ success: [], error: ['Only a parent can move the ladder.'] });
    expect(io.refresh).not.toHaveBeenCalled();
    expect(text(section(screen(), 'Working on now'))).toContain('Makes their bed daily');
  });

  it('CONTROL-C281AA79D7F8 Start adds that suggested skill to the selected child\'s ladder, and the refreshed page shows it in progress', async () => {
    let tree = screen();
    const suggestion = card(tree, 'Sets the table');
    expect(text(suggestion)).toContain('Chores & home · 4-6');
    const start = byName(suggestion, 'Start', 'button');
    expect(start.props.disabled).toBe(false);

    const gate = deferred<Result>();
    io.start.mockReturnValue(gate.promise);
    const clicking = click(start);
    await settle();
    tree = screen();
    expect(spins(buttonsIn(card(tree, 'Sets the table'))[0])).toBe(true);
    expect(buttonsIn(card(tree, 'Feeds a pet with help'))[0].props.disabled).toBe(true);
    gate.resolve({ ok: true });
    await clicking;
    await settle();

    expect(io.start).toHaveBeenCalledTimes(1);
    expect(io.start).toHaveBeenCalledWith(KIT.id, 'Sets the table');
    expect(h.toasts).toEqual({ success: ['Added “Sets the table” to Kit\'s ladder.'], error: [] });
    expect(io.refresh).toHaveBeenCalledTimes(1);

    rows = [row('m-table', KIT.id, 'Sets the table', 'chores', '4-6', 'in_progress'), ...ROWS];
    tree = screen();
    expect(text(section(tree, 'Working on now'))).toContain('Sets the table');
    expect(nodes(section(tree, 'Ready for')).some((n) => n.type === 'div' && n.key === 'Sets the table')).toBe(false);
  });

  it('CONTROL-C281AA79D7F8 a refused Start says why and does not celebrate', async () => {
    io.start.mockResolvedValue({ ok: false, error: 'Only a parent can move the ladder.' });
    await click(byName(card(screen(), 'Feeds a pet with help'), 'Start', 'button'));
    expect(io.start).toHaveBeenCalledWith(KIT.id, 'Feeds a pet with help');
    expect(h.toasts).toEqual({ success: [], error: ['Only a parent can move the ladder.'] });
    expect(io.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-0A1A60FC21C0 Skip asks first, and a parent who says no skips nothing', async () => {
    h.confirmAnswer = false;
    await click(byName(card(screen(), BED.id), 'Skip Makes their bed daily', 'button'));
    expect(io.asked).toEqual([{ title: 'Skip “Makes their bed daily”?', body: 'It won’t be suggested again, and it can’t be put back from this page.', confirmLabel: 'Skip' }]);
    expect(io.skip).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(io.refresh).not.toHaveBeenCalled();
    const tree = screen();
    expect(text(section(tree, 'Working on now'))).toContain('Makes their bed daily');
    expect(spins(byName(card(tree, BED.id), 'Skip Makes their bed daily', 'button'))).toBe(false);
  });

  it('a child or teen reading the ladder is not offered Start, Achieved! or Skip, which the server refuses them', () => {
    for (const role of ['child', 'teen']) {
      resetHookSlots(h.hooks);
      Object.assign(h.app, { role });
      const tree = screen();
      // They still see the whole ladder…
      expect(text(section(tree, 'Working on now')), role).toContain('Makes their bed daily');
      expect(text(section(tree, 'Ready for')), role).toContain('Sets the table');
      expect(text(section(tree, 'Achieved (')), role).toContain('Puts toys away');
      // …and can still switch child and unfold the list, but nothing that writes.
      expect(allByName(tree, 'Start'), role).toHaveLength(0);
      expect(allByName(tree, 'Achieved!'), role).toHaveLength(0);
      expect(allByName(tree, /^Skip /), role).toHaveLength(0);
      expect(byName(tree, 'Ada', 'button')).toBeDefined();
      expect(byName(tree, 'Show all 32', 'button')).toBeDefined();
    }
    for (const role of ['parent', 'adult']) {
      resetHookSlots(h.hooks);
      Object.assign(h.app, { role });
      const tree = screen();
      expect(allByName(tree, 'Start'), role).toHaveLength(6);
      expect(allByName(tree, 'Achieved!'), role).toHaveLength(2);
      expect(allByName(tree, /^Skip /), role).toHaveLength(2);
    }
  });

  it('CONTROL-DEA100F1E1DC Show all unfolds every suggestion and Show fewer folds back to six', async () => {
    let tree = screen();
    // Kit (7-9) is offered the 4-6 and 7-9 bands, less the four rungs already
    // on the ladder (achieved, skipped and in progress alike): 36 − 4 = 32.
    expect(startButtons(tree)).toHaveLength(6);
    expect(text(section(tree, 'Ready for'))).not.toContain('Greets people');
    const toggle = byName(tree, 'Show all 32', 'button');

    await click(toggle);
    tree = screen();
    expect(startButtons(tree)).toHaveLength(32);
    expect(text(section(tree, 'Ready for'))).toContain('Greets people');
    const fewer = byName(tree, 'Show fewer', 'button');
    expect(allByName(tree, /^Show all/)).toHaveLength(0);

    await click(fewer);
    tree = screen();
    expect(startButtons(tree)).toHaveLength(6);
    expect(text(section(tree, 'Ready for'))).not.toContain('Greets people');
    expect(byName(tree, 'Show all 32', 'button')).toBeDefined();
  });
});
