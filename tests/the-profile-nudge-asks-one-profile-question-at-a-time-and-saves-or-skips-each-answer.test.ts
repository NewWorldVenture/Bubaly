// components/marketing/profile-nudge.tsx — the "Personalize Bubaly" card at the
// top of Settings. It reads what the member already told us, asks the next
// unanswered and unskipped question (role → priority → household → kids →
// interests), saves a single-choice answer on tap and a multi-select answer on
// Save, skips a question on Skip, and can be dismissed for now.
//
// The REAL ProfileNudge (and its Question), rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// three server actions in app/(app)/dashboard/settings/profile-actions.ts and
// the locale provider. React's hooks are the harness slots, with a
// `useTransition` that reports pending while the transition's promise runs, as
// React's does for an async transition.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { KnownProfile } from '@/lib/marketing/progressive-profile';
import { allByName, byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => {
  const slotted = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks) as Record<string, unknown>;
  const useState = slotted.useState as (initial: unknown) => [unknown, (value: unknown) => void];
  return {
    ...slotted,
    useTransition: () => {
      const [pending, setPending] = useState(false);
      return [pending, (run: () => unknown) => {
        setPending(true);
        void Promise.resolve(run()).finally(() => setPending(false));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

type State = { known: KnownProfile; skipped: string[] };
const actions = vi.hoisted(() => ({
  getProfileStateAction: vi.fn<() => Promise<State>>(),
  saveProfileAnswerAction: vi.fn<(field: string, value: unknown) => Promise<State>>(),
  skipProfileFieldAction: vi.fn<(field: string) => Promise<State>>(),
}));
vi.mock('@/app/(app)/dashboard/settings/profile-actions', () => actions);

const { ProfileNudge } = await import('@/components/marketing/profile-nudge');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const NOTHING_YET: State = { known: {}, skipped: [] };
// Everything but interests answered: the multi-select question is next, 4 of 5 = 80%.
const ONLY_INTERESTS_LEFT: State = {
  known: { role: 'parent', top_priority: 'meals', household_size: 4, child_ages: 'school', interests: [] },
  skipped: [],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const el = createElement(ProfileNudge);
const view = (): ReactNode => render(h.hooks, el);

async function mount(state: State): Promise<ReactNode> {
  actions.getProfileStateAction.mockResolvedValueOnce(state);
  expect(view()).toBeNull(); // still loading
  await settle();
  return view();
}

const buttons = (tree: ReactNode): Node[] => nodes(tree).filter((node) => node.type === 'button');
const progress = (tree: ReactNode) => text(tree).match(/(\d+)%/)?.[1] ?? null;

beforeEach(() => {
  resetHookSlots(h.hooks);
  actions.getProfileStateAction.mockReset();
  actions.saveProfileAnswerAction.mockReset();
  actions.skipProfileFieldAction.mockReset();
});

describe('the profile nudge', () => {
  it('CONTROL-5F7FAE2F4DD8 the Dismiss for now button hides the card without saving or skipping anything', async () => {
    const tree = await mount(NOTHING_YET);
    expect(text(tree)).toContain(t('profileNudge.personalizeBubaly'));
    const dismiss = byName(tree, 'Dismiss for now', 'button');
    expect(dismiss.props['aria-label']).toBe(t('profileNudge.dismissForNow'));
    // The X glyph is the only content, so the label is the whole name.
    expect(text(dismiss)).toBe('');

    await click(dismiss);
    expect(view()).toBeNull();
    expect(actions.saveProfileAnswerAction).not.toHaveBeenCalled();
    expect(actions.skipProfileFieldAction).not.toHaveBeenCalled();
    expect(actions.getProfileStateAction).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-2D6C4CA5D871 the question shows the next question that is neither answered nor skipped, with its help and its options', async () => {
    // Role was skipped, priority answered: the household question is next.
    const tree = await mount({ known: { top_priority: 'money' }, skipped: ['role'] });
    expect(text(tree)).toContain(t('profileQuestions.householdPrompt'));
    expect(text(tree)).not.toContain(t('profileQuestions.rolePrompt'));
    expect(text(tree)).not.toContain(t('profileQuestions.priorityPrompt'));
    const options = ['householdTwo', 'householdThree', 'householdFour', 'householdFive', 'householdSixPlus'].map((key) => t(`profileQuestions.${key}`));
    expect(options).toEqual(['Just 2', '3', '4', '5', '6+']);
    for (const label of options) expect(allByName(tree, label, 'button')).toHaveLength(1);
    // Single choice: no Save button, only Skip.
    expect(allByName(tree, 'Save', 'button')).toHaveLength(0);
    expect(allByName(tree, 'Skip', 'button')).toHaveLength(1);
    expect(progress(tree)).toBe('20');

    // The kids question carries help text.
    resetHookSlots(h.hooks);
    const kids = await mount({ known: { role: 'parent', top_priority: 'meals', household_size: 3 }, skipped: [] });
    expect(text(kids)).toContain(t('profileQuestions.childAgesPrompt'));
    expect(text(kids)).toContain(t('profileQuestions.childAgesHelp'));
    expect(progress(kids)).toBe('60');
  });

  it('CONTROL-CA3A7386735B an option chip saves a single-choice answer on tap and advances, and toggles a multi-select choice without saving', async () => {
    let tree: ReactNode = await mount(NOTHING_YET);
    expect(text(tree)).toContain(t('profileQuestions.rolePrompt'));
    expect(progress(tree)).toBeNull(); // 0% shows no bar

    const pendingSave = deferred<State>();
    actions.saveProfileAnswerAction.mockReturnValueOnce(pendingSave.promise);
    const grandparent = byName(tree, t('profileQuestions.roleGrandparent'), 'button');
    expect(grandparent.props.disabled).toBe(false);
    await click(grandparent);
    expect(actions.saveProfileAnswerAction).toHaveBeenCalledTimes(1);
    expect(actions.saveProfileAnswerAction).toHaveBeenCalledWith('role', 'grandparent');

    // While the save runs every chip and Skip is disabled.
    tree = view();
    const choices = buttons(tree).filter((b) => b.props['aria-label'] === undefined);
    expect(choices).toHaveLength(5); // four roles and Skip
    for (const button of choices) expect(button.props.disabled).toBe(true);

    pendingSave.resolve({ known: { role: 'grandparent' }, skipped: [] });
    await settle();
    tree = view();
    expect(text(tree)).toContain(t('profileQuestions.priorityPrompt'));
    expect(text(tree)).not.toContain(t('profileQuestions.rolePrompt'));
    expect(progress(tree)).toBe('20');
    expect(byName(tree, t('profileQuestions.priorityCalendar'), 'button').props.disabled).toBe(false);

    // Multi-select chips toggle locally and save nothing.
    resetHookSlots(h.hooks);
    let multi: ReactNode = await mount(ONLY_INTERESTS_LEFT);
    expect(text(multi)).toContain(t('profileQuestions.interestsPrompt'));
    const isActive = (tr: ReactNode, label: string) => String(byName(tr, label, 'button').props.className).includes('bg-brand/15');
    await click(byName(multi, t('profileQuestions.interestMeals'), 'button'));
    multi = view();
    expect(isActive(multi, t('profileQuestions.interestMeals'))).toBe(true);
    expect(isActive(multi, t('profileQuestions.interestHealth'))).toBe(false);
    await click(byName(multi, t('profileQuestions.interestMeals'), 'button'));
    multi = view();
    expect(isActive(multi, t('profileQuestions.interestMeals'))).toBe(false);
    expect(actions.saveProfileAnswerAction).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-97BCECFA04C8 the Save button saves the chosen interests and the card goes away once every question is answered', async () => {
    let tree: ReactNode = await mount(ONLY_INTERESTS_LEFT);
    expect(progress(tree)).toBe('80');
    const save = byName(tree, 'Save', 'button');
    expect(save.props.disabled).toBe(true); // nothing chosen yet

    await click(byName(tree, t('profileQuestions.interestHealth'), 'button'));
    tree = view();
    await click(byName(tree, t('profileQuestions.interestActivities'), 'button'));
    tree = view();
    const ready = byName(tree, 'Save', 'button');
    expect(ready.props.disabled).toBe(false);

    const pendingSave = deferred<State>();
    actions.saveProfileAnswerAction.mockReturnValueOnce(pendingSave.promise);
    await click(ready);
    expect(actions.saveProfileAnswerAction).toHaveBeenCalledTimes(1);
    expect(actions.saveProfileAnswerAction).toHaveBeenCalledWith('interests', ['health', 'activities']);
    tree = view();
    expect(byName(tree, 'Save', 'button').props.disabled).toBe(true);
    expect(byName(tree, 'Skip', 'button').props.disabled).toBe(true);

    pendingSave.resolve({ known: { ...ONLY_INTERESTS_LEFT.known, interests: ['health', 'activities'] }, skipped: [] });
    await settle();
    expect(view()).toBeNull();
  });

  it('CONTROL-77E7322296D2 the Skip button records the skip and moves on to the next question', async () => {
    let tree: ReactNode = await mount(NOTHING_YET);
    const pendingSkip = deferred<State>();
    actions.skipProfileFieldAction.mockReturnValueOnce(pendingSkip.promise);
    const skip = byName(tree, 'Skip', 'button');
    expect(text(skip).trim()).toBe(t('profileNudge.skip'));
    expect(skip.props.disabled).toBe(false);

    await click(skip);
    expect(actions.skipProfileFieldAction).toHaveBeenCalledTimes(1);
    expect(actions.skipProfileFieldAction).toHaveBeenCalledWith('role');
    expect(actions.saveProfileAnswerAction).not.toHaveBeenCalled();
    tree = view();
    expect(byName(tree, 'Skip', 'button').props.disabled).toBe(true);

    pendingSkip.resolve({ known: {}, skipped: ['role'] });
    await settle();
    tree = view();
    expect(text(tree)).toContain(t('profileQuestions.priorityPrompt'));
    expect(text(tree)).not.toContain(t('profileQuestions.rolePrompt'));
    expect(byName(tree, 'Skip', 'button').props.disabled).toBe(false);
  });
});
