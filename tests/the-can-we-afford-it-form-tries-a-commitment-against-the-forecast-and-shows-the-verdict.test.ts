// components/finance/affordability-scenario.tsx — the Family CFO's "Can we
// afford it?" form. The person names a commitment (what, how much, when, how
// often), presses "Check it", and the server action tries it against the
// 12-week forecast; the answer is a verdict chip, the lowest balance before and
// after, a sentence against the buffer, and two links onward. Nothing is saved.
//
// The REAL AffordabilityScenario, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the server action, the locale provider
// (the real en-US catalogue), next/link, and the browser location that a
// step-up refusal navigates.
import { createElement, type ReactNode } from 'react';
import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { Loader2 } from 'lucide-react';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { AffordabilityResult } from '@/lib/finance/timeline';
import { byName, change, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const x = vi.hoisted(() => ({
  assess: null as unknown as Mock,
  /** What escaped a transition: in the browser, the route error page. */
  escaped: [] as unknown[],
}));

// `useTransition` as React runs an async action: pending until the action's
// promise settles. The shared harness's version is never pending, and the
// submit button's disabled state is `pending`.
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [running, setRunning] = react.useState(0);
      return [running > 0, (action: () => unknown) => {
        setRunning((n) => n + 1);
        void Promise.resolve().then(action).catch((cause: unknown) => { x.escaped.push(cause); }).finally(() => setRunning((n) => n - 1));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/app/(app)/dashboard/family-cfo/actions', () => ({
  assessAffordabilityAction: (...args: unknown[]) => x.assess(...args),
}));

const { AffordabilityScenario } = await import('@/components/finance/affordability-scenario');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const NOW = new Date('2026-10-10T12:00:00Z');
const DEFAULT_DATE = '2026-10-24';
const location = { assign: vi.fn(), pathname: '/dashboard/family-cfo', search: '' };

function view(buffer = 500): ReactNode {
  return render(h.hooks, createElement(AffordabilityScenario, { buffer }));
}

/** The label whose own caption is `key`, and the one control it wraps. */
function field(tree: ReactNode, key: string): { label: Node; control: Node } {
  const labels = nodes(tree).filter((node) => node.type === 'label'
    && (node.props.children as ReactNode[])[0] === t(key));
  expect(labels).toHaveLength(1);
  const controls = nodes(labels[0].props.children as ReactNode).filter((node) => node.type === 'input' || node.type === 'select');
  expect(controls).toHaveLength(1);
  return { label: labels[0], control: controls[0] };
}

function theForm(tree: ReactNode): Node {
  const forms = nodes(tree).filter((node) => node.type === 'form');
  expect(forms).toHaveLength(1);
  return forms[0];
}

function checkButton(tree: ReactNode): Node {
  const buttons = nodes(tree).filter((node) => node.type === 'button');
  expect(buttons).toHaveLength(1);
  return buttons[0];
}

/** Submit the way pressing Enter or the submit button does: the form's own onSubmit. */
async function submitForm(tree: ReactNode): Promise<{ prevented: boolean }> {
  let prevented = false;
  await (theForm(tree).props.onSubmit as (event: unknown) => unknown)({ preventDefault: () => { prevented = true; }, currentTarget: {} });
  await settle();
  await settle();
  return { prevented };
}

const alertText = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map(text);

function result(overrides: Partial<AffordabilityResult> = {}): AffordabilityResult {
  return {
    verdict: 'ok',
    buffer: 500,
    scenario: { label: 'Bunk beds', date: '2026-11-06', total: 1250, occurrences: 1, recurring: false },
    before: { lowestBalance: 6200, lowestBalanceWeek: '2026-11-02' },
    after: { lowestBalance: 4950, lowestBalanceWeek: '2026-11-09' },
    headroom: 4450,
    maxAffordable: 5700,
    ...overrides,
  };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  x.escaped = [];
  x.assess = vi.fn(async () => ({ ok: true, result: result() }));
  location.assign.mockReset();
  vi.stubGlobal('window', { location });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(x.escaped).toEqual([]);
});

