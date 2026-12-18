// Rendered CONTROL checks for components/modules/language-module.tsx.
//
// The REAL LanguageModule (and its GoalForm, CardForm and SessionForm) on hook
// slots, against the in-memory database, with the family's clock: a goal with
// a deck of vocabulary cards, a review queue graded with SM-2, and a practice
// log. Each control is driven the way a person drives it — a click, a field
// typed into, a form submitted — and the test reads what that did: the row the
// database holds, the toast, the dialog that opened or closed, the state of
// the screen.
//
// The family keeps UTC and the clock reads 20:00 UTC on 13 October: a device
// in Tokyo is already on the 14th, so every "today" the module writes must be
// the FAMILY's day, under any TZ the suite runs in.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, change, click, deliver, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const asked = vi.hoisted(() => ({ confirm: [] as { title: string; body: string }[] }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (question: { title: string; body: string }) => { asked.confirm.push(question); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The real ErrorState, so its retry button is the one a person sees.
vi.mock('@/components/ui/states', async () => ({
  ...(await import('./helpers/module-harness')).ui,
  ErrorState: (await import('@/components/ui/states-client')).ErrorState,
}));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => {
  const { createElement: el } = await import('react');
  return { AiInsight: ({ kind }: { kind: string }) => el('span', { 'data-insight': kind }) };
});

const { LanguageModule } = await import('@/components/modules/language-module');
const { GRADES, sm2, starterDeck } = await import('@/lib/language/practice');
const { describeDbError } = await import('@/lib/supabase/errors');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const ADA = 'member-1';
const BO = 'member-2';
const TODAY = '2026-10-13';
let db: ReturnType<typeof createInMemorySupabase>;
// What a person is told when the database refuses a write (the harness answers code XX000).
const REFUSED = describeDbError({ code: 'XX000', message: 'permission denied', details: null, hint: null });

const screen = (): ReactNode => render(h.hooks, createElement(LanguageModule));
const dialog = (tree: ReactNode, title: string): Node | undefined =>
  nodes(tree).find((n) => n.type === 'div' && n.props.role === 'dialog' && n.props['aria-label'] === title);
const dialogs = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'div' && n.props.role === 'dialog');
/** The control a Field labels: the input, select or textarea inside the label that reads `label`. */
function field(tree: ReactNode, label: string): Node {
  const holder = nodes(tree).find((n) => n.type === 'label' && (n.props.children as unknown[])[0] === label);
  if (!holder) throw new Error(`no field labelled ${label}`);
  const control = nodes((holder.props.children as ReactNode[])[1]).find((n) => ['input', 'select', 'textarea'].includes(String(n.type)));
  if (!control) throw new Error(`the ${label} field holds no control`);
  return control;
}
const buttonStarting = (tree: ReactNode, label: string) =>
  nodes(tree).find((n) => n.type === 'button' && text(n).trim().startsWith(label)) as Node;
const tap = (node: Node) => (node.props.onClick as () => unknown)();
const goalRow = (id = 'goal-1') => db.table('language_goals').find((r) => r.id === id)!;
const cardRow = (id: string) => db.table('vocab_cards').find((r) => r.id === id);

