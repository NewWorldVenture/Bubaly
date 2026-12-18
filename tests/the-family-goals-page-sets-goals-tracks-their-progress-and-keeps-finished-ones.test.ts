// components/modules/goals-module.tsx — the Family Goals page. A household
// sets a goal (a title, a note, a target day), moves it forward in quarter
// steps until it is finished, edits it in the same form, and removes it.
// Every control on the page is driven here the way a person would — click,
// press a key, type, submit — and the outcome is read back from the database,
// the screen and the toasts.
//
// The REAL GoalsModule, rendered with tests/helpers/module-harness.tsx, and
// the REAL goal actions and goals service behind it, against an
// InMemorySupabase. Only module boundaries are replaced: the realtime hook
// (its list is the screen, and changes only when the component re-reads it),
// the Supabase clients, the session, app context, toast, confirm, the locale
// provider and the UI primitives (plain host elements).
//
// The family's clock is New York and the device runs in whatever TZ the suite
// is given.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const asked = vi.hoisted(() => [] as { title: string; body?: string }[]);
/** The network between the page and its actions: slow, or gone. */
const wire = vi.hoisted(() => ({
  gate: null as Promise<void> | null,
  down: false,
  /** An error the server's database answers one of its calls with. */
  fault: null as ((table: string, methods: string[]) => { code?: string; message: string } | null) | null,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness confirm, which also keeps what was asked.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/badge', async () => (await import('./helpers/module-harness')).ui);
// The harness states, with an error state that keeps its retry.
vi.mock('@/components/ui/states', async () => {
  const { createElement: el } = await import('react');
  const { ui } = await import('./helpers/module-harness');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry: () => void }) =>
      el('div', { role: 'alert' }, message, el('button', { type: 'button', onClick: onRetry }, 'Try again')),
  };
});
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// The goal actions run for real, on the server: the session is the same
// member's, and the server client reads and writes the same database (behind
// `withFaults`, so one of its calls can be answered with an error).
vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => {
    if (wire.gate) await wire.gate;
    if (wire.down) throw new TypeError('Failed to fetch');
    return {
      user: { id: h.app.userId },
      active: {
        familyId: h.app.familyId, role: (h.app as Record<string, unknown>).role, member: h.app.selfMember,
        family: { id: h.app.familyId, name: 'Fixture family', timezone: 'America/New_York' },
      },
    };
  },
}));
vi.mock('@/lib/supabase/server', async () => {
  const { withFaults } = await import('./helpers/in-memory-supabase');
  return {
    createServer: async () => withFaults(h.db as object, (table: string, calls: FaultCall[]) =>
      wire.fault?.(table, calls.map((call) => call.method)) ?? null),
  };
});
vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