describe('the "Can we afford it?" form', () => {
  it('CONTROL-9B2FEF0C9A74 submitting the form stops the page load and tries the typed commitment against the forecast, then shows the verdict', async () => {
    let tree = view();
    expect(text(tree)).toContain(t('affordabilityScenario.canWeAffordIt'));
    expect(text(tree)).toContain(t('affordabilityScenario.tryACommitmentAgainstThe', { buffer: '$500' }));

    change(field(tree, 'affordabilityScenario.what').control, 'Bunk beds');
    change(field(tree, 'affordabilityScenario.amount').control, '1250');
    change(field(tree, 'affordabilityScenario.when').control, '2026-11-06');
    tree = view();

    const { prevented } = await submitForm(tree);
    expect(prevented).toBe(true);
    expect(x.assess).toHaveBeenCalledTimes(1);
    expect(x.assess).toHaveBeenCalledWith({ label: 'Bunk beds', amountDollars: 1250, date: '2026-11-06', recurrence: 'once' });

    tree = view();
    const screen = text(tree);
    expect(screen).toContain(t('affordabilityScenario.verdictOk'));
    expect(screen).toContain(t('affordabilityScenario.onceOnDate', { date: 'Nov 6' }));
    expect(screen).toContain('$6,200');
    expect(screen).toContain('$4,950');
    expect(screen).toContain(t('affordabilityScenario.wkOf', { week: 'Nov 2' }));
    expect(screen).toContain(t('affordabilityScenario.wkOf', { week: 'Nov 9' }));
    expect(screen).toContain(t('affordabilityScenario.yesYouStayAboveYour', { headroom: '$4,450', buffer: '$500' }));
    // "ok" carries no "up to …" line: the cap is only offered when it matters.
    expect(screen).not.toContain(t('affordabilityScenario.upToAmountKeepsYourBuffer', { amount: '$5,700' }));
    expect(alertText(tree)).toEqual([]);
  });

  it('CONTROL-9B2FEF0C9A74 submitting with no amount, a zero amount, or a cleared date shows the reason and asks the server nothing', async () => {
    let tree = view();
    await submitForm(tree);
    tree = view();
    expect(alertText(tree)).toEqual([t('affordabilityScenario.enterAnAmountAboveZero')]);

    change(field(tree, 'affordabilityScenario.amount').control, '0');
    tree = view();
    await submitForm(tree);
    tree = view();
    expect(alertText(tree)).toEqual([t('affordabilityScenario.enterAnAmountAboveZero')]);

    change(field(tree, 'affordabilityScenario.amount').control, '75');
    change(field(tree, 'affordabilityScenario.when').control, '');
    tree = view();
    await submitForm(tree);
    tree = view();
    expect(alertText(tree)).toEqual([t('affordabilityScenario.pickTheDateItWouldLand')]);
    expect(x.assess).not.toHaveBeenCalled();
  });

  it('CONTROL-9B2FEF0C9A74 a refusal shows its message, clears an earlier verdict, and a step-up refusal goes to the code page and back here', async () => {
    let tree = view();
    change(field(tree, 'affordabilityScenario.amount').control, '300');
    tree = view();
    await submitForm(tree);
    tree = view();
    expect(text(tree)).toContain(t('affordabilityScenario.verdictOk'));

    x.assess.mockResolvedValueOnce({ ok: false, error: 'Enter your code first.', stepUp: '/auth/step-up' });
    await submitForm(tree);
    tree = view();
    expect(alertText(tree)).toEqual(['Enter your code first.']);
    expect(text(tree)).not.toContain(t('affordabilityScenario.verdictOk'));
    expect(location.assign).toHaveBeenCalledTimes(1);
    expect(String(location.assign.mock.calls[0][0])).toContain(`next=${encodeURIComponent('/dashboard/family-cfo')}`);
  });

  it('CONTROL-9B2FEF0C9A74 an action that throws shows "could not check" instead of a stale or blank answer', async () => {
    let tree = view();
    change(field(tree, 'affordabilityScenario.amount').control, '300');
    tree = view();
    await submitForm(tree);
    x.assess.mockRejectedValueOnce(new Error('network down'));
    tree = view();
    await submitForm(tree);
    tree = view();
    expect(alertText(tree)).toEqual([t('affordabilityScenario.couldNotCheckThatTryAgain')]);
    expect(text(tree)).not.toContain(t('affordabilityScenario.verdictOk'));
  });

  it('CONTROL-9D1CBF353A03 CONTROL-918D0B3DFD42 the "What" field is labelled and the typed name is what the server is asked about', async () => {
    let tree = view();
    const { label, control } = field(tree, 'affordabilityScenario.what');
    expect(text(label)).toBe(t('affordabilityScenario.what'));
    expect(control.type).toBe('input');
    expect(control.props.type).toBeUndefined();
    expect(control.props.placeholder).toBe(t('affordabilityScenario.newCarSeat'));
    expect(control.props.value).toBe('');

    change(control, 'Piano lessons');
    change(field(tree, 'affordabilityScenario.amount').control, '60');
    tree = view();
    expect(field(tree, 'affordabilityScenario.what').control.props.value).toBe('Piano lessons');
    await submitForm(tree);
    expect(x.assess).toHaveBeenCalledWith(expect.objectContaining({ label: 'Piano lessons' }));
  });

  it('CONTROL-7BC616AB04EB CONTROL-C637AAB4C3A1 the "Amount ($)" field is a labelled decimal number input and its value goes to the server as dollars', async () => {
    let tree = view();
    const { label, control } = field(tree, 'affordabilityScenario.amount');
    expect(text(label)).toBe(t('affordabilityScenario.amount'));
    expect(control.props.type).toBe('number');
    expect(control.props.inputMode).toBe('decimal');
    expect(control.props.min).toBe(0);
    expect(control.props.value).toBe('');

    change(control, '412.5');
    tree = view();
    expect(field(tree, 'affordabilityScenario.amount').control.props.value).toBe('412.5');
    await submitForm(tree);
    expect(x.assess).toHaveBeenCalledWith(expect.objectContaining({ amountDollars: 412.5 }));
  });

  it('CONTROL-8051FB7DDA34 CONTROL-6DC0889FBA67 the "When" field is a labelled date that starts two weeks out and the picked date is the one tried', async () => {
    let tree = view();
    const { label, control } = field(tree, 'affordabilityScenario.when');
    expect(text(label)).toBe(t('affordabilityScenario.when'));
    expect(control.props.type).toBe('date');
    expect(control.props.value).toBe(DEFAULT_DATE);

    change(control, '2026-12-01');
    change(field(tree, 'affordabilityScenario.amount').control, '90');
    tree = view();
    expect(field(tree, 'affordabilityScenario.when').control.props.value).toBe('2026-12-01');
    await submitForm(tree);
    expect(x.assess).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-12-01' }));
  });

  it('CONTROL-13AA0A944A9E CONTROL-64942A6D3153 the "Repeats" select offers once, weekly, monthly and yearly, and a picked cadence is tried and described as recurring', async () => {
    let tree = view();
    const { label, control } = field(tree, 'affordabilityScenario.repeats');
    expect(control.type).toBe('select');
    expect(text(label).startsWith(t('affordabilityScenario.repeats'))).toBe(true);
    const options = nodes(control.props.children as ReactNode).filter((node) => node.type === 'option');
    expect(options.map((o) => [o.props.value, text(o)])).toEqual([
      ['once', t('affordabilityScenario.once')],
      ['weekly', t('affordabilityScenario.everyWeek')],
      ['monthly', t('affordabilityScenario.everyMonth')],
      ['yearly', t('affordabilityScenario.everyYear')],
    ]);
    expect(control.props.value).toBe('once');

    change(control, 'monthly');
    change(field(tree, 'affordabilityScenario.amount').control, '120');
    tree = view();
    expect(field(tree, 'affordabilityScenario.repeats').control.props.value).toBe('monthly');
    x.assess.mockResolvedValueOnce({
      ok: true,
      result: result({
        verdict: 'tight',
        scenario: { label: 'Gym', date: DEFAULT_DATE, total: 360, occurrences: 3, recurring: true },
        after: { lowestBalance: 800, lowestBalanceWeek: null },
        headroom: 300,
        maxAffordable: 1900,
      }),
    });
    await submitForm(tree);
    expect(x.assess).toHaveBeenCalledWith(expect.objectContaining({ recurrence: 'monthly', amountDollars: 120 }));

    tree = view();
    const screen = text(tree);
    expect(screen).toContain(t('affordabilityScenario.verdictTight'));
    expect(screen).toContain(t('affordabilityScenario.nTimesInTheNext12Weeks', { count: 3, total: '$360' }));
    expect(screen).toContain(t('affordabilityScenario.itFitsButOnlyLeaves', { headroom: '$300', buffer: '$500' }));
    expect(screen).toContain(t('affordabilityScenario.upToAmountKeepsYourBuffer', { amount: '$1,900' }));
  });

  it('CONTROL-37E0E5A3913B the "Check it" button is the form\'s submit, is disabled with a spinner while the check runs, and re-enables with the verdict', async () => {
    let tree = view();
    const button = checkButton(tree);
    expect(byName(tree, t('affordabilityScenario.checkIt'), 'button')).toBe(button);
    expect(button.props.type).toBe('submit');
    expect(nodes(theForm(tree).props.children as ReactNode)).toContain(button);
    expect(button.props.disabled).toBe(false);

    let answer!: (value: unknown) => void;
    x.assess.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    change(field(tree, 'affordabilityScenario.amount').control, '2500');
    tree = view();
    await submitForm(tree);
    tree = view();
    expect(checkButton(tree).props.disabled).toBe(true);
    expect(nodes(checkButton(tree)).some((node) => node.type === Loader2)).toBe(true);

    answer({
      ok: true,
      result: result({
        verdict: 'breaches',
        after: { lowestBalance: 120, lowestBalanceWeek: '2026-10-26' },
        headroom: -380,
        maxAffordable: 2120,
      }),
    });
    await settle();
    await settle();
    tree = view();
    expect(checkButton(tree).props.disabled).toBe(false);
    expect(nodes(checkButton(tree)).some((node) => node.type === Loader2)).toBe(false);
    const screen = text(tree);
    expect(screen).toContain(t('affordabilityScenario.verdictBreaches'));
    expect(screen).toContain(t('affordabilityScenario.thatWouldTakeYouUnderYour', { buffer: '$500', short: '$380' }));
    expect(screen).toContain(t('affordabilityScenario.upToAmountKeepsYourBuffer', { amount: '$2,120' }));
  });

  it('CONTROL-37E0E5A3913B a commitment beyond the horizon gets the neutral "not in this horizon" answer, never a green yes', async () => {
    x.assess.mockResolvedValueOnce({
      ok: true,
      result: result({
        verdict: 'not_assessed',
        scenario: { label: 'Car', date: '2027-06-01', total: 0, occurrences: 0, recurring: false },
        after: { lowestBalance: 6200, lowestBalanceWeek: '2026-11-02' },
        headroom: 5700,
        maxAffordable: null,
      }),
    });
    let tree = view();
    change(field(tree, 'affordabilityScenario.amount').control, '9000');
    change(field(tree, 'affordabilityScenario.when').control, '2027-06-01');
    tree = view();
    expect(checkButton(tree).props.type).toBe('submit');
    await submitForm(tree);
    tree = view();
    const screen = text(tree);
    expect(screen).toContain(t('affordabilityScenario.verdictNotAssessed'));
    expect(screen).toContain(t('affordabilityScenario.thatLandsBeyondThe12Week'));
    expect(screen).toContain(t('affordabilityScenario.nothingInTheNext12Weeks'));
    expect(screen).not.toContain(t('affordabilityScenario.yesYouStayAboveYour', { headroom: '$5,700', buffer: '$500' }));
  });

  it('CONTROL-372C0FB51FBE the "See the week-by-week timeline" link under a verdict goes to the money timeline', async () => {
    let tree = view();
    expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(0);
    change(field(tree, 'affordabilityScenario.amount').control, '300');
    tree = view();
    await submitForm(tree);
    tree = view();
    const link = byName(tree, t('affordabilityScenario.seeTheWeekByWeekTimeline'), 'a');
    expect(link.props.href).toBe('/dashboard/money-timeline');
    expect(existsSync('app/(app)/dashboard/money-timeline/page.tsx')).toBe(true);
  });

  it('CONTROL-84D8D94321CA the "Check it against a budget category" link under a verdict goes to the digital twin, which offers budget categories', async () => {
    let tree = view();
    change(field(tree, 'affordabilityScenario.amount').control, '300');
    tree = view();
    await submitForm(tree);
    tree = view();
    const link = byName(tree, t('affordabilityScenario.checkItAgainstABudget'), 'a');
    expect(link.props.href).toBe('/dashboard/family-digital-twin');
    expect(existsSync('app/(app)/dashboard/family-digital-twin/page.tsx')).toBe(true);
    expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(2);
  });
});