function seedGoal() {
  db.seed('language_goals', [{ id: 'goal-1', family_id: FAMILY, member_id: ADA, language_code: 'es', language_label: 'Spanish', current_level: 'A1', target_level: 'B1', weekly_minutes: 60, created_at: '2026-09-01T00:00:00Z' }]);
  db.seed('vocab_cards', [
    { id: 'card-1', family_id: FAMILY, goal_id: 'goal-1', term: 'perro', translation: 'dog', example: 'El perro come.', due_on: TODAY },
    { id: 'card-2', family_id: FAMILY, goal_id: 'goal-1', term: 'gato', translation: 'cat', due_on: '2026-10-20' },
  ]);
  // Spoken two days ago, so today's suggestion is the one due card.
  db.seed('language_sessions', [{ id: 'sess-1', family_id: FAMILY, goal_id: 'goal-1', member_id: ADA, kind: 'conversation', minutes: 20, practiced_on: '2026-10-11', topic: 'Dinner' }]);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-13T20:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  asked.confirm = [];
  h.app.members = [
    { id: ADA, display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null },
    { id: BO, display_name: 'Bo', role: 'child', is_active: true, color: null, birthday: null },
  ];
  h.app.selfMember = { ...h.app.members[0], family_id: FAMILY };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('a failed read', () => {
  it('CONTROL-1E672165F15E the error state names the failure and its Try again re-reads goals, sessions and cards', async () => {
    seedGoal();
    h.readErrors.language_goals = 'boom';
    const failed = screen();
    expect(has(failed, t('languageModule.couldNotLoadLanguagePractice'))).toBe(true);
    expect(has(failed, t('language.languagePractice'))).toBe(false);

    await click(byName(failed, t('states.tryAgain'), 'button'));
    expect(h.refreshes).toEqual(expect.arrayContaining(['language_goals', 'language_sessions', 'vocab_cards']));
    expect(h.refreshes).toHaveLength(3);

    const back = screen();
    expect(has(back, t('languageModule.couldNotLoadLanguagePractice'))).toBe(false);
    expect(has(back, 'perro')).toBe(true);
  });
});

describe('starting a language', () => {
  it('CONTROL-D596D84DE29A with no goal the empty state offers Start a language, which opens the new-goal form', async () => {
    const empty = screen();
    expect(has(empty, t('language.noLanguageGoalsYet'))).toBe(true);
    // Only the goal button is offered: there is nothing to log or add a card to.
    expect(allByName(empty, t('language.logPractice'))).toHaveLength(0);
    expect(allByName(empty, t('language.card'))).toHaveLength(0);
    const starts = allByName(empty, 'Start a language', 'button');
    expect(starts).toHaveLength(2);
    await click(starts[1]);
    expect(dialog(screen(), t('dialogTitle.startALanguage'))).toBeTruthy();
  });

  it('CONTROL-F9087F5CD784 CONTROL-626403D5B502 CONTROL-B713511E2CA1 CONTROL-DFBA66E62F15 CONTROL-9B6F26096E1C CONTROL-300F0E9CF145 CONTROL-7231248E822D CONTROL-C3BF189EA188 CONTROL-D8B3BDB5765F CONTROL-18473DC66E2B CONTROL-9E2397A5FA8D saving the new-goal form creates the goal with its starter deck and selects it', async () => {
    await click(allByName(screen(), 'Start a language', 'button')[0]);
    const open = screen();
    const modal = dialog(open, t('dialogTitle.startALanguage'))!;
    expect(modal).toBeTruthy();
    // Every field is labelled, and the new form starts on the signed-in member.
    expect(field(open, 'Who').props).toMatchObject({ name: 'member_id', defaultValue: ADA });
    expect(nodes(field(open, 'Who')).filter((n) => n.type === 'option').map((n) => n.props.value)).toEqual(['', ADA, BO]);
    expect(field(open, t('language.language')).props).toMatchObject({ name: 'language_code', value: 'es' });
    expect(field(open, 'Now').props).toMatchObject({ name: 'current_level', defaultValue: 'A0' });
    expect(field(open, t('language.target')).props).toMatchObject({ name: 'target_level', defaultValue: 'B1' });
    expect(nodes(field(open, t('language.target'))).some((n) => n.type === 'option' && n.props.value === 'A0')).toBe(false);
    expect(field(open, t('language.minutesWeek')).props).toMatchObject({ name: 'weekly_minutes', type: 'number', defaultValue: 90 });
    expect(field(open, 'Why').props.name).toBe('reason');
    expect(field(open, t('language.notes')).props.name).toBe('notes');
    const save = byName(open, t('language.saveGoal'), 'button');
    expect(save.props.type).toBe('submit');

    change(field(open, t('language.language')), 'fr');
    const french = screen();
    expect(field(french, t('language.language')).props.value).toBe('fr');
    await submit(form(french), { member_id: BO, current_level: 'A2', target_level: 'B2', weekly_minutes: '5000', reason: '  Grandma  ', notes: '  ' });

    const goal = db.table('language_goals').find((r) => r.member_id === BO)!;
    expect(goal).toMatchObject({ family_id: FAMILY, created_by: h.app.userId, is_active: true, language_code: 'fr', language_label: 'French', current_level: 'A2', target_level: 'B2', weekly_minutes: 3000, reason: 'Grandma', notes: null });
    const deck = db.table('vocab_cards').filter((r) => r.goal_id === goal.id);
    expect(deck).toHaveLength(starterDeck('fr').length);
    expect(deck.length).toBeGreaterThan(0);
    for (const card of deck) expect(card).toMatchObject({ family_id: FAMILY, tags: ['starter'], due_on: TODAY });
    expect(h.toasts.success).toEqual([t('languageModule.goalSaved')]);
    expect(dialogs(screen())).toHaveLength(0);
    // Once the inserts arrive over realtime, the new goal is the one shown.
    deliver(h, 'language_goals', 'vocab_cards');
    const shown = screen();
    expect(has(shown, t('language.noLanguageGoalsYet'))).toBe(false);
    expect(has(shown, `→ B2`)).toBe(true);
    expect(byName(shown, t('language.tabReview', { n: deck.length }), 'button').props['aria-selected']).toBe(true);
  });

  it('CONTROL-8FA82C108197 choosing Other asks for the language name and refuses a blank one', async () => {
    await click(allByName(screen(), 'Start a language', 'button')[0]);
    expect(() => field(screen(), t('language.languageName'))).toThrow();
    change(field(screen(), t('language.language')), 'other');
    const other = screen();
    expect(field(other, t('language.languageName')).props.name).toBe('language_label');

    await submit(form(other), { language_label: '   ' });
    expect(h.toasts.error).toEqual([t('languageModule.nameTheLanguage')]);
    expect(db.table('language_goals')).toHaveLength(0);

    await submit(form(screen()), { language_label: 'Tagalog' });
    expect(db.table('language_goals')[0]).toMatchObject({ language_code: 'other', language_label: 'Tagalog' });
    // No starter deck exists for "other", so none is written.
    expect(db.table('vocab_cards')).toHaveLength(0);
  });

  it('the goal form refuses no learner and a target at or below the current level', async () => {
    await click(allByName(screen(), 'Start a language', 'button')[0]);
    await submit(form(screen()), { member_id: '' });
    await submit(form(screen()), { current_level: 'B1', target_level: 'B1' });
    expect(h.toasts.error).toEqual([t('languageModule.whoIsLearning'), t('languageModule.theTargetLevelMustBe')]);
    expect(db.table('language_goals')).toHaveLength(0);

  });

  it('a goal the database refuses to save is reported and the form stays open', async () => {
    // A second Spanish goal for Ada breaks a unique key, so the insert is refused.
    db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS, uniques: { language_goals: [['family_id', 'member_id', 'language_code']] } });
    h.db = db;
    seedGoal();
    await click(byName(screen(), 'New goal', 'button'));
    await submit(form(screen()), {});
    expect(db.table('language_goals')).toHaveLength(1);
    expect(h.toasts.error).toHaveLength(1);
    expect(h.toasts.error[0]).not.toBe('');
    expect(h.toasts.success).toHaveLength(0);
    const still = screen();
    expect(dialog(still, t('dialogTitle.startALanguage'))).toBeTruthy();
    expect(byName(still, t('language.saveGoal'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-A513B6913CA5 Cancel closes the goal form without writing', async () => {
    await click(allByName(screen(), 'Start a language', 'button')[0]);
    const open = screen();
    const cancel = byName(dialog(open, t('dialogTitle.startALanguage'))!, t('language.cancel'), 'button');
    expect(cancel.props.type).toBe('button');
    await click(cancel);
    expect(dialogs(screen())).toHaveLength(0);
    expect(db.table('language_goals')).toHaveLength(0);
  });
});

describe('the page header', () => {
  beforeEach(seedGoal);

  it('CONTROL-45B4BAA1D837 with a goal the header offers New goal, which opens a blank goal form', async () => {
    const page = screen();
    await click(byName(page, 'New goal', 'button'));
    const open = screen();
    expect(dialog(open, t('dialogTitle.startALanguage'))).toBeTruthy();
    expect(field(open, 'Why').props.defaultValue).toBe('');
  });

  it('CONTROL-C3D8A5C3F2B8 CONTROL-0E400BC06BE6 CONTROL-8F6B67A84725 CONTROL-C1380D9C55A1 CONTROL-7759646F09B6 CONTROL-1AA5C85C05FB CONTROL-AC8B2FF0A0CB CONTROL-0135AE5EF242 CONTROL-39F061F9D971 CONTROL-8C037BFC4FD8 CONTROL-CA94E9A5B033 CONTROL-EF88C777DF0B Log practice opens the practice form and Log it writes the session on the family\'s day', async () => {
    await click(byName(screen(), t('language.logPractice'), 'button'));
    const open = screen();
    const modal = dialog(open, t('language.logPractice'))!;
    expect(modal).toBeTruthy();
    // The form opens on today's suggestion: one due card, five minutes of vocabulary.
    expect(field(open, t('language.what')).props).toMatchObject({ name: 'kind', defaultValue: 'vocab' });
    expect(field(open, t('language.minutes')).props).toMatchObject({ name: 'minutes', type: 'number', defaultValue: 5, min: 1, max: 600 });
    // The family's 13 October, even where the device has reached the 14th.
    expect(field(open, t('language.when')).props).toMatchObject({ name: 'practiced_on', type: 'date', defaultValue: TODAY });
    expect(field(open, t('language.topic')).props.name).toBe('topic');
    expect(field(open, t('language.score0100')).props).toMatchObject({ name: 'score', min: 0, max: 100 });
    expect(field(open, t('language.correctionsToRememberOnePerLine')).props.name).toBe('corrections');
    expect(field(open, t('language.notes')).props.name).toBe('notes');
    const logIt = byName(open, t('language.logIt'), 'button');
    expect(logIt.props.type).toBe('submit');

    const pending = submit(form(open), { kind: 'grammar', minutes: '900', score: '140', topic: ' Past tense ', corrections: 'tengo hambre\n\n  estoy cansado ', notes: ' Fun ' });
    expect(byName(screen(), t('language.logIt'), 'button').props.disabled).toBe(true);
    await pending;

    const logged = db.table('language_sessions').find((r) => r.id !== 'sess-1')!;
    expect(logged).toMatchObject({
      family_id: FAMILY, goal_id: 'goal-1', member_id: ADA, kind: 'grammar', minutes: 600, score: 100, topic: 'Past tense',
      corrections: ['tengo hambre', 'estoy cansado'], practiced_on: TODAY, notes: 'Fun', created_by: h.app.userId,
    });
    expect(h.toasts.success).toEqual([t('languageModule.practiceLogged')]);
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('a practice log the database refuses is reported and the form stays open', async () => {
    await click(byName(screen(), t('language.logPractice'), 'button'));
    h.fault = (table, calls) => (table === 'language_sessions' && calls.includes('insert') ? { message: 'permission denied' } : null);
    await submit(form(screen()), {});
    expect(h.toasts.error).toHaveLength(1);
    expect(h.toasts.error[0]).toBe(REFUSED);
    expect(h.toasts.success).toHaveLength(0);
    const still = screen();
    expect(dialog(still, t('language.logPractice'))).toBeTruthy();
    expect(byName(still, t('language.logIt'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-8A51F26EABEB Cancel closes the practice form without logging', async () => {
    await click(byName(screen(), t('language.logPractice'), 'button'));
    await click(byName(dialog(screen(), t('language.logPractice'))!, t('language.cancel'), 'button'));
    expect(dialogs(screen())).toHaveLength(0);
    expect(db.table('language_sessions')).toHaveLength(1);
  });

  it('CONTROL-0D67AC3A50D9 CONTROL-BCBE70B26292 CONTROL-5691405DB985 CONTROL-88E5A7DF31CD CONTROL-BB7F3A629449 CONTROL-CBECC9572493 CONTROL-6EB7B70F9BC6 CONTROL-5DB38030912C CONTROL-82DBB701C9D0 CONTROL-67E75D6C9CDB CONTROL-41B59EA69E84 Card opens the new-card form and Save card adds the card to this goal, due today', async () => {
    await click(byName(screen(), t('language.card'), 'button'));
    const open = screen();
    expect(dialog(open, t('dialogTitle.newCard'))).toBeTruthy();
    expect(field(open, t('language.term')).props).toMatchObject({ name: 'term', defaultValue: '' });
    expect(field(open, t('language.translation')).props.name).toBe('translation');
    expect(field(open, t('language.exampleSentence')).props.name).toBe('example');
    expect(field(open, t('language.partOfSpeech')).props.name).toBe('part_of_speech');
    expect(field(open, t('language.tagsCommaSeparated')).props.name).toBe('tags');
    expect(field(open, t('language.notes')).props.name).toBe('notes');
    expect(byName(open, t('language.saveCard'), 'button').props.type).toBe('submit');

    // Both halves are needed.
    await submit(form(open), { term: 'casa', translation: '  ' });
    expect(h.toasts.error).toEqual([t('languageModule.termAndTranslationAreBoth')]);
    expect(db.table('vocab_cards')).toHaveLength(2);

    await submit(form(screen()), { term: ' casa ', translation: 'house', example: 'Mi casa.', part_of_speech: 'noun', tags: 'home, , chapter 2 ', notes: '' });
    expect(db.table('vocab_cards').find((r) => r.term === 'casa')).toMatchObject({
      family_id: FAMILY, goal_id: 'goal-1', created_by: h.app.userId, due_on: TODAY, translation: 'house', example: 'Mi casa.', part_of_speech: 'noun', tags: ['home', 'chapter 2'], notes: null,
    });
    expect(h.toasts.success).toEqual([t('languageModule.cardSaved')]);
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('CONTROL-6219FF1091CC Cancel closes the card form without writing', async () => {
    await click(byName(screen(), t('language.card'), 'button'));
    await click(byName(dialog(screen(), t('dialogTitle.newCard'))!, t('language.cancel'), 'button'));
    expect(dialogs(screen())).toHaveLength(0);
    expect(db.table('vocab_cards')).toHaveLength(2);
  });
});

describe('the goal switcher and today\'s suggestion', () => {
  beforeEach(seedGoal);

  it('CONTROL-453707466767 a goal tab selects that learner\'s goal and its deck', async () => {
    db.seed('language_goals', [{ id: 'goal-2', family_id: FAMILY, member_id: BO, language_code: 'fr', language_label: 'French', created_at: '2026-09-02T00:00:00Z' }]);
    db.seed('vocab_cards', [{ id: 'card-fr', family_id: FAMILY, goal_id: 'goal-2', term: 'chien', translation: 'dog', due_on: TODAY }]);
    const page = screen();
    const tabs = nodes(page).filter((n) => n.type === 'button' && n.props.role === 'tab' && /Spanish|French/.test(text(n)));
    expect(tabs.map((n) => [text(n).includes('Ada'), n.props['aria-selected']])).toEqual([[true, true], [false, false]]);
    expect(has(page, 'perro')).toBe(true);

    await click(tabs[1]);
    const after = screen();
    const selected = nodes(after).filter((n) => n.props.role === 'tab' && n.props['aria-selected'] === true && /Spanish|French/.test(text(n)));
    expect(selected.map(text).join()).toContain('Bo');
    expect(has(after, 'chien')).toBe(true);
    expect(has(after, 'perro')).toBe(false);
  });

  it('CONTROL-345861313A6E Show archived reveals an archived goal and Hide archived hides it again', async () => {
    db.seed('language_goals', [{ id: 'goal-old', family_id: FAMILY, member_id: BO, language_code: 'de', language_label: 'German', is_active: false, created_at: '2026-08-01T00:00:00Z' }]);
    const germanTab = (tree: ReactNode) => nodes(tree).filter((n) => n.props.role === 'tab' && text(n).includes('German'));
    const page = screen();
    expect(germanTab(page)).toHaveLength(0);
    await click(byName(page, 'Show archived', 'button'));
    const shown = screen();
    expect(germanTab(shown)).toHaveLength(1);
    await click(byName(shown, 'Hide archived', 'button'));
    expect(germanTab(screen())).toHaveLength(0);
  });

  it('CONTROL-CFA2B14DFE83 with cards due, today\'s Review button brings the review tab forward', async () => {
    const page = screen();
    expect(has(page, 'Today: Clear 1 due card')).toBe(true);
    await click(byName(page, t('language.tabCards', { n: 2 }), 'button'));
    expect(has(screen(), t('language.showAnswer'))).toBe(false);
    await click(byName(screen(), t('language.review'), 'button'));
    const review = screen();
    expect(byName(review, t('language.tabReview', { n: 1 }), 'button').props['aria-selected']).toBe(true);
    expect(has(review, t('language.showAnswer'))).toBe(true);
  });

  it('CONTROL-1797920EC887 with nothing due, today\'s Log N min opens the practice form on the suggested skill and minutes', async () => {
    db.table('vocab_cards').splice(0, 1);
    const page = screen();
    const log = byName(page, 'Log 20 min', 'button');
    await click(log);
    const open = screen();
    expect(dialog(open, t('language.logPractice'))).toBeTruthy();
    expect(field(open, t('language.what')).props.defaultValue).toBe('listening');
    expect(field(open, t('language.minutes')).props.defaultValue).toBe(20);
  });

  it('CONTROL-0C14A48E8698 Edit goal opens the goal form filled in and saving updates that goal', async () => {
    await click(byName(screen(), t('language.editGoal'), 'button'));
    const open = screen();
    expect(dialog(open, t('dialogTitle.editLanguageGoal'))).toBeTruthy();
    expect(field(open, 'Who').props.defaultValue).toBe(ADA);
    expect(nodes(field(open, 'Who')).some((n) => n.type === 'option' && n.props.value === '')).toBe(false);
    expect(field(open, t('language.minutesWeek')).props.defaultValue).toBe(60);
    expect(field(open, 'Now').props.defaultValue).toBe('A1');

    await submit(form(open), { weekly_minutes: '120', reason: 'School exam' });
    expect(goalRow()).toMatchObject({ weekly_minutes: 120, reason: 'School exam', language_code: 'es', member_id: ADA });
    // An edit seeds no second starter deck.
    expect(db.table('vocab_cards')).toHaveLength(2);
    expect(db.table('language_goals')).toHaveLength(1);
    expect(h.toasts.success).toEqual([t('languageModule.goalSaved')]);
  });

  it('CONTROL-789FF9A462D9 Archive goal archives it, and once the change arrives the same button reopens it', async () => {
    await click(byName(screen(), t('uiText.archiveGoal'), 'button'));
    expect(goalRow().is_active).toBe(false);
    expect(h.toasts.success).toEqual(['Goal archived']);

    deliver(h, 'language_goals');
    await click(byName(screen(), t('uiText.reopenGoal'), 'button'));
    expect(goalRow().is_active).toBe(true);
    expect(h.toasts.success).toEqual(['Goal archived', 'Goal reopened']);
  });

  it('archiving a goal the database refuses says the change was not saved', async () => {
    h.fault = (table, calls) => (table === 'language_goals' && calls.includes('update') ? { message: 'permission denied' } : null);
    await click(byName(screen(), t('uiText.archiveGoal'), 'button'));
    expect(goalRow().is_active).toBe(true);
    expect(h.toasts.error[0]).toBe(REFUSED);
    expect(h.toasts.success).toHaveLength(0);
  });

  it('CONTROL-95D2F59B8143 Delete goal asks first, and a confirmed delete removes the goal and its deck from the screen', async () => {
    h.confirmAnswer = false;
    await click(byName(screen(), t('language.deleteGoal'), 'button'));
    expect(asked.confirm).toEqual([{ title: t('language.deleteGoalQ', { name: 'Ada', language: 'Spanish' }), body: t('language.deleteGoalBody') }]);
    expect(db.table('language_goals')).toHaveLength(1);

    h.confirmAnswer = true;
    await click(byName(screen(), t('language.deleteGoal'), 'button'));
    expect(db.table('language_goals')).toHaveLength(0);
    expect(h.toasts.success).toEqual([t('languageModule.goalDeleted')]);
    const after = screen();
    expect(has(after, t('language.noLanguageGoalsYet'))).toBe(true);
    expect(has(after, 'perro')).toBe(false);
  });
});

describe('reviewing the deck', () => {
  beforeEach(seedGoal);

  it('CONTROL-D075DBB86226 Show answer turns the card over to its translation and example', async () => {
    const page = screen();
    expect(has(page, 'perro')).toBe(true);
    expect(has(page, 'dog')).toBe(false);
    await click(byName(page, t('language.showAnswer'), 'button'));
    const shown = screen();
    expect(has(shown, 'dog')).toBe(true);
    expect(has(shown, 'El perro come.')).toBe(true);
    expect(allByName(shown, t('language.showAnswer'))).toHaveLength(0);
  });

  it('CONTROL-E7B6392DC63A a grade schedules the card with SM-2 on the family\'s day and holds the buttons while it saves', async () => {
    await click(byName(screen(), t('language.showAnswer'), 'button'));
    const shown = screen();
    expect(GRADES.map((g) => buttonStarting(shown, g.label)).every(Boolean)).toBe(true);
    const good = buttonStarting(shown, 'Good');

    const pending = tap(good);
    expect(GRADES.map((g) => buttonStarting(screen(), g.label).props.disabled)).toEqual([true, true, true, true]);
    await pending;
    await settle();

    const before = { ease: 2.5, interval_days: 0, repetitions: 0, lapses: 0 };
    expect(cardRow('card-1')).toMatchObject(sm2(before, 4, new Date(2026, 9, 13)));
    expect(cardRow('card-1')!.last_reviewed_on).toBe(TODAY);
    const after = screen();
    expect(has(after, `1 ${t('language.reviewedThisSitting')}`)).toBe(true);
    expect(buttonStarting(after, 'Good')).toBeUndefined();
  });

  it('a grade the database refuses is reported and not counted', async () => {
    await click(byName(screen(), t('language.showAnswer'), 'button'));
    h.fault = (table, calls) => (table === 'vocab_cards' && calls.includes('update') ? { message: 'permission denied' } : null);
    await click(buttonStarting(screen(), 'Again'));
    expect(h.toasts.error[0]).toBe(REFUSED);
    expect(cardRow('card-1')!.repetitions).toBe(0);
    expect(has(screen(), t('language.reviewedThisSitting'))).toBe(false);
  });

  it('CONTROL-EC27137E2265 log it as practice writes one vocabulary session for the sitting', async () => {
    await click(byName(screen(), t('language.showAnswer'), 'button'));
    await click(buttonStarting(screen(), 'Good'));
    const log = byName(screen(), t('language.logItAsPractice'), 'button');
    expect(log.props.disabled).toBe(false);
    await click(log);

    const logged = db.table('language_sessions').find((r) => r.id !== 'sess-1')!;
    expect(logged).toMatchObject({ family_id: FAMILY, goal_id: 'goal-1', member_id: ADA, kind: 'vocab', minutes: 1, topic: '1 cards reviewed', practiced_on: TODAY, created_by: h.app.userId });
    expect(h.toasts.success).toEqual([t('modules.cardsReviewed', { count: 1, minutes: 1 })]);
    expect(allByName(screen(), t('language.logItAsPractice'))).toHaveLength(0);
  });

  it('CONTROL-734CFB85C7C6 once the deck is clear, Log N reviews as practice logs the sitting', async () => {
    await click(byName(screen(), t('language.showAnswer'), 'button'));
    await click(buttonStarting(screen(), 'Easy'));
    // The graded card's UPDATE arrives over realtime and leaves nothing due.
    deliver(h, 'vocab_cards');
    const clear = screen();
    expect(has(clear, t('language.deckClearForToday'))).toBe(true);
    const log = buttonStarting(clear, `Log 1 ${t('language.reviewsAsPractice')}`);
    expect(log.props.disabled).toBe(false);
    await click(log);

    expect(db.table('language_sessions').filter((r) => r.topic === '1 cards reviewed')).toHaveLength(1);
    expect(h.toasts.success).toEqual([t('modules.cardsReviewed', { count: 1, minutes: 1 })]);
    expect(buttonStarting(screen(), `Log 1 ${t('language.reviewsAsPractice')}`)).toBeUndefined();
  });

  it('CONTROL-051C6D0D9AAD an empty deck offers the starter deck for the language and adds it', async () => {
    db.table('vocab_cards').splice(0);
    const page = screen();
    const add = buttonStarting(page, `${t('language.addThe')} Spanish ${t('language.starterDeck')}`);
    expect(add.props.disabled).toBe(false);
    const pending = tap(add);
    expect(buttonStarting(screen(), `${t('language.addThe')} Spanish`).props.disabled).toBe(true);
    await pending;
    await settle();

    const deck = starterDeck('es');
    expect(db.table('vocab_cards')).toHaveLength(deck.length);
    expect(db.table('vocab_cards').map((r) => r.term).sort()).toEqual(deck.map((c) => c.term).sort());
    for (const card of db.table('vocab_cards')) expect(card).toMatchObject({ family_id: FAMILY, goal_id: 'goal-1', tags: ['starter'], due_on: TODAY, created_by: h.app.userId });
    expect(h.toasts.success).toEqual([t('modules.starterCardsAdded', { count: deck.length })]);
  });
});

describe('the tabs, the card list and the practice log', () => {
  beforeEach(seedGoal);

  it('CONTROL-6B96AFD66EB6 the Review, Cards and Practice log tabs switch what is shown and mark the selected tab', async () => {
    const page = screen();
    const review = byName(page, t('language.tabReview', { n: 1 }), 'button');
    expect(review.props).toMatchObject({ role: 'tab', 'aria-selected': true });

    await click(byName(page, t('language.tabCards', { n: 2 }), 'button'));
    const cards = screen();
    expect(byName(cards, t('language.tabCards', { n: 2 }), 'button').props['aria-selected']).toBe(true);
    expect(byName(cards, t('itemAction.edit', { name: 'gato' }), 'button')).toBeTruthy();

    await click(byName(cards, t('language.tabPracticeLog', { n: 1 }), 'button'));
    const log = screen();
    expect(byName(log, t('language.tabPracticeLog', { n: 1 }), 'button').props['aria-selected']).toBe(true);
    expect(has(log, 'Conversation · 20 min')).toBe(true);
    expect(has(log, 'Dinner')).toBe(true);
  });

  it('CONTROL-006EE12E3435 the Cards tab\'s Starter deck adds only the starter words not already in the deck, then says it is all in', async () => {
    const deck = starterDeck('es');
    db.seed('vocab_cards', [{ id: 'card-dup', family_id: FAMILY, goal_id: 'goal-1', term: deck[0].term.toUpperCase(), translation: 'x', due_on: '2026-10-20' }]);
    await click(byName(screen(), t('language.tabCards', { n: 3 }), 'button'));
    await click(byName(screen(), t('language.starterDeck'), 'button'));
    expect(db.table('vocab_cards')).toHaveLength(3 + deck.length - 1);
    expect(h.toasts.success).toEqual([t('modules.starterCardsAdded', { count: deck.length - 1 })]);

    deliver(h, 'vocab_cards');
    await click(byName(screen(), t('language.starterDeck'), 'button'));
    expect(h.toasts.error).toEqual([t('languageModule.theStarterDeckIsAlready')]);
    expect(db.table('vocab_cards')).toHaveLength(3 + deck.length - 1);
  });

  it('CONTROL-256B95BA9640 a goal with no cards offers Add a card, which opens the new-card form', async () => {
    db.table('vocab_cards').splice(0);
    await click(byName(screen(), t('language.tabCards', { n: 0 }), 'button'));
    const empty = screen();
    expect(has(empty, t('language.noCardsYet'))).toBe(true);
    await click(byName(empty, t('language.addACard'), 'button'));
    expect(dialog(screen(), t('dialogTitle.newCard'))).toBeTruthy();
  });

  it('CONTROL-4A7FBB8A4C95 Suspend card suspends it, and once the change arrives Resume card resumes it', async () => {
    db.table('vocab_cards').splice(1);
    await click(byName(screen(), t('language.tabCards', { n: 1 }), 'button'));
    await click(byName(screen(), t('uiText.suspendCard'), 'button'));
    expect(cardRow('card-1')!.is_suspended).toBe(true);

    deliver(h, 'vocab_cards');
    const suspended = screen();
    expect(has(suspended, 'Suspended')).toBe(true);
    await click(byName(suspended, t('uiText.resumeCard'), 'button'));
    expect(cardRow('card-1')!.is_suspended).toBe(false);
    expect(h.toasts.error).toHaveLength(0);
  });

  it('suspending a card the database refuses says so', async () => {
    db.table('vocab_cards').splice(1);
    await click(byName(screen(), t('language.tabCards', { n: 1 }), 'button'));
    h.fault = (table, calls) => (table === 'vocab_cards' && calls.includes('update') ? { message: 'permission denied' } : null);
    await click(byName(screen(), t('uiText.suspendCard'), 'button'));
    expect(cardRow('card-1')!.is_suspended).toBe(false);
    expect(h.toasts.error[0]).toBe(REFUSED);
  });

  it('CONTROL-C86CAEDBA7BB Edit <term> opens that card filled in and saving updates it', async () => {
    await click(byName(screen(), t('language.tabCards', { n: 2 }), 'button'));
    await click(byName(screen(), t('itemAction.edit', { name: 'perro' }), 'button'));
    const open = screen();
    expect(dialog(open, t('dialogTitle.editCard'))).toBeTruthy();
    expect(field(open, t('language.term')).props.defaultValue).toBe('perro');
    expect(field(open, t('language.exampleSentence')).props.defaultValue).toBe('El perro come.');

    await submit(form(open), { translation: 'hound', tags: 'animals' });
    expect(cardRow('card-1')).toMatchObject({ term: 'perro', translation: 'hound', tags: ['animals'], due_on: TODAY });
    expect(db.table('vocab_cards')).toHaveLength(2);
    expect(h.toasts.success).toEqual([t('languageModule.cardSaved')]);
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('CONTROL-0EE9B4E8B00B Delete <term> asks first, and a confirmed delete removes the card from the deck and the screen', async () => {
    await click(byName(screen(), t('language.tabCards', { n: 2 }), 'button'));
    h.confirmAnswer = false;
    await click(byName(screen(), t('itemAction.delete', { name: 'gato' }), 'button'));
    expect(asked.confirm).toEqual([{ title: t('language.deleteCardQ'), body: t('confirm.cannotBeUndone') }]);
    expect(cardRow('card-2')).toBeTruthy();

    h.confirmAnswer = true;
    await click(byName(screen(), t('itemAction.delete', { name: 'gato' }), 'button'));
    expect(cardRow('card-2')).toBeUndefined();
    expect(h.toasts.success).toEqual([t('languageModule.cardRemoved')]);
    const after = screen();
    expect(allByName(after, t('itemAction.delete', { name: 'gato' }))).toHaveLength(0);
    expect(allByName(after, t('itemAction.delete', { name: 'perro' }))).toHaveLength(1);
  });

  it('CONTROL-4F5AD0EA4D6B a goal with nothing logged offers Log practice in the practice log, which opens the form', async () => {
    db.table('language_sessions').splice(0);
    await click(byName(screen(), t('language.tabPracticeLog', { n: 0 }), 'button'));
    const empty = screen();
    expect(has(empty, t('language.nothingLoggedYet'))).toBe(true);
    const logs = allByName(empty, t('language.logPractice'), 'button');
    expect(logs).toHaveLength(2);
    await click(logs[1]);
    expect(dialog(screen(), t('language.logPractice'))).toBeTruthy();
  });

  it('CONTROL-C57243CE75F3 Delete session asks first, and a confirmed delete removes it from the log', async () => {
    await click(byName(screen(), t('language.tabPracticeLog', { n: 1 }), 'button'));
    h.confirmAnswer = false;
    await click(byName(screen(), t('language.deleteSession'), 'button'));
    expect(asked.confirm).toEqual([{ title: t('language.deleteSessionQ'), body: t('confirm.cannotBeUndone') }]);
    expect(db.table('language_sessions')).toHaveLength(1);

    h.confirmAnswer = true;
    await click(byName(screen(), t('language.deleteSession'), 'button'));
    expect(db.table('language_sessions')).toHaveLength(0);
    expect(h.toasts.success).toEqual([t('languageModule.sessionRemoved')]);
    const after = screen();
    expect(has(after, t('language.nothingLoggedYet'))).toBe(true);
    expect(allByName(after, t('language.deleteSession'))).toHaveLength(0);
  });
});