const { GoalsModule } = await import('@/components/modules/goals-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const NOW = '2026-10-13T12:00:00.000Z'; // 8 AM on Tuesday the 13th in New York
const fail = { code: 'XX000', message: 'database unavailable' };

type Row = Record<string, unknown>;
let db: ReturnType<typeof createInMemorySupabase>;

function as(role: string) { (h.app as Record<string, unknown>).role = role; }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  serverWrites = [];
  h.db = {
    table: (name: string) => db.table(name),
    rpc: (name: string, args?: Record<string, unknown>) => db.rpc(name, args),
    from: (table: string) => {
      const builder = db.from(table);
      if (table !== 'goals') return builder;
      // Note each write asked of `goals`, and stay in the chain.
      const noted: typeof builder = new Proxy(builder, {
        get(target, key) {
          const value = Reflect.get(target, key);
          if (typeof value !== 'function') return value;
          return (...args: unknown[]) => {
            if (key === 'insert' || key === 'update' || key === 'delete') serverWrites.push(String(key));
            const result = Reflect.apply(value, target, args);
            return result === target ? noted : result;
          };
        },
      });
      return noted;
    },
  };
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true;
  h.timeZone = 'America/New_York';
  wire.gate = null; wire.down = false; wire.fault = null;
  asked.length = 0;
  as('parent');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function goal(id: string, title: string, extra: Row = {}): Row {
  return { id, family_id: FAMILY, title, description: null, target_date: null, progress: 0, is_complete: false, created_by: 'user-1', ...extra };
}
/** Two goals under way and one finished. */
function seedGoals() {
  db.seed('goals', [
    goal('g-trip', 'Save for Lisbon', { description: 'Flights and a flat', target_date: '2026-12-01', progress: 25 }),
    goal('g-read', 'Read twenty books', { progress: 50 }),
    goal('g-run', 'Run a 5k', { description: 'Together, in the park', target_date: '2026-09-01', progress: 100, is_complete: true }),
  ]);
}

const screen = () => render(h.hooks, createElement(GoalsModule));
function one<T>(found: T[], what: string): T {
  if (found.length !== 1) throw new Error(`expected one ${what}, found ${found.length}`);
  return found[0];
}
const stored = (id: string): Row => one(db.table('goals').filter((row) => row.id === id), `stored goal ${id}`);
const storedByTitle = (title: string) => db.table('goals').filter((row) => row.title === title);
/** Every write the server was asked to make to `goals` (a refused one included). */
let serverWrites: string[];
const failWrites = (method: string) => { wire.fault = (table, methods) => (table === 'goals' && methods.includes(method) ? fail : null); };

/** A goal's card: the edit target that carries its title, and the card around it. */
const editTarget = (tree: ReactNode, title: string) =>
  one(nodes(tree).filter((n) => n.props.role === 'button' && n.type === 'div' && text(n).includes(title)), `edit target for ${title}`);
const card = (tree: ReactNode, title: string) =>
  one(nodes(tree).filter((n) => n.type === 'div' && typeof n.props.className === 'string'
    && n.props.className.includes('flex flex-col gap-3') && text(n).includes(title)), `card for ${title}`);
const stepsOf = (tree: ReactNode, title: string) => allByName(card(tree, title), /^\d+%$/, 'button');
const step = (tree: ReactNode, title: string, value: number) => one(allByName(card(tree, title), `${value}%`, 'button'), `${value}% step of ${title}`);
const deleteOf = (tree: ReactNode, title: string) => one(allByName(card(tree, title), t('goals.delete'), 'button'), `delete button of ${title}`);
const dialogs = (tree: ReactNode) => nodes(tree).filter((n) => n.props.role === 'dialog');
const dialog = (tree: ReactNode) => one(dialogs(tree), 'dialog');
/** A form field by the label a person reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = one(nodes(dialog(tree)).filter((n) => n.type === 'label' && text(n).trim() === label), `field labelled ${label}`);
  return one(nodes(wrapper.props.children as ReactNode).filter((n) => n.type === 'input' || n.type === 'textarea'), `control in ${label}`);
}
const newGoalIn = (tree: ReactNode, region: string) =>
  one(allByName(one(nodes(tree).filter((n) => n.type === region), region), t('goals.newGoal'), 'button'), `New goal in ${region}`);
async function openNew(): Promise<ReactNode> {
  await click(newGoalIn(screen(), 'header'));
  return screen();
}
async function openEdit(title: string): Promise<ReactNode> {
  await click(editTarget(screen(), title));
  return screen();
}
const press = (node: Node, key: string) => {
  let prevented = false;
  (node.props.onKeyDown as (event: unknown) => void)({ key, preventDefault() { prevented = true; } });
  return prevented;
};

describe('the Family Goals page', () => {
  describe('the list', () => {
    it('shows goals under way first and finished ones under Completed, each with its progress and its target day and year', () => {
      seedGoals();
      const tree = screen();
      const shown = text(tree);

      expect(shown).toContain(t('goals.familyGoals'));
      expect(at(shown, 'Save for Lisbon')).toBeLessThan(at(shown, t('goals.completed')));
      expect(at(shown, 'Read twenty books')).toBeLessThan(at(shown, t('goals.completed')));
      expect(at(shown, t('goals.completed'))).toBeLessThan(at(shown, 'Run a 5k'));
      expect(text(card(tree, 'Save for Lisbon'))).toContain('Flights and a flat');
      expect(text(card(tree, 'Save for Lisbon'))).toContain('Dec 1, 2026');
      expect(text(card(tree, 'Save for Lisbon'))).toContain('25%');
      expect(text(card(tree, 'Run a 5k'))).toContain('Sep 1, 2026');
      expect(text(card(tree, 'Run a 5k'))).toContain('100%');
    });

    it('a goal list that could not be read shows the error, and Try again reads it', async () => {
      seedGoals();
      h.readErrors.goals = 'Could not load the goals.';
      const broken = screen();
      expect(text(one(nodes(broken).filter((n) => n.props.role === 'alert'), 'alert'))).toContain('Could not load the goals.');
      expect(has(broken, 'Save for Lisbon')).toBe(false);

      await click(byName(broken, 'Try again', 'button'));

      expect(h.refreshes).toEqual(['goals']);
      const tree = screen();
      expect(nodes(tree).filter((n) => n.props.role === 'alert')).toHaveLength(0);
      expect(has(tree, 'Save for Lisbon')).toBe(true);
    });
  });

  describe('starting a goal', () => {
    it('New goal in the page header opens the New family goal form', async () => {
      seedGoals();
      expect(dialogs(screen())).toHaveLength(0);

      await click(newGoalIn(screen(), 'header'));

      expect(dialog(screen()).props['aria-label']).toBe(t('dialogTitle.newFamilyGoal'));
      expect(field(screen(), t('goals.goal')).props.defaultValue).toBe('');
    });

    it('New goal under "No goals yet" opens the same form', async () => {
      const empty = screen();
      expect(has(empty, t('goals.noGoalsYet'))).toBe(true);
      const emptyState = one(nodes(empty).filter((n) => n.type === 'div' && text(n).startsWith(t('goals.noGoalsYet'))), 'empty state');

      await click(one(allByName(emptyState, t('goals.newGoal'), 'button'), 'New goal in the empty state'));

      expect(dialog(screen()).props['aria-label']).toBe(t('dialogTitle.newFamilyGoal'));
    });

    it('the Goal field is the title: what is typed there is saved as the goal, and it shows on the page', async () => {
      const tree = await openNew();
      const title = field(tree, t('goals.goal'));
      expect(title.type).toBe('input');
      expect(title.props.name).toBe('title');

      await submit(form(tree), { [String(title.props.name)]: '  Plant a vegetable garden  ' });

      expect(storedByTitle('Plant a vegetable garden')).toEqual([expect.objectContaining({
        family_id: FAMILY, created_by: h.app.userId, description: null, target_date: null, progress: 0, is_complete: false,
      })]);
      expect(h.toasts).toEqual({ success: ['Goal created'], error: [] });
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(text(card(after, 'Plant a vegetable garden'))).toContain('0%');
    });

    it('the Description field is saved with the goal and shown on its card', async () => {
      const tree = await openNew();
      const description = field(tree, t('goals.description'));
      expect(description.type).toBe('textarea');
      expect(description.props.name).toBe('description');

      await submit(form(tree), { title: 'Learn to swim', [String(description.props.name)]: ' Lessons at the town pool ' });

      expect(storedByTitle('Learn to swim')).toEqual([expect.objectContaining({ description: 'Lessons at the town pool' })]);
      expect(text(card(screen(), 'Learn to swim'))).toContain('Lessons at the town pool');
    });

    it('the Target date field is a date picker, and the day picked is saved and shown with its year', async () => {
      const tree = await openNew();
      const target = field(tree, t('goals.targetDate'));
      expect(target.props.type).toBe('date');
      expect(target.props.name).toBe('target_date');

      await submit(form(tree), { title: 'Visit Grandma', [String(target.props.name)]: '2027-03-14' });

      expect(storedByTitle('Visit Grandma')).toEqual([expect.objectContaining({ target_date: '2027-03-14' })]);
      expect(text(card(screen(), 'Visit Grandma'))).toContain('Mar 14, 2027');
    });

    it('a goal with no title is refused with "Title is required" and nothing is saved', async () => {
      const tree = await openNew();

      await submit(form(tree), { title: '   ', description: 'No name yet' });

      expect(h.toasts).toEqual({ success: [], error: [t('goalsModule.titleIsRequired')] });
      expect(db.table('goals')).toEqual([]);
      expect(dialog(screen()).props['aria-label']).toBe(t('dialogTitle.newFamilyGoal'));
    });

    it('a title over 120 characters is refused before anything is sent', async () => {
      const tree = await openNew();

      await submit(form(tree), { title: 'x'.repeat(121) });

      expect(h.toasts).toEqual({ success: [], error: [t('validation.titleTooLong', { max: 120 })] });
      expect(serverWrites).toHaveLength(0);
      expect(db.table('goals')).toEqual([]);
    });

    it('a new goal whose target day has already passed is refused', async () => {
      const tree = await openNew();

      await submit(form(tree), { title: 'Too late', target_date: '2026-10-01' });

      expect(h.toasts).toEqual({ success: [], error: [t('goalsModule.pickATargetDateIn')] });
      expect(db.table('goals')).toEqual([]);
      expect(dialogs(screen())).toHaveLength(1);
    });

    it('a new goal can be due today on the family’s calendar, whatever day the device is on, but not yesterday', async () => {
      // 10 PM on Tuesday the 13th in New York; already the 14th in UTC and Tokyo.
      vi.setSystemTime(new Date('2026-10-14T02:00:00.000Z'));
      const tree = await openNew();
      const target = field(tree, t('goals.targetDate'));
      expect(target.props.name).toBe('target_date');

      await submit(form(tree), { title: 'Yesterday', [String(target.props.name)]: '2026-10-12' });
      expect(h.toasts).toEqual({ success: [], error: [t('goalsModule.pickATargetDateIn')] });
      expect(db.table('goals')).toEqual([]);

      await submit(form(screen()), { title: 'Finish the fence', [String(target.props.name)]: '2026-10-13' });
      expect(h.toasts.error).toEqual([t('goalsModule.pickATargetDateIn')]);
      expect(storedByTitle('Finish the fence')).toEqual([expect.objectContaining({ target_date: '2026-10-13' })]);
      expect(text(card(screen(), 'Finish the fence'))).toContain('Oct 13, 2026');
    });

    it('a save the database refuses says so, keeps the form open and adds nothing to the page', async () => {
      const tree = await openNew();
      failWrites('insert');

      await submit(form(tree), { title: 'Learn the ukulele' });

      expect(h.toasts.success).toEqual([]);
      expect(h.toasts.error).toEqual(['Could not create that goal.']);
      expect(db.table('goals')).toEqual([]);
      const after = screen();
      expect(dialogs(after)).toHaveLength(1);
      expect(byName(after, 'Create goal', 'button').props.disabled).toBe(false);
    });

    it('a save that never reaches the server says the connection failed and lets the person try again', async () => {
      const tree = await openNew();
      wire.down = true;

      await submit(form(tree), { title: 'Learn the ukulele' });

      expect(h.toasts).toEqual({ success: [], error: [describeDbError(new TypeError('Failed to fetch'))] });
      expect(h.toasts.error[0]).toBe(t('dbError.network'));
      expect(dialogs(screen())).toHaveLength(1);

      wire.down = false;
      await submit(form(screen()), { title: 'Learn the ukulele' });
      expect(storedByTitle('Learn the ukulele')).toHaveLength(1);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });

  describe('the form’s buttons', () => {
    it('Create goal is the form’s submit button, and it is busy and saves once while a save is on its way', async () => {
      const tree = await openNew();
      const create = byName(form(tree), 'Create goal', 'button');
      expect(create.props.type).toBe('submit');
      expect(create.props.disabled).toBe(false);

      let release = () => {};
      wire.gate = new Promise<void>((resolve) => { release = resolve; });
      const first = submit(form(tree), { title: 'Bake bread weekly' });
      await settle();
      const busy = byName(form(screen()), 'Create goal', 'button');
      expect(busy.props['data-loading']).toBe(true);
      expect(busy.props.disabled).toBe(true);
      // A second press while the first is on its way sends nothing more.
      const second = submit(form(screen()), { title: 'Bake bread weekly' });
      release();
      await first; await second; await settle();

      expect(storedByTitle('Bake bread weekly')).toHaveLength(1);
      expect(h.toasts.success).toEqual(['Goal created']);
    });

    it('Save is the edit form’s submit button, and it stores the changed goal and shows it on the card', async () => {
      seedGoals();
      const tree = await openEdit('Save for Lisbon');
      const save = byName(form(tree), 'Save', 'button');
      expect(save.props.type).toBe('submit');
      expect(allByName(form(tree), 'Create goal', 'button')).toHaveLength(0);
      const title = field(tree, t('goals.goal'));
      const description = field(tree, t('goals.description'));
      const target = field(tree, t('goals.targetDate'));
      // The form opens on the goal as it is.
      expect([title.props.defaultValue, description.props.defaultValue, target.props.defaultValue])
        .toEqual(['Save for Lisbon', 'Flights and a flat', '2026-12-01']);

      await submit(form(tree), {
        [String(title.props.name)]: 'Save for Porto',
        [String(description.props.name)]: 'Train tickets',
        [String(target.props.name)]: '2027-02-20',
      });

      expect(stored('g-trip')).toMatchObject({ title: 'Save for Porto', description: 'Train tickets', target_date: '2027-02-20', progress: 25, is_complete: false });
      expect(db.table('goals')).toHaveLength(3);
      expect(h.toasts).toEqual({ success: ['Goal updated'], error: [] });
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(has(after, 'Save for Lisbon')).toBe(false);
      expect(text(card(after, 'Save for Porto'))).toContain('Train tickets');
      expect(text(card(after, 'Save for Porto'))).toContain('Feb 20, 2027');
    });

    it('Cancel is a plain button that closes the form and saves nothing', async () => {
      seedGoals();
      const before = structuredClone(db.table('goals'));
      const tree = await openEdit('Read twenty books');
      const cancel = byName(form(tree), t('goals.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('goals')).toEqual(before);
      expect(serverWrites).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });
  });

  describe('the form’s dialog', () => {
    it('is titled "New family goal" for a new goal and "Edit goal" for an existing one', async () => {
      seedGoals();
      expect(dialog(await openNew()).props['aria-label']).toBe('New family goal');
      (dialog(screen()).props.onClose as () => void)();
      expect(dialog(await openEdit('Run a 5k')).props['aria-label']).toBe('Edit goal');
    });

    it('closing the dialog itself takes the form away, and the next one opens blank', async () => {
      seedGoals();
      const tree = await openEdit('Save for Lisbon');
      expect(field(tree, t('goals.goal')).props.defaultValue).toBe('Save for Lisbon');

      (dialog(tree).props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(field(await openNew(), t('goals.goal')).props.defaultValue).toBe('');
      expect(serverWrites).toHaveLength(0);
    });
  });

  describe('a goal under way', () => {
    it('its card opens it for editing, steps it forward, and (for a parent) removes it', async () => {
      seedGoals();
      // Edit: the form opens on THIS goal, not its neighbour.
      expect(field(await openEdit('Read twenty books'), t('goals.goal')).props.defaultValue).toBe('Read twenty books');
      (dialog(screen()).props.onClose as () => void)();

      // Progress.
      await click(step(screen(), 'Read twenty books', 75));
      expect(stored('g-read')).toMatchObject({ progress: 75, is_complete: false });
      expect(stored('g-trip')).toMatchObject({ progress: 25 });
      expect(text(card(screen(), 'Read twenty books'))).toContain('75%');

      // Delete.
      await click(deleteOf(screen(), 'Read twenty books'));
      expect(db.table('goals').map((row) => row.id).sort()).toEqual(['g-run', 'g-trip']);
      expect(has(screen(), 'Read twenty books')).toBe(false);
      expect(has(screen(), 'Save for Lisbon')).toBe(true);
    });
  });

  describe('a finished goal', () => {
    it('its card opens it for editing and removes it, and offers no progress steps', async () => {
      seedGoals();
      expect(stepsOf(screen(), 'Run a 5k')).toHaveLength(0);
      expect(stepsOf(screen(), 'Save for Lisbon')).toHaveLength(4);

      const tree = await openEdit('Run a 5k');
      expect(field(tree, t('goals.goal')).props.defaultValue).toBe('Run a 5k');
      expect(field(tree, t('goals.targetDate')).props.defaultValue).toBe('2026-09-01');
      // A finished goal keeps its past target day when it is edited.
      await submit(form(tree), { title: 'Run a 10k' });
      expect(stored('g-run')).toMatchObject({ title: 'Run a 10k', target_date: '2026-09-01', progress: 100, is_complete: true });
      expect(at(text(screen()), t('goals.completed'))).toBeLessThan(at(text(screen()), 'Run a 10k'));

      await click(deleteOf(screen(), 'Run a 10k'));
      expect(db.table('goals').map((row) => row.id).sort()).toEqual(['g-read', 'g-trip']);
      const after = screen();
      expect(has(after, 'Run a 10k')).toBe(false);
      expect(has(after, t('goals.completed'))).toBe(false);
    });
  });

  describe('the part of a card that opens the goal', () => {
    it('is a button a keyboard can reach, and a click, Enter or Space opens the goal for editing', async () => {
      seedGoals();
      const target = editTarget(screen(), 'Save for Lisbon');
      expect(target.props.role).toBe('button');
      expect(target.props.tabIndex).toBe(0);
      expect(text(target)).toContain('Save for Lisbon');

      await click(target);
      expect(field(screen(), t('goals.goal')).props.defaultValue).toBe('Save for Lisbon');
      (dialog(screen()).props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);

      // Another key does nothing and is left to the browser.
      expect(press(editTarget(screen(), 'Save for Lisbon'), 'Tab')).toBe(false);
      expect(dialogs(screen())).toHaveLength(0);

      expect(press(editTarget(screen(), 'Save for Lisbon'), 'Enter')).toBe(true);
      expect(field(screen(), t('goals.description')).props.defaultValue).toBe('Flights and a flat');
      (dialog(screen()).props.onClose as () => void)();

      expect(press(editTarget(screen(), 'Read twenty books'), ' ')).toBe(true);
      expect(field(screen(), t('goals.goal')).props.defaultValue).toBe('Read twenty books');
    });
  });

  describe('the delete button', () => {
    it('is named Delete, removes that goal, says "Goal removed" and takes it off the page', async () => {
      seedGoals();
      const button = deleteOf(screen(), 'Save for Lisbon');
      expect(button.props['aria-label']).toBe('Delete');
      expect(button.props.disabled).toBe(false);

      await click(button);

      expect(db.table('goals').map((row) => row.id).sort()).toEqual(['g-read', 'g-run']);
      expect(h.toasts).toEqual({ success: [t('goalsModule.goalRemoved')], error: [] });
      const after = screen();
      expect(has(after, 'Save for Lisbon')).toBe(false);
      expect(has(after, 'Read twenty books')).toBe(true);
    });

    it('asks “Delete “Save for Lisbon”?” first, and a No keeps the goal and sends nothing', async () => {
      seedGoals();
      h.confirmAnswer = false;

      await click(deleteOf(screen(), 'Save for Lisbon'));

      expect(asked).toEqual([{ title: 'Delete “Save for Lisbon”?', body: 'This can’t be undone.' }]);
      expect(asked[0]).toEqual({ title: t('confirm.deleteNamed', { name: 'Save for Lisbon' }), body: t('confirm.cannotBeUndone') });
      expect(serverWrites).toEqual([]);
      expect(db.table('goals')).toHaveLength(3);
      expect(h.toasts).toEqual({ success: [], error: [] });
      const after = screen();
      expect(has(after, 'Save for Lisbon')).toBe(true);
      expect(deleteOf(after, 'Save for Lisbon').props.disabled).toBe(false);
    });

    it('asks once, naming the goal, and a Yes removes it', async () => {
      seedGoals();

      await click(deleteOf(screen(), 'Run a 5k'));

      expect(asked).toEqual([{ title: 'Delete “Run a 5k”?', body: 'This can’t be undone.' }]);
      expect(serverWrites).toEqual(['delete']);
      expect(db.table('goals').map((row) => row.id).sort()).toEqual(['g-read', 'g-trip']);
    });

    it('is disabled on that goal alone while the delete is on its way', async () => {
      seedGoals();
      let release = () => {};
      wire.gate = new Promise<void>((resolve) => { release = resolve; });
      const going = click(deleteOf(screen(), 'Save for Lisbon'));
      await settle();

      const during = screen();
      expect(deleteOf(during, 'Save for Lisbon').props.disabled).toBe(true);
      expect(stepsOf(during, 'Save for Lisbon').map((n) => n.props.disabled)).toEqual([true, true, true, true]);
      expect(deleteOf(during, 'Read twenty books').props.disabled).toBe(false);

      release();
      await going; await settle();
      expect(db.table('goals').map((row) => row.id).sort()).toEqual(['g-read', 'g-run']);
    });

    it('a delete the database refuses says so and leaves the goal on the page', async () => {
      seedGoals();
      failWrites('delete');

      await click(deleteOf(screen(), 'Save for Lisbon'));

      expect(h.toasts.success).toEqual([]);
      expect(h.toasts.error).toEqual(['Could not remove that goal.']);
      expect(db.table('goals')).toHaveLength(3);
      const after = screen();
      expect(has(after, 'Save for Lisbon')).toBe(true);
      expect(deleteOf(after, 'Save for Lisbon').props.disabled).toBe(false);
    });

    it.each(['teen', 'child'])('is not offered to a %s, who can still step a goal forward', async (role) => {
      seedGoals();
      as(role);
      const tree = screen();
      expect(allByName(tree, t('goals.delete'), 'button')).toHaveLength(0);

      await click(step(tree, 'Save for Lisbon', 50));
      expect(stored('g-trip')).toMatchObject({ progress: 50 });
    });
  });

  describe('a guest or a caregiver, whose goal changes the household refuses', () => {
    it.each(['guest', 'caregiver'])('a %s reads the goals and is offered no New goal, no edit, no progress step and no delete', async (role) => {
      seedGoals();
      as(role);
      const tree = screen();

      expect(text(card(tree, 'Save for Lisbon'))).toContain('Flights and a flat');
      expect(text(card(tree, 'Save for Lisbon'))).toContain(`${t('goals.progress')}25%`);
      expect(text(card(tree, 'Run a 5k'))).toContain(`${t('goals.progress')}100%`);
      expect(nodes(tree).filter((n) => n.type === 'button')).toEqual([]);
      expect(nodes(tree).filter((n) => n.props.role === 'button' || n.props.onClick || n.props.onKeyDown || n.props.tabIndex !== undefined)).toEqual([]);
      expect(dialogs(tree)).toHaveLength(0);
    });

    it.each(['guest', 'caregiver'])('a %s with no goals to read sees "No goals yet" with no New goal under it', async (role) => {
      as(role);
      const tree = screen();

      expect(has(tree, t('goals.noGoalsYet'))).toBe(true);
      expect(allByName(tree, t('goals.newGoal'), 'button')).toEqual([]);
      expect(nodes(tree).filter((n) => n.type === 'button')).toEqual([]);
    });
  });

  describe('the progress steps', () => {
    it('are 25%, 50%, 75% and 100%, and a step saves that progress and shows it on the card', async () => {
      seedGoals();
      expect(stepsOf(screen(), 'Save for Lisbon').map((n) => text(n))).toEqual(['25%', '50%', '75%', '100%']);

      await click(step(screen(), 'Save for Lisbon', 75));

      expect(stored('g-trip')).toMatchObject({ progress: 75, is_complete: false });
      expect(stored('g-read')).toMatchObject({ progress: 50 });
      expect(h.toasts).toEqual({ success: [], error: [] });
      const after = screen();
      expect(text(card(after, 'Save for Lisbon'))).toContain(`${t('goals.progress')}75%`);
      // The steps reached are marked, the one not reached is not.
      expect(stepsOf(after, 'Save for Lisbon').map((n) => String(n.props.className).includes('border-brand')))
        .toEqual([true, true, true, false]);
    });

    it('the 100% step finishes the goal: it is saved as complete, celebrated, and moves under Completed', async () => {
      seedGoals();

      await click(step(screen(), 'Read twenty books', 100));

      expect(stored('g-read')).toMatchObject({ progress: 100, is_complete: true });
      expect(h.toasts).toEqual({ success: [t('goalsModule.goalCompleted')], error: [] });
      const after = screen();
      expect(at(text(after), t('goals.completed'))).toBeLessThan(at(text(after), 'Read twenty books'));
      expect(stepsOf(after, 'Read twenty books')).toHaveLength(0);
    });

    it('are disabled on that goal alone while a step is on its way', async () => {
      seedGoals();
      let release = () => {};
      wire.gate = new Promise<void>((resolve) => { release = resolve; });
      const going = click(step(screen(), 'Save for Lisbon', 50));
      await settle();

      const during = screen();
      expect(stepsOf(during, 'Save for Lisbon').map((n) => n.props.disabled)).toEqual([true, true, true, true]);
      expect(deleteOf(during, 'Save for Lisbon').props.disabled).toBe(true);
      expect(stepsOf(during, 'Read twenty books').map((n) => n.props.disabled)).toEqual([false, false, false, false]);

      release();
      await going; await settle();
      expect(stored('g-trip')).toMatchObject({ progress: 50 });
      expect(stepsOf(screen(), 'Save for Lisbon').map((n) => n.props.disabled)).toEqual([false, false, false, false]);
    });

    it('a step the database refuses says so and leaves the progress as it was', async () => {
      seedGoals();
      failWrites('update');

      await click(step(screen(), 'Save for Lisbon', 100));

      expect(h.toasts.success).toEqual([]);
      expect(h.toasts.error).toEqual(['Could not update that goal.']);
      expect(stored('g-trip')).toMatchObject({ progress: 25, is_complete: false });
      expect(text(card(screen(), 'Save for Lisbon'))).toContain(`${t('goals.progress')}25%`);
    });
  });
});
