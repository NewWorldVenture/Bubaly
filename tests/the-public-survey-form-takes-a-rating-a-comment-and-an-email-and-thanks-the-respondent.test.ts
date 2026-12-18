// app/s/[slug]/survey-form.tsx — the public feedback survey at /s/<slug>,
// mounted by app/s/[slug]/page.tsx for an active survey. A respondent (no
// sign-in) picks a score on the survey's scale, may add a comment and an email,
// and presses Submit feedback; the server action submitResponseAction records
// it and the form turns into the survey's thank-you message.
//
// The REAL SurveyForm, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: React's hooks (as slots, with a
// `useTransition` that stays pending until the action settles), the locale
// provider, and the server action.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, change, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const x = vi.hoisted(() => ({
  /** What escaped a transition: in the browser, the route error page. */
  escaped: [] as unknown[],
}));

// `useTransition` as React runs an async action: pending until the action's
// promise settles. The shared harness's version is never pending, and this
// form's Submit button is disabled while `pending`.
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [running, setRunning] = react.useState(0);
      return [running > 0, (action: () => unknown) => {
        setRunning((n) => n + 1);
        void (async () => action())().catch((cause: unknown) => { x.escaped.push(cause); }).finally(() => setRunning((n) => n - 1));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
const action = vi.hoisted(() => ({ submitResponseAction: vi.fn() }));
vi.mock('@/app/s/[slug]/actions', () => action);

const { SurveyForm } = await import('@/app/s/[slug]/survey-form');
type Props = Parameters<typeof SurveyForm>[0];

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const SURVEY: Props = {
  slug: 'clinic-visit',
  question: 'How likely are you to recommend us?',
  scaleMin: 0,
  scaleMax: 10,
  lowLabel: 'Not likely',
  highLabel: 'Very likely',
  followUp: 'What could we do better?',
  thankYou: 'Thanks, we read every answer.',
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  x.escaped = [];
  action.submitResponseAction.mockReset();
  action.submitResponseAction.mockResolvedValue({ ok: true });
});
afterEach(() => { vi.restoreAllMocks(); });

const screen = (props: Partial<Props> = {}) => render(h.hooks, createElement(SurveyForm, { ...SURVEY, ...props }));

/** The control a label names, checked to be the one that label is for. */
function field(tree: ReactNode, label: string, tag: 'input' | 'textarea'): Node {
  const labels = nodes(tree).filter((node) => node.type === 'label' && text(node) === label);
  expect(labels).toHaveLength(1);
  const controls = nodes(tree).filter((node) => node.type === tag && node.props.id === labels[0].props.htmlFor);
  expect(labels[0].props.htmlFor).toBeTruthy();
  expect(controls).toHaveLength(1);
  return controls[0];
}

/** The rating buttons, in the order they sit on screen. */
const ratings = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button' && node.props['aria-pressed'] !== undefined);
const submitButton = (tree: ReactNode) => byName(tree, t('sSurveyForm.submitFeedback'), 'button');

describe('the public survey form', () => {
  it('CONTROL-725C9A6519DD a rating button picks that score: it shows as pressed, the others do not, and Submit sends it', async () => {
    let tree = screen();
    expect(has(tree, SURVEY.question)).toBe(true);
    const buttons = ratings(tree);
    expect(buttons.map((node) => text(node))).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    expect(buttons.every((node) => node.props.type === 'button')).toBe(true);
    expect(buttons.every((node) => node.props['aria-pressed'] === false)).toBe(true);
    // The scale's ends are labelled beside it.
    expect(has(tree, 'Not likely')).toBe(true);
    expect(has(tree, 'Very likely')).toBe(true);

    await click(byName(tree, '7', 'button'));
    tree = screen();
    expect(ratings(tree).filter((node) => node.props['aria-pressed'] === true).map((node) => text(node))).toEqual(['7']);
    expect(String(byName(tree, '7', 'button').props.className)).toContain('bg-brand');

    // A second pick replaces the first.
    await click(byName(tree, '3', 'button'));
    tree = screen();
    expect(ratings(tree).filter((node) => node.props['aria-pressed'] === true).map((node) => text(node))).toEqual(['3']);

    await click(submitButton(tree));
    expect(action.submitResponseAction).toHaveBeenCalledTimes(1);
    expect(action.submitResponseAction).toHaveBeenCalledWith({ slug: 'clinic-visit', score: 3, comment: '', email: '' });
  });

  it('CONTROL-725C9A6519DD the rating buttons follow the survey\'s own scale', () => {
    const tree = screen({ scaleMin: 1, scaleMax: 5, lowLabel: null, highLabel: null });
    expect(ratings(tree).map((node) => text(node))).toEqual(['1', '2', '3', '4', '5']);
    expect(has(tree, 'Not likely')).toBe(false);
  });

  it('CONTROL-2846A93D129C the comment label shows the survey\'s follow-up question and names the comment box', () => {
    const tree = screen();
    const box = field(tree, 'What could we do better?', 'textarea');
    expect(box.props.placeholder).toBe(t('sSurveyForm.optional'));
    expect(box.props.value).toBe('');
  });

  it('CONTROL-DECCB33ABBB1 typing in the comment box sends that comment with the rating', async () => {
    let tree = screen();
    change(field(tree, 'What could we do better?', 'textarea'), 'Shorter wait at the front desk');
    tree = screen();
    expect(field(tree, 'What could we do better?', 'textarea').props.value).toBe('Shorter wait at the front desk');
    await click(byName(tree, '9', 'button'));
    await click(submitButton(screen()));
    expect(action.submitResponseAction).toHaveBeenCalledWith({
      slug: 'clinic-visit', score: 9, comment: 'Shorter wait at the front desk', email: '',
    });
  });

  it('CONTROL-A5DA8DD0B590 the email label names the email field, which is typed as an email address', () => {
    const tree = screen();
    const email = field(tree, t('sSurveyForm.emailOptional'), 'input');
    expect(email.props.type).toBe('email');
    expect(email.props.value).toBe('');
  });

  it('CONTROL-30F50CA30EDE typing an email sends it with the rating', async () => {
    let tree = screen();
    change(field(tree, t('sSurveyForm.emailOptional'), 'input'), 'ada@example.org');
    tree = screen();
    expect(field(tree, t('sSurveyForm.emailOptional'), 'input').props.value).toBe('ada@example.org');
    await click(byName(tree, '10', 'button'));
    await click(submitButton(screen()));
    expect(action.submitResponseAction).toHaveBeenCalledWith({
      slug: 'clinic-visit', score: 10, comment: '', email: 'ada@example.org',
    });
  });

  it('CONTROL-C38050D8C8F7 Submit feedback with no rating asks for one and sends nothing', async () => {
    let tree = screen();
    const button = submitButton(tree);
    expect(button.props.disabled).toBe(false);
    await click(button);
    tree = screen();
    expect(action.submitResponseAction).not.toHaveBeenCalled();
    expect(has(tree, t('surveyForm.pleaseChooseARating'))).toBe(true);

    // Choosing a rating and sending clears the prompt.
    await click(byName(tree, '5', 'button'));
    await click(submitButton(screen()));
    expect(action.submitResponseAction).toHaveBeenCalledTimes(1);
    expect(has(screen(), t('surveyForm.pleaseChooseARating'))).toBe(false);
  });

  it('CONTROL-C38050D8C8F7 Submit feedback is disabled with a spinner while sending, then shows the survey\'s thank-you', async () => {
    let release: (value: { ok: boolean }) => void = () => {};
    action.submitResponseAction.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    let tree = screen();
    await click(byName(tree, '8', 'button'));
    change(field(screen(), 'What could we do better?', 'textarea'), 'Lovely staff');
    change(field(screen(), t('sSurveyForm.emailOptional'), 'input'), 'ben@example.org');
    await click(submitButton(screen()));
    expect(action.submitResponseAction).toHaveBeenCalledWith({
      slug: 'clinic-visit', score: 8, comment: 'Lovely staff', email: 'ben@example.org',
    });

    tree = screen();
    const busy = submitButton(tree);
    expect(busy.props.disabled).toBe(true);
    expect(nodes(busy).some((node) => String(node.props.className ?? '').includes('animate-spin'))).toBe(true);

    release({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    tree = screen();
    expect(has(tree, 'Thanks, we read every answer.')).toBe(true);
    expect(has(tree, t('sSurveyForm.yourFeedbackHasBeenRecorded'))).toBe(true);
    // The form is gone: nothing left to send twice.
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(x.escaped).toEqual([]);
  });

  it('CONTROL-C38050D8C8F7 Submit feedback shows the server\'s refusal and keeps the answers to try again', async () => {
    action.submitResponseAction.mockResolvedValueOnce({ ok: false, error: 'This survey is no longer accepting responses.' });
    await click(byName(screen(), '2', 'button'));
    change(field(screen(), 'What could we do better?', 'textarea'), 'Parking');
    await click(submitButton(screen()));
    let tree = screen();
    expect(has(tree, 'This survey is no longer accepting responses.')).toBe(true);
    expect(submitButton(tree).props.disabled).toBe(false);
    expect(field(tree, 'What could we do better?', 'textarea').props.value).toBe('Parking');
    expect(ratings(tree).filter((node) => node.props['aria-pressed'] === true).map((node) => text(node))).toEqual(['2']);

    // A refusal with no message falls back to the generic one.
    action.submitResponseAction.mockResolvedValueOnce({ ok: false });
    await click(submitButton(tree));
    tree = screen();
    expect(has(tree, 'This survey is no longer accepting responses.')).toBe(false);
    expect(has(tree, t('surveyForm.somethingWentWrong'))).toBe(true);

    // The retry that succeeds thanks the respondent.
    await click(submitButton(tree));
    expect(action.submitResponseAction).toHaveBeenCalledTimes(3);
    expect(has(screen(), 'Thanks, we read every answer.')).toBe(true);
  });

  it('CONTROL-C38050D8C8F7 Submit feedback that cannot reach the server says so in the form and keeps the answers', async () => {
    action.submitResponseAction.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(screen(), '6', 'button'));
    change(field(screen(), 'What could we do better?', 'textarea'), 'Open on Saturdays');
    change(field(screen(), t('sSurveyForm.emailOptional'), 'input'), 'cy@example.org');
    await click(submitButton(screen()));
    let tree = screen();
    // The failure stays on this page: nothing escapes to the route error page.
    expect(x.escaped).toEqual([]);
    expect(has(tree, t('surveyForm.couldNotSendYourFeedback'))).toBe(true);
    expect(submitButton(tree).props.disabled).toBe(false);
    expect(field(tree, 'What could we do better?', 'textarea').props.value).toBe('Open on Saturdays');
    expect(field(tree, t('sSurveyForm.emailOptional'), 'input').props.value).toBe('cy@example.org');
    expect(ratings(tree).filter((node) => node.props['aria-pressed'] === true).map((node) => text(node))).toEqual(['6']);

    // Trying again once the connection is back sends the same answers.
    await click(submitButton(tree));
    expect(action.submitResponseAction).toHaveBeenLastCalledWith({
      slug: 'clinic-visit', score: 6, comment: 'Open on Saturdays', email: 'cy@example.org',
    });
    tree = screen();
    expect(has(tree, 'Thanks, we read every answer.')).toBe(true);
  });
});
