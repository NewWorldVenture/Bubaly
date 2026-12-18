// components/twin/decision-simulator.tsx — the Household Digital Twin's "what
// if" card on /dashboard/family-digital-twin. Two tabs (a commitment for one
// member, or a big spend against a budget), the fields of each, one Simulate
// button that posts to `simulateDecisionAction`, and a verdict card with a link
// to the calendar when the commitment clashes. Nothing here writes: the action
// only reads, so every assertion is about the arguments the action receives and
// what the card then shows.
//
// The REAL DecisionSimulator, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the server action and the locale
// provider. `useTransition` is the one hook given a pending flag, so the
// Simulate button's busy state can be read while a run is in flight.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { ArrowRight, FlaskConical, Loader2 } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { simulateDecision, type SimResult } from '@/lib/twin/simulate';
import { allByName, byName, change, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const tx = vi.hoisted(() => ({ pending: false }));
const actions = vi.hoisted(() => ({ simulateDecisionAction: vi.fn() }));

vi.mock('react', async (original) => ({
  ...(await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks),
  // A transition that is pending for as long as what it started is running.
  useTransition: () => [tx.pending, (run: () => unknown) => {
    tx.pending = true;
    void Promise.resolve(run()).finally(() => { tx.pending = false; });
  }],
}));
vi.mock('@/app/(app)/dashboard/family-digital-twin/actions', () => actions);
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { DecisionSimulator } = await import('@/components/twin/decision-simulator');

const t = (key: string) => translate(SOURCE_MESSAGES, key);

const MEMBERS = [
  { id: 'member-ada', display_name: 'Ada' },
  { id: 'member-ben', display_name: 'Ben' },
];
const BUDGETS = ['Groceries', 'Vacation'];

const CLEAR: SimResult = {
  verdict: 'clear',
  headline: 'Swim meet fits cleanly.',
  impacts: [{ severity: 'ok', title: 'No conflicts', detail: 'The afternoon is free.' }],
};
const TIGHT: SimResult = {
  verdict: 'tight',
  headline: 'It fits, but only just.',
  impacts: [{ severity: 'caution', title: 'Only 10 min before “Piano”' }],
};
const CLASH: SimResult = {
  verdict: 'conflict',
  headline: 'Swim meet collides with 1 thing.',
  impacts: [{ severity: 'blocker', title: 'Overlaps “Dentist”', detail: 'One of these would have to move.' }],
  // What simulateCommitment marks on a verdict the calendar can fix.
  rearrange: true,
};

let props: { members: typeof MEMBERS; budgetCategories: string[] };
const card = () => render(h.hooks, createElement(DecisionSimulator, props));

/** A label's own words: its text without the field it wraps. */
const ownText = (label: Node) => [label.props.children].flat()
  .filter((child): child is string => typeof child === 'string').join('').trim();

/** The one field a label with these words wraps, so the words are its accessible name. */
function field(tree: ReactNode, name: string, type: 'input' | 'select'): Node {
  const labels = nodes(tree).filter((node) => node.type === 'label' && ownText(node) === name);
  expect(labels).toHaveLength(1);
  const fields = nodes(labels[0].props.children as ReactNode).filter((node) => node.type === 'input' || node.type === 'select');
  expect(fields).toHaveLength(1);
  expect(fields[0].type).toBe(type);
  return fields[0];
}
const labelNames = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'label').map(ownText);
const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
const simulateButton = (tree: ReactNode) => byName(tree, t('decisionSimulator.simulate'), 'button');
const commitmentTab = (tree: ReactNode) => byName(tree, t('decisionSimulator.addACommitment'), 'button');
const spendTab = (tree: ReactNode) => byName(tree, t('decisionSimulator.aBigSpend'), 'button');
const lastInput = () => actions.simulateDecisionAction.mock.calls.at(-1)![0];

/** Press Simulate and hand back what the action was sent. */
async function simulate() {
  const before = actions.simulateDecisionAction.mock.calls.length;
  await click(simulateButton(card()));
  expect(actions.simulateDecisionAction).toHaveBeenCalledTimes(before + 1);
  return lastInput();
}

const COMMITMENT_LABELS = ['Who', t('decisionSimulator.what'), 'Day', t('decisionSimulator.start'), t('decisionSimulator.minutes'), t('decisionSimulator.repeatForWeeks')];
const SPEND_LABELS = [t('decisionSimulator.budget'), t('decisionSimulator.amount'), t('decisionSimulator.whatForOptional')];

