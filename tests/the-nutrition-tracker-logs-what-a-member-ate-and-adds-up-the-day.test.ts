// components/meals/nutrition-view.tsx — the Nutrition Tracker. One tab per
// active member; under it the day's entries grouped by meal, and the day's
// calories, protein, carbs / fat and water added up. "Log food" opens a dialog
// that writes one nutrition_logs row; the bin on a row removes it after asking.
//
// The REAL NutritionView, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, confirm, the locale
// provider and the UI primitives (plain host elements). Every control is driven
// the way a user would: click, type, pick, submit; and the outcome is read back
// from the database, the screen and the toasts.
//
// The dialog's fields are controlled and carry no `name`, so each one is found
// by the label the user reads and proven by the column its typed value lands in.
import { readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY, HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const asked = vi.hoisted(() => [] as { title?: string; body?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness's confirm, keeping the question so a test can read what was asked.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (question: { title?: string; body?: string }) => { asked.push(question); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { NutritionView } = await import('@/components/meals/nutrition-view');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TODAY = '2026-10-10';
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

const ADA = { id: 'member-1', user_id: 'user-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', user_id: 'user-2', display_name: 'Ben', role: 'child', is_active: true, color: null, birthday: null };
const CY = { id: 'member-3', user_id: null, display_name: 'Cy', role: 'child', is_active: false, color: null, birthday: null };

const OATS = { id: 'log-1', member_id: 'member-1', logged_on: TODAY, meal: 'breakfast', item: 'Oatmeal', calories: 300, protein_g: 10.5, carbs_g: 50, fat_g: 6, water_ml: 250, created_at: '2026-10-10T08:00:00Z' };
const SOUP = { id: 'log-2', member_id: 'member-1', logged_on: TODAY, meal: 'dinner', item: 'Lentil soup', calories: 450, protein_g: 22, carbs_g: 60.2, fat_g: 9.5, water_ml: 0, created_at: '2026-10-10T18:00:00Z' };
const TOAST = { id: 'log-3', member_id: 'member-2', logged_on: TODAY, meal: 'breakfast', item: 'Toast', calories: 120, protein_g: 4, carbs_g: 20, fat_g: 2, water_ml: 500, created_by: 'user-2', created_at: '2026-10-10T07:00:00Z' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  asked.length = 0;
  h.app.members = [ADA, BEN, CY];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent', userId: 'user-1' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(NutritionView));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const logged = () => db.table('nutrition_logs');
const writes = () => h.calls.filter((call) => call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option')
  .map((node) => [node.props.value, text(node)]);

/** One of the four totals tiles: the number under its label. */
function total(tree: ReactNode, label: string): string {
  const tile = nodes(tree).find((node) => node.type === 'div' && String(node.props.className).startsWith('rounded-2xl') && text(node).startsWith(label));
  if (!tile) throw new Error(`no total labelled ${label}`);
  return text(tile).slice(label.length);
}
/** The names on the entries listed, in the order shown. */
const items = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'p' && String(node.props.className).includes('font-semibold')).map(text);
const headings = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h2').map((node) => text(node).replace(/^\S+\s/, ''));

/** The member tabs, in order; each reads as the member's avatar and name. */
const tabs = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button' && String(node.props.className).includes('rounded-full'));
const tabNames = (tree: ReactNode) => tabs(tree).map((node) => (node.props.children as ReactNode[]).filter((child) => typeof child === 'string').join('').trim());
function tab(tree: ReactNode, name: string): Node {
  const found = tabs(tree)[tabNames(tree).indexOf(name)];
  if (!found) throw new Error(`no tab for ${name}`);
  return found;
}

const pressed = (tree: ReactNode) => tabs(tree).map((node) => node.props['aria-pressed']);
/** The day the page is showing: the date field above the list, not the dialog's. */
const dayField = (tree: ReactNode) => {
  const found = allByName(tree, t('nutrition.date'), 'input');
  expect(found).toHaveLength(1);
  return found[0];
};

/** Open the dialog from the header button, and return the screen with it open. */
async function openLog(): Promise<ReactNode> {
  await click(allByName(screen(), t('nutrition.logFood'), 'button')[0]);
  return screen();
}
/** Type into (or pick in) the field with this label; the dialog re-renders, as it would. */
function fill(label: string, value: string): void {
  change(field(screen(), label), value);
}
const submitButton = (tree: ReactNode) => {
  const found = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(found).toHaveLength(1);
  return found[0];
};
const send = () => submit(form(screen()));

describe('the nutrition tracker', () => {
  it('CONTROL-7493F1865E5E a failed read shows the error with a retry that reads the logs again', async () => {
    db.seed('nutrition_logs', [OATS]);
    h.readErrors = { nutrition_logs: 'network down' };
    const broken = screen();
    expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain(t('nutritionView.couldNotLoadNutritionLogs'));
    expect(has(broken, 'Oatmeal')).toBe(false);
    expect(has(broken, t('nutrition.nothingLoggedToday'))).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['nutrition_logs']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(items(healed)).toEqual(['Oatmeal']);
  });

  it('adds up the selected member\'s day, grouped by meal in meal order, on the FAMILY\'s date', () => {
    // 02:00 UTC on the 11th is still the evening of the 10th in Los Angeles.
    vi.setSystemTime(new Date('2026-10-11T02:00:00Z'));
    h.timeZone = 'America/Los_Angeles';
    db.seed('nutrition_logs', [SOUP, OATS, TOAST,
      { id: 'log-4', member_id: 'member-1', logged_on: '2026-10-11', item: 'Tomorrow\'s eggs', calories: 999 },
      { id: 'log-5', member_id: 'member-1', logged_on: '2026-10-09', item: 'Yesterday\'s rice', calories: 888 }]);
    const tree = screen();
    expect(headings(tree)).toEqual(['Breakfast', 'Dinner']);
    expect(items(tree)).toEqual(['Oatmeal', 'Lentil soup']);
    expect(total(tree, t('nutrition.calories'))).toBe('750');
    expect(total(tree, t('nutrition.protein'))).toBe('32.5g');
    expect(total(tree, t('nutrition.carbsFat'))).toBe('110.2 / 15.5g');
    expect(total(tree, t('nutrition.water'))).toBe('0.3L');
    expect(has(tree, '300 cal')).toBe(true);
    expect(has(tree, '250ml')).toBe(true);
  });

  it('CONTROL-BADD497F00D8 the header\'s Log food button opens the Log food dialog', async () => {
    db.seed('nutrition_logs', [OATS]);
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    // With an entry listed there is no empty state, so this is the header's button.
    const buttons = allByName(tree, t('nutrition.logFood'), 'button');
    expect(buttons).toHaveLength(1);
    expect(text(nodes(tree).find((node) => node.type === 'header'))).toContain(t('nutrition.logFood'));

    await click(buttons[0]);

    expect(dialogs(screen()).map((node) => node.props['aria-label'])).toEqual([t('nutrition.logFood')]);
  });

  it('CONTROL-FB2B11901AAD a member tab shows that member\'s entries and totals, and only active members have one', async () => {
    db.seed('nutrition_logs', [OATS, SOUP, TOAST]);
    const tree = screen();
    expect(tabNames(tree)).toEqual(['Ada', 'Ben']);
    // Which tab is selected is said, not only coloured.
    expect(pressed(tree)).toEqual([true, false]);
    expect(items(tree)).toEqual(['Oatmeal', 'Lentil soup']);
    expect(total(tree, t('nutrition.calories'))).toBe('750');

    await click(tab(tree, 'Ben'));

    const bens = screen();
    expect(pressed(bens)).toEqual([false, true]);
    expect(items(bens)).toEqual(['Toast']);
    expect(total(bens, t('nutrition.calories'))).toBe('120');
    expect(total(bens, t('nutrition.water'))).toBe('0.5L');
    // A parent sees the whole record, so nothing says it is partial.
    expect(nodes(bens).find((node) => node.props.role === 'note')).toBeUndefined();

    await click(tab(bens, 'Ada'));
    expect(items(screen())).toEqual(['Oatmeal', 'Lentil soup']);
  });

  it('CONTROL-FB2B11901AAD on another member\'s tab, someone who is not a parent sees only what they logged, and is told so', async () => {
    Object.assign(h.app, { role: 'child' });
    db.seed('nutrition_logs', [TOAST, { id: 'log-6', member_id: 'member-2', logged_on: TODAY, meal: 'snack', item: 'Apple', calories: 80, created_by: 'user-1' }]);

    await click(tab(screen(), 'Ben'));

    const bens = screen();
    expect(items(bens)).toEqual(['Apple']);
    expect(total(bens, t('nutrition.calories'))).toBe('80');
    expect(text(nodes(bens).find((node) => node.props.role === 'note'))).toBe(t('nutritionView.onlyTheMealsYouLogged', { name: 'Ben' }));
  });

  it('CONTROL-33C3C0C08B72 with nothing logged today, the empty state says so and its Log food button opens the dialog', async () => {
    const tree = screen();
    expect(has(tree, t('nutrition.nothingLoggedToday'))).toBe(true);
    expect(has(tree, t('nutritionView.logAMealOrSnack'))).toBe(true);
    // The header's and the empty state's.
    const buttons = allByName(tree, t('nutrition.logFood'), 'button');
    expect(buttons).toHaveLength(2);

    await click(buttons[1]);

    expect(dialogs(screen()).map((node) => node.props['aria-label'])).toEqual([t('nutrition.logFood')]);
  });

  describe('the day shown', () => {
    const YESTERDAY = { id: 'log-7', member_id: 'member-1', logged_on: '2026-10-09', meal: 'lunch', item: 'Rice bowl', calories: 640, protein_g: 18, carbs_g: 90, fat_g: 12, water_ml: 0 };

    it('starts on the family\'s today, and picking another day shows that day\'s entries and totals', () => {
      db.seed('nutrition_logs', [OATS, YESTERDAY]);
      const tree = screen();
      expect(dayField(tree).props).toMatchObject({ type: 'date', value: TODAY });
      expect(items(tree)).toEqual(['Oatmeal']);

      change(dayField(tree), '2026-10-09');

      const before = screen();
      expect(dayField(before).props.value).toBe('2026-10-09');
      expect(items(before)).toEqual(['Rice bowl']);
      expect(headings(before)).toEqual(['Lunch']);
      expect(total(before, t('nutrition.calories'))).toBe('640');
      expect(total(before, t('nutrition.carbsFat'))).toBe('90 / 12g');

      // Cleared, the field goes back to today rather than to no day at all.
      change(dayField(before), '');
      const back = screen();
      expect(dayField(back).props.value).toBe(TODAY);
      expect(items(back)).toEqual(['Oatmeal']);
    });

    it('a day with nothing logged names the day instead of saying "today", and the dialog opened there logs on that day', async () => {
      db.seed('nutrition_logs', [OATS]);
      change(dayField(screen()), '2026-10-07');

      const empty = screen();
      expect(has(empty, t('nutritionView.nothingLoggedOn', { date: 'Wed, Oct 7' }))).toBe(true);
      expect(has(empty, t('nutrition.nothingLoggedToday'))).toBe(false);
      expect(has(empty, t('nutritionView.logAMealOrSnack'))).toBe(false);
      expect(total(empty, t('nutrition.calories'))).toBe('0');

      expect(field(await openLog(), t('nutrition.date')).props.value).toBe('2026-10-07');
    });

    it('an entry logged on another day can be found there and removed', async () => {
      db.seed('nutrition_logs', [OATS, YESTERDAY]);
      change(dayField(screen()), '2026-10-09');

      await click(byName(screen(), t('nutritionView.delete'), 'button'));

      expect(asked).toEqual([{ title: t('confirm.removeNamed', { name: 'Rice bowl' }), body: t('confirm.cannotBeUndone') }]);
      expect(logged().map((row) => row.id)).toEqual(['log-1']);
      expect(items(screen())).toEqual([]);
    });
  });

  it.each(['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'])('%s has the dialog\'s Fat label and Log button and the other-day empty state in its own words', (locale) => {
    const messages = JSON.parse(readFileSync(`lib/i18n/messages/${locale}.json`, 'utf8')) as Record<string, string>;
    const english = SOURCE_MESSAGES as Record<string, string>;
    const keys = ['nutrition.fat', 'nutritionView.log', 'nutritionView.nothingLoggedOn'];
    expect(keys.map((key) => typeof messages[key])).toEqual(['string', 'string', 'string']);
    expect(messages['nutritionView.nothingLoggedOn']).toContain('{date}');
    expect(keys.filter((key) => messages[key] === english[key])).toEqual(locale === 'en-US' ? keys : []);
    const source = readFileSync('components/meals/nutrition-view.tsx', 'utf8');
    expect(source).toContain("<Field label={t('nutrition.fat')}>");
    expect(source).toContain("{t('nutritionView.log')}</Button>");
  });

  describe('the bin on an entry', () => {
    it('CONTROL-A6048CEC2A40 asks first, naming the entry, and removes nothing when the answer is no', async () => {
      db.seed('nutrition_logs', [OATS, SOUP]);
      const bins = allByName(screen(), t('nutritionView.delete'), 'button');
      expect(bins).toHaveLength(2);
      h.confirmAnswer = false;

      await click(bins[1]);

      expect(asked).toEqual([{ title: t('confirm.removeNamed', { name: 'Lentil soup' }), body: t('confirm.cannotBeUndone') }]);
      expect(writes()).toHaveLength(0);
      expect(logged()).toHaveLength(2);
      expect(items(screen())).toEqual(['Oatmeal', 'Lentil soup']);
    });

    it('CONTROL-A6048CEC2A40 removes that entry from the database, the list and the totals once confirmed', async () => {
      db.seed('nutrition_logs', [OATS, SOUP, { ...SOUP, id: 'log-9', family_id: 'another-family' }]);

      await click(allByName(screen(), t('nutritionView.delete'), 'button')[1]);

      expect(logged().map((row) => row.id)).toEqual(['log-1', 'log-9']);
      const after = screen();
      expect(items(after)).toEqual(['Oatmeal']);
      expect(total(after, t('nutrition.calories'))).toBe('300');
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-A6048CEC2A40 reports a delete the database fails or filters out, and keeps the entry on screen', async () => {
      db.seed('nutrition_logs', [OATS]);
      faultOn = (table, calls) => (table === 'nutrition_logs' && calls.some((c) => c.method === 'delete') ? fail : null);
      await click(byName(screen(), t('nutritionView.delete'), 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(items(screen())).toEqual(['Oatmeal']);
      faultOn = null;

      // The row is gone (or RLS filtered the delete): nothing was removed, and the screen says so.
      const stale = byName(screen(), t('nutritionView.delete'), 'button');
      db.replace('nutrition_logs', []);
      await click(stale);
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toEqual([]);
    });
  });

  describe('the Log food dialog', () => {
    it('CONTROL-C0144BC78BE7 opens for the member whose tab is shown and the family\'s today, and a logged entry appears in the list and the totals', async () => {
      vi.setSystemTime(new Date('2026-10-11T02:00:00Z'));
      h.timeZone = 'America/Los_Angeles';
      db.seed('nutrition_logs', [TOAST]);
      await click(tab(screen(), 'Ben'));
      const open = await openLog();
      expect(field(open, t('nutrition.member')).props.value).toBe('member-2');
      expect(field(open, t('nutrition.date')).props.value).toBe(TODAY);
      expect(field(open, t('nutrition.meal')).props.value).toBe('breakfast');

      fill(t('nutrition.foodItem'), 'Banana');
      fill(t('nutrition.calories'), '105');
      await send();

      expect(logged().find((row) => row.item === 'Banana')).toMatchObject({ family_id: FAMILY, member_id: 'member-2', logged_on: TODAY, created_by: 'user-1' });
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(items(after)).toContain('Banana');
      expect(total(after, t('nutrition.calories'))).toBe('225');
      expect(h.toasts.success).toEqual([t('nutritionView.logged')]);
    });

    it('CONTROL-E10ED02250FC is titled Log food and goes away when the dialog itself is closed', async () => {
      const open = await openLog();
      const [dialog] = dialogs(open);
      expect(dialog.props['aria-label']).toBe(t('nutrition.logFood'));

      (dialog.props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes()).toHaveLength(0);
    });

    it('CONTROL-10BF7181A67A submitting writes one entry with every field; a failure is reported and the dialog stays open with what was typed', async () => {
      await openLog();
      fill(t('nutrition.foodItem'), 'Chili');
      fill(t('nutrition.meal'), 'lunch');
      fill(t('nutrition.calories'), '510');
      fill(t('nutrition.protein'), '31.5');
      fill(t('nutrition.carbs'), '44.4');
      fill(t('nutrition.waterMl'), '330');

      faultOn = (table, calls) => (table === 'nutrition_logs' && calls.some((c) => c.method === 'insert') ? fail : null);
      await send();
      expect(h.toasts.error).toEqual([failed]);
      expect(logged()).toHaveLength(0);
      const still = screen();
      expect(dialogs(still)).toHaveLength(1);
      expect(field(still, t('nutrition.foodItem')).props.value).toBe('Chili');
      expect(submitButton(still).props.disabled).toBe(false);

      faultOn = null;
      await send();
      expect(logged()).toHaveLength(1);
      expect(logged()[0]).toMatchObject({
        family_id: FAMILY, member_id: 'member-1', logged_on: TODAY, meal: 'lunch', item: 'Chili',
        calories: 510, protein_g: 31.5, carbs_g: 44.4, fat_g: 0, water_ml: 330, created_by: 'user-1',
      });
      expect(h.toasts.success).toEqual([t('nutritionView.logged')]);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(headings(after)).toEqual(['Lunch']);
      expect(items(after)).toEqual(['Chili']);
      expect(total(after, t('nutrition.protein'))).toBe('31.5g');
    });

    it('CONTROL-10BF7181A67A a submit with no food item asks for one and writes nothing', async () => {
      await openLog();
      fill(t('nutrition.foodItem'), '   ');
      await send();
      expect(h.toasts.error).toEqual([t('nutritionView.addAFoodItem')]);
      expect(writes()).toHaveLength(0);
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('CONTROL-277E2FB4BD62 Food item is required, and what is typed is saved trimmed as the entry\'s name', async () => {
      const open = await openLog();
      const item = field(open, t('nutrition.foodItem'));
      expect(item.props).toMatchObject({ value: '', required: true, placeholder: t('nutritionView.oatmealWithBerries') });

      change(item, '  Greek yogurt  ');
      expect(field(screen(), t('nutrition.foodItem')).props.value).toBe('  Greek yogurt  ');
      await send();

      expect(logged().map((row) => row.item)).toEqual(['Greek yogurt']);
      expect(items(screen())).toEqual(['Greek yogurt']);
    });

    it('CONTROL-D2A4A3539B47 Member offers the members who have a tab, and the screen moves to the one the entry was logged for', async () => {
      const open = await openLog();
      const member = field(open, t('nutrition.member'));
      expect(member.type).toBe('select');
      expect(member.props.value).toBe('member-1');
      // No blank choice and no inactive member: an entry for either would be saved and shown under no tab.
      expect(options(member)).toEqual([['member-1', 'Ada'], ['member-2', 'Ben']]);

      change(member, 'member-2');
      expect(field(screen(), t('nutrition.member')).props.value).toBe('member-2');
      fill(t('nutrition.foodItem'), 'Pear');
      await send();

      expect(logged()).toHaveLength(1);
      expect(logged()[0]).toMatchObject({ item: 'Pear', member_id: 'member-2' });
      const after = screen();
      expect(pressed(after)).toEqual([false, true]);
      expect(items(after)).toEqual(['Pear']);
    });

    it('CONTROL-D4C1D9D9FFF5 Meal offers the four meals, and the entry is saved and listed under the one picked', async () => {
      const open = await openLog();
      const meal = field(open, t('nutrition.meal'));
      expect(meal.type).toBe('select');
      expect(options(meal).map(([value]) => value)).toEqual(['breakfast', 'lunch', 'dinner', 'snack']);

      change(meal, 'snack');
      expect(field(screen(), t('nutrition.meal')).props.value).toBe('snack');
      fill(t('nutrition.foodItem'), 'Almonds');
      await send();

      expect(logged()[0]).toMatchObject({ item: 'Almonds', meal: 'snack' });
      expect(headings(screen())).toEqual(['Snack']);
    });

    it('CONTROL-1F48B5D4CD7A Date is a date field, the entry is saved on the day picked, and the screen moves to that day to show it', async () => {
      const open = await openLog();
      const date = field(open, t('nutrition.date'));
      expect(date.props).toMatchObject({ type: 'date', value: TODAY });

      change(date, '2026-10-08');
      expect(field(screen(), t('nutrition.date')).props.value).toBe('2026-10-08');
      fill(t('nutrition.foodItem'), 'Leftover pasta');
      await send();

      expect(logged()).toHaveLength(1);
      expect(logged()[0]).toMatchObject({ item: 'Leftover pasta', logged_on: '2026-10-08' });
      const after = screen();
      expect(dayField(after).props.value).toBe('2026-10-08');
      expect(items(after)).toEqual(['Leftover pasta']);
    });

    it('CONTROL-8D409330F4EF Calories is a number field, saved as a whole number and added to the day\'s calories', async () => {
      db.seed('nutrition_logs', [OATS]);
      const open = await openLog();
      const calories = field(open, t('nutrition.calories'));
      expect(calories.props).toMatchObject({ type: 'number', value: '' });

      change(calories, '320.6');
      fill(t('nutrition.foodItem'), 'Bagel');
      await send();

      expect(logged().find((row) => row.item === 'Bagel')).toMatchObject({ calories: 321 });
      const after = screen();
      expect(has(after, '321 cal')).toBe(true);
      expect(total(after, t('nutrition.calories'))).toBe('621');
    });

    it('CONTROL-520D1E02243E Protein takes tenths of a gram, saved as typed and added to the day\'s protein', async () => {
      db.seed('nutrition_logs', [OATS]);
      const open = await openLog();
      const protein = field(open, t('nutrition.protein'));
      expect(protein.props).toMatchObject({ type: 'number', step: '0.1', value: '' });

      change(protein, '12.4');
      fill(t('nutrition.foodItem'), 'Egg');
      await send();

      expect(logged().find((row) => row.item === 'Egg')).toMatchObject({ protein_g: 12.4, carbs_g: 0, fat_g: 0 });
      const after = screen();
      expect(has(after, 'P 12.4g')).toBe(true);
      expect(total(after, t('nutrition.protein'))).toBe('22.9g');
    });

    it('CONTROL-B2C7C3262F82 Carbs takes tenths of a gram, saved as typed and added to the day\'s carbs', async () => {
      db.seed('nutrition_logs', [OATS]);
      const open = await openLog();
      const carbs = field(open, t('nutrition.carbs'));
      expect(carbs.props).toMatchObject({ type: 'number', step: '0.1', value: '' });

      change(carbs, '45.3');
      fill(t('nutrition.foodItem'), 'Rice');
      await send();

      expect(logged().find((row) => row.item === 'Rice')).toMatchObject({ carbs_g: 45.3, protein_g: 0, fat_g: 0 });
      const after = screen();
      expect(has(after, 'C 45.3g')).toBe(true);
      expect(total(after, t('nutrition.carbsFat'))).toBe('95.3 / 6g');
    });

    it('CONTROL-735A5EBA2C16 Fat, after Carbs, takes tenths of a gram, saved as typed and added to the day\'s fat', async () => {
      db.seed('nutrition_logs', [OATS]);
      const open = await openLog();
      const inputs = nodes(form(open).props.children as ReactNode).filter((node) => node.type === 'input');
      const fat = field(open, t('nutrition.fat'));
      expect(t('nutrition.fat')).toBe('Fat');
      expect(inputs[inputs.indexOf(field(open, t('nutrition.carbs'))) + 1]).toBe(fat);
      expect(inputs[inputs.indexOf(fat) + 1]).toBe(field(open, t('nutrition.waterMl')));
      expect(fat.props).toMatchObject({ type: 'number', step: '0.1', value: '' });

      change(fat, '8.7');
      fill(t('nutrition.foodItem'), 'Avocado');
      await send();

      expect(logged().find((row) => row.item === 'Avocado')).toMatchObject({ fat_g: 8.7, protein_g: 0, carbs_g: 0 });
      const after = screen();
      expect(has(after, 'F 8.7g')).toBe(true);
      expect(total(after, t('nutrition.carbsFat'))).toBe('50 / 14.7g');
    });

    it('CONTROL-477DD4F5D2B3 Water (ml) is a number field, saved in whole millilitres and added to the day\'s water', async () => {
      db.seed('nutrition_logs', [OATS]);
      const open = await openLog();
      const water = field(open, t('nutrition.waterMl'));
      expect(water.props).toMatchObject({ type: 'number', value: '' });

      change(water, '749.6');
      fill(t('nutrition.foodItem'), 'Glass of water');
      await send();

      expect(logged().find((row) => row.item === 'Glass of water')).toMatchObject({ water_ml: 750, calories: 0 });
      const after = screen();
      expect(has(after, '750ml')).toBe(true);
      expect(total(after, t('nutrition.water'))).toBe('1.0L');
    });

    it('CONTROL-8D409330F4EF CONTROL-477DD4F5D2B3 Calories and Water refuse a negative amount: the fields start at 0 and a negative one is saved as 0', async () => {
      db.seed('nutrition_logs', [OATS]);
      const open = await openLog();
      // The browser will not submit a number below a field's min…
      expect(field(open, t('nutrition.calories')).props.min).toBe('0');
      expect(field(open, t('nutrition.waterMl')).props.min).toBe('0');

      // …and a save that gets one anyway does not take calories or water off the day.
      fill(t('nutrition.calories'), '-300');
      fill(t('nutrition.waterMl'), '-250');
      fill(t('nutrition.foodItem'), 'Typo');
      await send();

      expect(logged().find((row) => row.item === 'Typo')).toMatchObject({ calories: 0, water_ml: 0 });
      const after = screen();
      expect(total(after, t('nutrition.calories'))).toBe('300');
      expect(total(after, t('nutrition.water'))).toBe('0.3L');
    });

    it('CONTROL-B96C35711AFC Cancel is not a submit, and closes the dialog without saving what was typed', async () => {
      await openLog();
      fill(t('nutrition.foodItem'), 'Never mind');
      const cancel = byName(screen(), t('nutrition.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(writes()).toHaveLength(0);
      expect(has(after, 'Never mind')).toBe(false);
    });

    it('CONTROL-7FA808F9DB49 the form\'s submit button is off until a food item is typed, and off again while the entry is being saved', async () => {
      const open = await openLog();
      const idle = submitButton(open);
      expect(t('nutritionView.log')).toBe('Log');
      expect(text(idle)).toBe(t('nutritionView.log'));
      expect(idle.props.disabled).toBe(true);
      fill(t('nutrition.foodItem'), '  ');
      expect(submitButton(screen()).props.disabled).toBe(true);
      fill(t('nutrition.foodItem'), 'Plum');
      const ready = submitButton(screen());
      expect(ready.props).toMatchObject({ type: 'submit', disabled: false, 'data-loading': false });

      // What the dialog shows while the insert is on its way.
      const during: unknown[] = [];
      faultOn = (table, calls) => {
        if (table === 'nutrition_logs' && calls.some((c) => c.method === 'insert')) {
          const button = submitButton(screen());
          during.push({ disabled: button.props.disabled, loading: button.props['data-loading'] });
        }
        return null;
      };
      await send();

      expect(during).toEqual([{ disabled: true, loading: true }]);
      expect(logged().map((row) => row.item)).toEqual(['Plum']);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });
});