beforeEach(() => {
  resetHookSlots(h.hooks);
  tx.pending = false;
  h.timeZone = 'UTC';
  props = { members: MEMBERS, budgetCategories: BUDGETS };
  actions.simulateDecisionAction.mockReset().mockResolvedValue(CLEAR);
});

describe('the decision simulator', () => {
  it('opens on the commitment tab under its heading, with three buttons and nothing simulated', () => {
    const tree = card();
    expect(text(tree)).toContain(t('decisionSimulator.decisionSimulator'));
    expect(text(tree)).toContain(t('decisionSimulator.tryADecisionBeforeYouMake'));
    expect(buttons(tree)).toEqual([commitmentTab(tree), spendTab(tree), simulateButton(tree)]);
    expect(labelNames(tree)).toEqual(COMMITMENT_LABELS);
    expect(actions.simulateDecisionAction).not.toHaveBeenCalled();
  });

  it('CONTROL-56646AA116E5 the "A big spend" tab swaps in the budget, amount and what-for fields and clears the last verdict', async () => {
    await simulate();
    expect(text(card())).toContain(CLEAR.headline);

    await click(spendTab(card()));
    const tree = card();
    expect(labelNames(tree)).toEqual(SPEND_LABELS);
    expect(text(tree)).not.toContain(CLEAR.headline);
    expect(String(spendTab(tree).props.className)).toContain('bg-brand');
    expect(String(commitmentTab(tree).props.className)).not.toContain('bg-brand');

    // The tab decides what Simulate sends.
    expect(await simulate()).toEqual({ kind: 'spend', category: 'Groceries', amountDollars: 0, label: '' });
  });

  it('CONTROL-462385C3EF03 the "Add a commitment" tab brings the commitment fields back and clears the last verdict', async () => {
    await click(spendTab(card()));
    actions.simulateDecisionAction.mockResolvedValue(TIGHT);
    await simulate();
    expect(text(card())).toContain(TIGHT.headline);
    expect(labelNames(card())).toEqual(SPEND_LABELS);

    await click(commitmentTab(card()));
    const tree = card();
    expect(labelNames(tree)).toEqual(COMMITMENT_LABELS);
    expect(text(tree)).not.toContain(TIGHT.headline);
    expect(String(commitmentTab(tree).props.className)).toContain('bg-brand');
    expect(String(spendTab(tree).props.className)).not.toContain('bg-brand');
    expect((await simulate()).kind).toBe('commitment');
  });

  it('CONTROL-0DFC23149914 CONTROL-48F56C99EFD6 the Who select lists every member and sends the one picked, by id and by name', async () => {
    const who = field(card(), 'Who', 'select');
    const options = nodes(who.props.children as ReactNode).filter((node) => node.type === 'option');
    expect(options.map((option) => [option.props.value, text(option)])).toEqual([['member-ada', 'Ada'], ['member-ben', 'Ben']]);
    expect(who.props.value).toBe('member-ada');

    change(who, 'member-ben');
    expect(field(card(), 'Who', 'select').props.value).toBe('member-ben');
    const sent = await simulate();
    expect(sent.memberId).toBe('member-ben');
    expect(sent.memberName).toBe('Ben');
  });

  it('CONTROL-A08976A42CAC CONTROL-763F4FD03376 the What input takes the commitment title and sends it', async () => {
    const what = field(card(), t('decisionSimulator.what'), 'input');
    expect(what.props.value).toBe('');
    expect(what.props.placeholder).toBe(t('decisionSimulator.soccerTournament'));

    change(what, 'Regional swim meet');
    expect(field(card(), t('decisionSimulator.what'), 'input').props.value).toBe('Regional swim meet');
    expect((await simulate()).title).toBe('Regional swim meet');
  });

  it('CONTROL-710A30BBE747 CONTROL-543FD6C1B692 the Day input is a date picker whose day moves the start that is sent', async () => {
    const day = field(card(), 'Day', 'input');
    expect(day.props.type).toBe('date');
    expect(day.props.value).toBe('');
    // No day yet: there is no start to send.
    expect((await simulate()).startsAt).toBe('');

    change(field(card(), 'Day', 'input'), '2026-12-21');
    expect(field(card(), 'Day', 'input').props.value).toBe('2026-12-21');
    const first = Date.parse((await simulate()).startsAt);
    change(field(card(), 'Day', 'input'), '2026-12-24');
    const second = Date.parse((await simulate()).startsAt);
    expect(second - first).toBe(3 * 86_400_000);
  });

  it('CONTROL-DFAF64A3AA0C CONTROL-078624866AA7 the Start input is a time picker, 16:00 at first, whose time moves the start that is sent', async () => {
    change(field(card(), 'Day', 'input'), '2026-12-21');
    const start = field(card(), t('decisionSimulator.start'), 'input');
    expect(start.props.type).toBe('time');
    expect(start.props.value).toBe('16:00');
    const first = Date.parse((await simulate()).startsAt);

    change(field(card(), t('decisionSimulator.start'), 'input'), '17:30');
    expect(field(card(), t('decisionSimulator.start'), 'input').props.value).toBe('17:30');
    const second = Date.parse((await simulate()).startsAt);
    expect(second - first).toBe(90 * 60_000);
  });

  it('CONTROL-8320489E80DB CONTROL-FBC977B317B6 the Minutes input steps in quarter hours from 60 and sends the length as a number', async () => {
    const minutes = field(card(), t('decisionSimulator.minutes'), 'input');
    expect(minutes.props).toMatchObject({ type: 'number', min: 15, step: 15, value: 60 });

    change(minutes, '45');
    expect(field(card(), t('decisionSimulator.minutes'), 'input').props.value).toBe(45);
    expect((await simulate()).durationMin).toBe(45);
  });

  it('CONTROL-E0A4003FAE05 CONTROL-E872CBDAD26F the "Repeat for (weeks)" input runs from 1 to 52 and sends the number of weeks', async () => {
    const weeks = field(card(), t('decisionSimulator.repeatForWeeks'), 'input');
    expect(weeks.props).toMatchObject({ type: 'number', min: 1, max: 52, value: 1 });

    change(weeks, '6');
    expect(field(card(), t('decisionSimulator.repeatForWeeks'), 'input').props.value).toBe(6);
    expect((await simulate()).weeks).toBe(6);
  });

  it('CONTROL-8D05430E5B5B CONTROL-5FEC51E4EA53 the Budget select lists the family budgets and sends the one picked', async () => {
    await click(spendTab(card()));
    const budget = field(card(), t('decisionSimulator.budget'), 'select');
    const options = nodes(budget.props.children as ReactNode).filter((node) => node.type === 'option');
    expect(options.map((option) => [option.props.value, text(option)])).toEqual([['Groceries', 'Groceries'], ['Vacation', 'Vacation']]);
    expect(budget.props.value).toBe('Groceries');

    change(budget, 'Vacation');
    expect(field(card(), t('decisionSimulator.budget'), 'select').props.value).toBe('Vacation');
    expect((await simulate()).category).toBe('Vacation');
  });

  it('CONTROL-EA638819583A with no budgets yet, the Budget field is a text input and sends the category typed', async () => {
    props = { members: MEMBERS, budgetCategories: [] };
    await click(spendTab(card()));
    const budget = field(card(), t('decisionSimulator.budget'), 'input');
    expect(budget.props.value).toBe('');
    expect(budget.props.placeholder).toBe(t('decisionSimulator.vacation'));

    change(budget, 'Camping gear');
    expect(field(card(), t('decisionSimulator.budget'), 'input').props.value).toBe('Camping gear');
    expect((await simulate()).category).toBe('Camping gear');
  });

  it('CONTROL-596F8ABB3A39 CONTROL-41FD7C2E3B41 the Amount input takes dollars and cents and sends them as a number', async () => {
    await click(spendTab(card()));
    const amount = field(card(), t('decisionSimulator.amount'), 'input');
    expect(amount.props).toMatchObject({ type: 'number', min: 0, value: '' });

    change(amount, '412.50');
    expect(field(card(), t('decisionSimulator.amount'), 'input').props.value).toBe('412.50');
    expect((await simulate()).amountDollars).toBe(412.5);
  });

  it('CONTROL-1CDCF7C77751 CONTROL-47FAFA20EA60 the "What for (optional)" input sends the purchase label', async () => {
    await click(spendTab(card()));
    const whatFor = field(card(), t('decisionSimulator.whatForOptional'), 'input');
    expect(whatFor.props.value).toBe('');
    expect(whatFor.props.placeholder).toBe(t('decisionSimulator.twoExtraNights'));

    change(whatFor, 'Two more nights at the lake');
    expect(field(card(), t('decisionSimulator.whatForOptional'), 'input').props.value).toBe('Two more nights at the lake');
    expect((await simulate()).label).toBe('Two more nights at the lake');
  });

  it('CONTROL-F0420618EDBB the Simulate button sends the whole commitment once, is busy while it runs, then shows the verdict and each impact', async () => {
    let answer!: (result: SimResult) => void;
    actions.simulateDecisionAction.mockReturnValue(new Promise<SimResult>((resolve) => { answer = resolve; }));
    change(field(card(), 'Who', 'select'), 'member-ben');
    change(field(card(), t('decisionSimulator.what'), 'input'), 'Regional swim meet');
    change(field(card(), t('decisionSimulator.minutes'), 'input'), '90');
    change(field(card(), t('decisionSimulator.repeatForWeeks'), 'input'), '4');

    const idle = simulateButton(card());
    expect(idle.props.disabled).toBe(false);
    expect(nodes(idle).some((node) => node.type === FlaskConical)).toBe(true);
    expect(nodes(idle).some((node) => node.type === Loader2)).toBe(false);

    await click(idle);
    expect(actions.simulateDecisionAction).toHaveBeenCalledTimes(1);
    expect(lastInput()).toEqual({
      kind: 'commitment', memberId: 'member-ben', memberName: 'Ben', title: 'Regional swim meet', startsAt: '', durationMin: 90, weeks: 4,
    });
    // In flight: the button cannot be pressed twice, and spins.
    const busy = simulateButton(card());
    expect(busy.props.disabled).toBe(true);
    expect(nodes(busy).some((node) => node.type === Loader2)).toBe(true);
    expect(text(card())).not.toContain(TIGHT.headline);

    answer(TIGHT);
    await settle();
    const tree = card();
    expect(simulateButton(tree).props.disabled).toBe(false);
    expect(text(tree)).toContain('Tight');
    expect(text(tree)).toContain(TIGHT.headline);
    expect(text(tree)).toContain('Only 10 min before “Piano”');
  });

  it('CONTROL-F0420618EDBB a clear verdict shows its headline with each impact and its detail', async () => {
    await simulate();
    const tree = card();
    expect(text(tree)).toContain('Clear');
    expect(text(tree)).toContain(CLEAR.headline);
    const impacts = nodes(tree).filter((node) => node.type === 'li').map((node) => text(node));
    expect(impacts).toEqual(['No conflicts — The afternoon is free.']);
  });

  it('CONTROL-F0420618EDBB a run that cannot reach the server says so on the card and leaves the button ready to try again', async () => {
    actions.simulateDecisionAction.mockRejectedValue(new Error('network down'));
    await simulate();
    const tree = card();
    expect(text(tree)).toContain('Could not run the simulation. Try again.');
    expect(simulateButton(tree).props.disabled).toBe(false);

    actions.simulateDecisionAction.mockResolvedValue(CLEAR);
    await simulate();
    expect(text(card())).toContain(CLEAR.headline);
    expect(text(card())).not.toContain('Could not run the simulation. Try again.');
  });

  it('CONTROL-485FE6B41299 a commitment that clashes offers one link to the calendar, and a clear one offers none', async () => {
    actions.simulateDecisionAction.mockResolvedValue(CLASH);
    change(field(card(), t('decisionSimulator.what'), 'input'), 'Swim meet');
    change(field(card(), 'Day', 'input'), '2026-12-21');
    await simulate();
    const tree = card();
    expect(text(tree)).toContain('Conflict');
    expect(text(tree)).toContain(CLASH.headline);
    expect(text(tree)).toContain('Overlaps “Dentist” — One of these would have to move.');
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    const calendar = byName(tree, t('decisionSimulator.openTheCalendarToRearrange'), 'a');
    expect(calendar).toBe(links[0]);
    expect(calendar.props.href).toBe('/dashboard/calendar');
    expect(existsSync('app/(app)/dashboard/calendar/page.tsx')).toBe(true);
    // The arrow is decoration beside the words, not a second name.
    expect(nodes(calendar).some((node) => node.type === ArrowRight)).toBe(true);

    actions.simulateDecisionAction.mockResolvedValue(CLEAR);
    await simulate();
    expect(nodes(card()).filter((node) => node.type === 'a')).toHaveLength(0);
    expect(allByName(card(), t('decisionSimulator.openTheCalendarToRearrange'))).toHaveLength(0);
  });

  it('CONTROL-543FD6C1B692 CONTROL-078624866AA7 the day and time typed are read on the family clock, whatever zone the device is in', async () => {
    h.timeZone = 'America/New_York';
    change(field(card(), 'Day', 'input'), '2026-12-24');
    // 16:00 in New York in December is 21:00 UTC.
    expect((await simulate()).startsAt).toBe('2026-12-24T21:00:00.000Z');

    change(field(card(), t('decisionSimulator.start'), 'input'), '07:15');
    expect((await simulate()).startsAt).toBe('2026-12-24T12:15:00.000Z');

    // A July day is on daylight time: the same reading is an hour earlier in UTC.
    change(field(card(), 'Day', 'input'), '2026-07-04');
    expect((await simulate()).startsAt).toBe('2026-07-04T11:15:00.000Z');
  });

  it('CONTROL-078624866AA7 a cleared Start time is sent as no start, so the server can ask for one, instead of the button doing nothing', async () => {
    actions.simulateDecisionAction.mockResolvedValue({
      verdict: 'conflict', headline: 'Fill in a title, time and duration to simulate.', impacts: [{ severity: 'blocker', title: 'Incomplete decision' }],
    } satisfies SimResult);
    change(field(card(), t('decisionSimulator.what'), 'input'), 'Swim meet');
    change(field(card(), 'Day', 'input'), '2026-12-24');
    change(field(card(), t('decisionSimulator.start'), 'input'), '');
    expect(field(card(), t('decisionSimulator.start'), 'input').props.value).toBe('');

    expect((await simulate()).startsAt).toBe('');
    expect(text(card())).toContain('Fill in a title, time and duration to simulate.');
  });

  it('CONTROL-485FE6B41299 a commitment the server refuses for any reason but a clash (blank fields, an unreadable schedule) shows no link to the calendar', async () => {
    // The two refusals simulateDecisionAction gives a commitment before it simulates anything.
    const refusals: SimResult[] = [
      { verdict: 'conflict', headline: 'Fill in a title, time and duration to simulate.', impacts: [{ severity: 'blocker', title: 'Incomplete decision' }] },
      { verdict: 'conflict', headline: t('digitalTwin.couldNotReadTheSchedule'), impacts: [{ severity: 'blocker', title: t('digitalTwin.scheduleUnavailable') }] },
    ];
    change(field(card(), t('decisionSimulator.what'), 'input'), 'Swim meet');
    change(field(card(), 'Day', 'input'), '2026-12-24');
    for (const refusal of refusals) {
      actions.simulateDecisionAction.mockResolvedValue(refusal);
      await simulate();
      const tree = card();
      expect(text(tree)).toContain(refusal.headline);
      expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(0);
    }
  });

  it('CONTROL-485FE6B41299 the simulation marks a commitment for rearranging only when it overlaps the calendar', () => {
    const ctx = { memberEvents: [{ id: 'e1', title: 'Dentist', startsAt: '2026-12-24T16:30:00Z', endsAt: '2026-12-24T17:30:00Z', allDay: false }], budgets: [], timeZone: 'UTC' };
    const commitment = { kind: 'commitment' as const, memberName: 'Ada', title: 'Swim meet', durationMin: 60 };
    expect(simulateDecision({ ...commitment, startsAt: '2026-12-24T16:00:00Z' }, ctx)).toMatchObject({ verdict: 'conflict', rearrange: true });
    expect(simulateDecision({ ...commitment, startsAt: '2026-12-24T19:00:00Z' }, ctx).rearrange).toBeUndefined();
    expect(simulateDecision({ ...commitment, startsAt: 'not a time' }, ctx)).toMatchObject({ verdict: 'conflict' });
    expect(simulateDecision({ ...commitment, startsAt: 'not a time' }, ctx).rearrange).toBeUndefined();
  });

  it('CONTROL-485FE6B41299 a spend that breaks the budget shows the conflict without a link to the calendar', async () => {
    actions.simulateDecisionAction.mockResolvedValue({
      verdict: 'conflict', headline: 'This puts Vacation over budget.', impacts: [{ severity: 'blocker', title: 'Over by $120' }],
    } satisfies SimResult);
    await click(spendTab(card()));
    change(field(card(), t('decisionSimulator.amount'), 'input'), '900');
    await simulate();
    const tree = card();
    expect(text(tree)).toContain('This puts Vacation over budget.');
    expect(text(tree)).toContain('Over by $120');
    expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(0);
  });

  it('CONTROL-485FE6B41299 a run that could not reach the server shows its message without a link to the calendar', async () => {
    actions.simulateDecisionAction.mockRejectedValue(new Error('network down'));
    change(field(card(), t('decisionSimulator.what'), 'input'), 'Swim meet');
    change(field(card(), 'Day', 'input'), '2026-12-24');
    await simulate();
    const tree = card();
    expect(text(tree)).toContain('Could not run the simulation. Try again.');
    expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(0);

    // The next run that does clash gets its link back.
    actions.simulateDecisionAction.mockResolvedValue(CLASH);
    await simulate();
    expect(byName(card(), t('decisionSimulator.openTheCalendarToRearrange'), 'a').props.href).toBe('/dashboard/calendar');
  });
});
