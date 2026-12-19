// Life & Milestones, control by control (components/modules/life-events-module.tsx).
//
// The page has three jobs: it shows the family what Bubaly knows about them and
// lets a planner add, pin, edit and remove those facts; it offers the playbooks
// (and the ones the household's own rows say are coming up) and starts one on a
// chosen date; and it keeps each running playbook's checklist, with Complete,
// Reopen, Archive and a tick per step.
//
// Driven here: the REAL module through tests/helpers/module-harness.tsx, and the
// REAL fact, plan-status and checklist server actions against an in-memory
// database. Only the launcher is a stand-in (it writes across five services and
// has its own suites); the test answers for it and reads what it was asked.
//
// None of family_facts, life_event_plans or life_event_plan_items is in the
// realtime publication (lib/realtime/published-tables.ts), so the harness never
// delivers an event for them: what the screen shows after a write is what the
// module itself re-read.
import { createElement, type ComponentType, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { LifeEventSuggestion } from '@/lib/life-events/detect';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  /** The role the SERVER sees, which a test can set apart from the screen's. */
  role: 'parent',
  /** Every server action the module called, in order, with its arguments. */
  calls: [] as unknown[][],
  /** Holds saveFactAction open, so the dialog can be read mid-save. */
  saveGate: null as Promise<void> | null,
  /** The launcher's answer. */
  launch: null as ((templateKey: string, eventDate?: string | null) => Promise<unknown>) | null,
  /** `useConfirm()` questions, as asked. */
  asked: [] as { title: string; body?: string }[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { server.asked.push({ title: request.title, body: request.body }); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    // The shared stub drops `onRetry`; this page has two retries to drive.
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
// The server side: the session and the database.
vi.mock('next/cache', () => ({ revalidatePath() {} }));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => h.db, createServiceClient: () => h.db }));
vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => ({
    user: { id: `user-${server.role}`, email: null }, memberships: [],
    active: { familyId: h.app.familyId, role: server.role, member: { id: `member-${server.role}` }, family: { id: h.app.familyId, timezone: 'UTC' } },
  }),
}));
vi.mock('@/lib/i18n/server', async () => {
  const messages = await import('@/lib/i18n/messages');
  const { translate: tr } = await import('@/lib/i18n/translate');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => tr(messages.SOURCE_MESSAGES, key, params) };
});
// The real actions, each noting how it was called.
vi.mock('@/app/(app)/dashboard/knowledge/actions', async (original) => {
  const real = await original<typeof import('@/app/(app)/dashboard/knowledge/actions')>();
  return {
    ...real,
    saveFactAction: async (...args: Parameters<typeof real.saveFactAction>) => {
      server.calls.push(['saveFact', ...args]);
      await server.saveGate;
      return real.saveFactAction(...args);
    },
    setFactPinnedAction: async (...args: Parameters<typeof real.setFactPinnedAction>) => { server.calls.push(['setFactPinned', ...args]); return real.setFactPinnedAction(...args); },
    forgetFactAction: async (...args: Parameters<typeof real.forgetFactAction>) => { server.calls.push(['forgetFact', ...args]); return real.forgetFactAction(...args); },
  };
});
vi.mock('@/app/(app)/dashboard/life-event-actions', async (original) => {
  const real = await original<typeof import('@/app/(app)/dashboard/life-event-actions')>();
  return {
    ...real,
    launchLifeEventAction: async (templateKey: string, eventDate?: string | null) => {
      server.calls.push(['launch', templateKey, eventDate]);
      return server.launch!(templateKey, eventDate);
    },
    setLifeEventStatusAction: async (...args: Parameters<typeof real.setLifeEventStatusAction>) => { server.calls.push(['setStatus', ...args]); return real.setLifeEventStatusAction(...args); },
  };
});
vi.mock('@/app/(app)/dashboard/life-events/actions', async (original) => {
  const real = await original<typeof import('@/app/(app)/dashboard/life-events/actions')>();
  return {
    ...real,
    setLifeEventItemDoneAction: async (...args: Parameters<typeof real.setLifeEventItemDoneAction>) => { server.calls.push(['setItemDone', ...args]); return real.setLifeEventItemDoneAction(...args); },
  };
});

const { LifeEventsModule } = await import('@/components/modules/life-events-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const GUEST_REFUSED = 'Guests can view this, but not change it.';
const MOVE = 'plan-move';
const PET = 'plan-pet';
const BOXES = 'step-boxes';
const VAN = 'step-van';
const PIZZA = 'fact-pizza';
const BEDTIME = 'fact-bedtime';
let db: InMemorySupabase;

type ModuleProps = { suggestions?: LifeEventSuggestion[]; suggestionsUnavailable?: boolean };
const screen = (props: ModuleProps = {}) => render(h.hooks, createElement(LifeEventsModule as ComponentType<ModuleProps>, props));

const row = (table: string, id: string) => db.table(table).find((r) => r.id === id);
const dialog = (tree: ReactNode) => nodes(tree).find((node) => node.props.role === 'dialog');
const callsTo = (name: string) => server.calls.filter((call) => call[0] === name).map((call) => call.slice(1));

/** The control of a dialog's field, found by the field's label. */
function field(tree: ReactNode, label: string, type: 'input' | 'select' | 'textarea'): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && (node.props.children as ReactNode[])[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper).find((node) => node.type === type);
  if (!control) throw new Error(`field ${label} holds no ${type}`);
  return control;
}
/** The card of one fact: the smallest element holding its label and its buttons. */
function factCard(tree: ReactNode, label: string): Node {
  const cards = nodes(tree).filter((node) => node.type === 'div' && has(node, label) && allByName(node, t('lifeEvents.edit')).length === 1);
  if (!cards.length) throw new Error(`no fact card for ${label}`);
  return cards[cards.length - 1];
}
/** The card of one running playbook. */
function planCard(tree: ReactNode, title: string): Node {
  const cards = nodes(tree).filter((node) => node.type === 'div' && has(node, title) && allByName(node, t('lifeEvents.archive')).length === 1);
  if (!cards.length) throw new Error(`no playbook card for ${title}`);
  return cards[cards.length - 1];
}
/** A checklist step's tick: the button carrying the step's title. */
function tick(tree: ReactNode, title: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'button' && has(node, title));
  expect(found).toHaveLength(1);
  return found[0];
}
/** A playbook tile in "Start a life-event playbook". */
function tile(tree: ReactNode, title: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'button' && has(node, title) && has(node, t('lifeEvents.guidedSteps')));
  expect(found).toHaveLength(1);
  return found[0];
}
/** Type into each field of the open fact dialog, re-rendering as React would. */
function fill(values: { label?: string; value?: string; kind?: string; notes?: string }, props: ModuleProps = {}): ReactNode {
  let tree = screen(props);
  const steps: [string | undefined, string, 'input' | 'select' | 'textarea'][] = [
    [values.label, t('lifeEvents.label'), 'input'], [values.value, t('lifeEvents.value'), 'input'],
    [values.kind, t('lifeEvents.kind'), 'select'], [values.notes, t('lifeEvents.notesOptional'), 'textarea'],
  ];
  for (const [value, label, type] of steps) {
    if (value === undefined) continue;
    change(field(tree, label, type), value);
    tree = screen(props);
    expect(field(tree, label, type).props.value).toBe(value);
  }
  return tree;
}
async function submitForm(tree: ReactNode): Promise<void> {
  await (form(tree).props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
  await settle();
}

function setRole(screenRole: string, serverRole = screenRole) {
  server.role = serverRole;
  (h.app as unknown as { role: string }).role = screenRole;
  h.app.userId = `user-${screenRole}`;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-23T12:00:00.000Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC'; h.confirmAnswer = true;
  server.calls = []; server.saveGate = null; server.asked = [];
  server.launch = async () => ({ ok: true, planId: 'plan-new', created: { items: 12, todos: 3, reminders: 2, handoff: null } });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('confirm', () => true);
  db.seed('family_members', ['parent', 'guest'].map((role) => ({
    id: `member-${role}`, family_id: h.app.familyId, user_id: `user-${role}`, role, display_name: role, is_active: true,
  })));
  db.seed('life_event_plans', [
    { id: MOVE, family_id: h.app.familyId, template_key: 'moving', title: 'Moving Home', status: 'active', event_date: '2026-12-01', created_by: 'user-parent' },
    { id: PET, family_id: h.app.familyId, template_key: 'new_pet', title: 'New Pet', status: 'completed', event_date: null, created_by: 'user-parent' },
  ]);
  db.seed('life_event_plan_items', [
    { id: BOXES, family_id: h.app.familyId, plan_id: MOVE, title: 'Order moving boxes', category: 'buy', due_on: '2026-11-10', is_done: false, sort: 1, note: null },
    { id: VAN, family_id: h.app.familyId, plan_id: MOVE, title: 'Book the van', category: 'book', due_on: '2026-11-20', is_done: true, sort: 2, note: null },
  ]);
  db.seed('family_facts', [
    { id: PIZZA, family_id: h.app.familyId, member_id: null, category: 'preference', label: 'Friday tradition', value: 'Pizza and a movie',
      notes: 'Thin crust', is_pinned: false, source: 'user', confidence: 100, created_by: 'user-parent', expires_at: null },
    { id: BEDTIME, family_id: h.app.familyId, member_id: null, category: 'about', label: 'Bedtime', value: 'Lights out at eight',
      notes: null, is_pinned: true, source: 'user', confidence: 100, created_by: 'user-parent', expires_at: null },
  ]);
  setRole('parent');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Life & Milestones', () => {
  it('CONTROL-1EDF7B23F70F a failed read shows the error with a retry that re-reads facts, playbooks and steps', async () => {
    h.readErrors = { life_event_plans: 'network down' };
    const broken = screen();
    expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain(t('lifeEventsModule.couldNotLoadLifeAnd'));
    expect(has(broken, 'Moving Home')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['family_facts', 'life_event_plans', 'life_event_plan_items']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(healed, 'Moving Home')).toBe(true);
    expect(has(healed, 'Pizza and a movie')).toBe(true);
  });

  describe('what Bubaly has learned', () => {
    it('CONTROL-6F154536E97F CONTROL-D0EB4655D90A Add opens an empty "Tell Bubaly something" dialog', async () => {
      expect(dialog(screen())).toBeUndefined();

      await click(byName(screen(), 'Add', 'button'));

      const open = screen();
      expect(dialog(open)!.props['aria-label']).toBe('Tell Bubaly something');
      expect(field(open, 'Label', 'input').props.value).toBe('');
      expect(field(open, 'Value', 'input').props.value).toBe('');
      expect(field(open, 'Kind', 'select').props.value).toBe('preference');
      expect(field(open, 'Notes (optional)', 'textarea').props.value).toBe('');
    });

    it('CONTROL-88ACE8753043 closing the fact dialog from the modal itself dismisses it and saves nothing', async () => {
      await click(byName(screen(), 'Add', 'button'));
      const open = fill({ label: 'Sunday', value: 'Pancakes' });

      (dialog(open)!.props.onClose as () => void)();

      expect(dialog(screen())).toBeUndefined();
      expect(server.calls).toEqual([]);
      expect(db.table('family_facts')).toHaveLength(2);
    });

    it('CONTROL-98FE36BB7022 Cancel in the fact dialog dismisses it and saves nothing', async () => {
      await click(byName(screen(), 'Add', 'button'));
      const open = fill({ label: 'Sunday', value: 'Pancakes' });
      const cancel = byName(dialog(open), 'Cancel', 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialog(screen())).toBeUndefined();
      expect(server.calls).toEqual([]);
      expect(db.table('family_facts')).toHaveLength(2);
    });

    it('CONTROL-4BFDB0D1DC4A the Label field is what the new fact is called', async () => {
      await click(byName(screen(), 'Add', 'button'));
      const label = field(screen(), 'Label', 'input');
      expect(label.props.placeholder).toBe('Friday tradition');
      expect(label.props.autoFocus).toBe(true);

      await submitForm(fill({ label: '  Sunday breakfast  ', value: 'Pancakes' }));

      expect(callsTo('saveFact')).toEqual([[null, { label: 'Sunday breakfast', value: 'Pancakes', category: 'preference', notes: null }]]);
      expect(db.table('family_facts').find((r) => r.label === 'Sunday breakfast')).toMatchObject({ value: 'Pancakes', source: 'user', family_id: h.app.familyId });
    });

    it('CONTROL-C8C86686F170 the Value field is what the new fact says', async () => {
      await click(byName(screen(), 'Add', 'button'));
      expect(field(screen(), 'Value', 'input').props.placeholder).toBe('Pizza & movie night');

      await submitForm(fill({ label: 'Road trips', value: '  Dad drives, Mum navigates  ' }));

      expect(callsTo('saveFact')).toEqual([[null, { label: 'Road trips', value: 'Dad drives, Mum navigates', category: 'preference', notes: null }]]);
      expect(db.table('family_facts').find((r) => r.label === 'Road trips')).toMatchObject({ value: 'Dad drives, Mum navigates' });
    });

    it('CONTROL-23B82F0DBD7E the Kind select offers Preference, About us and Important, and files the fact under the one picked', async () => {
      await click(byName(screen(), 'Add', 'button'));
      const kind = field(screen(), 'Kind', 'select');
      const options = nodes(kind.props.children as ReactNode).filter((node) => node.type === 'option');
      expect(options.map((option) => [option.props.value, text(option)])).toEqual([
        ['preference', 'Preference'], ['about', 'About us'], ['important', 'Important'],
      ]);

      await submitForm(fill({ label: 'Surname', value: 'Okafor', kind: 'about' }));

      expect(callsTo('saveFact')).toEqual([[null, { label: 'Surname', value: 'Okafor', category: 'about', notes: null }]]);
      expect(db.table('family_facts').find((r) => r.label === 'Surname')).toMatchObject({ category: 'about' });
    });

    it('CONTROL-34066214656A the Notes field is saved with the fact, and left empty it saves no note', async () => {
      await click(byName(screen(), 'Add', 'button'));

      await submitForm(fill({ label: 'Sunday breakfast', value: 'Pancakes', notes: '  Blueberries when in season  ' }));

      expect(callsTo('saveFact')).toEqual([[null, { label: 'Sunday breakfast', value: 'Pancakes', category: 'preference', notes: 'Blueberries when in season' }]]);
      expect(db.table('family_facts').find((r) => r.label === 'Sunday breakfast')).toMatchObject({ notes: 'Blueberries when in season' });
    });

    it('CONTROL-9F293B2CB39D the form refuses a fact with no label or no value, and says which is needed', async () => {
      await click(byName(screen(), 'Add', 'button'));

      await submitForm(fill({ label: '   ', value: 'Pancakes' }));
      await submitForm(fill({ label: 'Sunday breakfast', value: '  ' }));

      expect(h.toasts.error).toEqual(['Add a label and a value', 'Add a label and a value']);
      expect(server.calls).toEqual([]);
      expect(db.table('family_facts')).toHaveLength(2);
      expect(dialog(screen())).toBeTruthy();
    });

    it('CONTROL-18BECEE0BD32 the submit button saves the fact, is held while saving, then the dialog closes with a confirmation', async () => {
      await click(byName(screen(), 'Add', 'button'));
      const ready = fill({ label: 'Sunday breakfast', value: 'Pancakes' });
      const add = byName(form(ready), 'Add', 'button');
      expect(add.props.type).toBe('submit');
      expect(add.props.disabled).toBe(false);

      let release!: () => void;
      server.saveGate = new Promise<void>((resolve) => { release = resolve; });
      const saving = submitForm(ready);
      await settle();
      const held = byName(form(screen()), 'Saving…', 'button');
      expect(held.props.type).toBe('submit');
      expect(held.props.disabled).toBe(true);
      release();
      await saving;

      expect(h.toasts).toEqual({ success: ['Saved'], error: [] });
      const after = screen();
      expect(dialog(after)).toBeUndefined();
      expect(db.table('family_facts')).toHaveLength(3);
      // The page shows what was just saved, without a reload.
      expect(has(factCard(after, 'Sunday breakfast'), 'Pancakes')).toBe(true);
    });

    it('CONTROL-18BECEE0BD32 a save the server refuses shows its reason and keeps the dialog and what was typed', async () => {
      setRole('parent', 'guest');
      await click(byName(screen(), 'Add', 'button'));

      await submitForm(fill({ label: 'Sunday breakfast', value: 'Pancakes' }));

      expect(h.toasts).toEqual({ success: [], error: [GUEST_REFUSED] });
      const still = screen();
      expect(dialog(still)).toBeTruthy();
      expect(field(still, 'Label', 'input').props.value).toBe('Sunday breakfast');
      expect(byName(form(still), 'Add', 'button').props.disabled).toBe(false);
      expect(db.table('family_facts')).toHaveLength(2);
    });

    it('CONTROL-D61F0B4980FE Pin pins an unpinned fact and Unpin releases a pinned one', async () => {
      const tree = screen();
      const pin = byName(factCard(tree, 'Friday tradition'), 'Pin', 'button');
      const unpin = byName(factCard(tree, 'Bedtime'), 'Unpin', 'button');
      expect(allByName(tree, 'Pin', 'button')).toHaveLength(1);
      expect(allByName(tree, 'Unpin', 'button')).toHaveLength(1);

      await click(pin);
      await click(unpin);

      expect(callsTo('setFactPinned')).toEqual([[PIZZA, true], [BEDTIME, false]]);
      expect(row('family_facts', PIZZA)).toMatchObject({ is_pinned: true });
      expect(row('family_facts', BEDTIME)).toMatchObject({ is_pinned: false });
      expect(h.toasts.error).toEqual([]);
      // The cards now offer the opposite: the screen followed the write.
      const after = screen();
      expect(byName(factCard(after, 'Friday tradition'), 'Unpin', 'button')).toBeTruthy();
      expect(byName(factCard(after, 'Bedtime'), 'Pin', 'button')).toBeTruthy();
    });

    it('CONTROL-D61F0B4980FE a pin the server refuses is reported and nothing is pinned', async () => {
      setRole('parent', 'guest');

      await click(byName(factCard(screen(), 'Friday tradition'), 'Pin', 'button'));

      expect(h.toasts.error).toEqual([GUEST_REFUSED]);
      expect(row('family_facts', PIZZA)).toMatchObject({ is_pinned: false });
      expect(byName(factCard(screen(), 'Friday tradition'), 'Pin', 'button')).toBeTruthy();
    });

    it('CONTROL-B01CA3614918 Edit opens the dialog on that fact, and saving changes that fact alone', async () => {
      await click(byName(factCard(screen(), 'Bedtime'), 'Edit', 'button'));

      const open = screen();
      expect(dialog(open)!.props['aria-label']).toBe('Edit');
      expect(field(open, 'Label', 'input').props.value).toBe('Bedtime');
      expect(field(open, 'Value', 'input').props.value).toBe('Lights out at eight');
      expect(field(open, 'Kind', 'select').props.value).toBe('about');
      expect(field(open, 'Notes (optional)', 'textarea').props.value).toBe('');
      expect(byName(form(open), 'Save', 'button').props.type).toBe('submit');

      await submitForm(fill({ value: 'Lights out at nine', kind: 'important', notes: 'Weekends only' }));

      expect(callsTo('saveFact')).toEqual([[BEDTIME, { label: 'Bedtime', value: 'Lights out at nine', category: 'important', notes: 'Weekends only' }]]);
      expect(row('family_facts', BEDTIME)).toMatchObject({ label: 'Bedtime', value: 'Lights out at nine', category: 'important', notes: 'Weekends only' });
      expect(row('family_facts', PIZZA)).toMatchObject({ value: 'Pizza and a movie', category: 'preference', notes: 'Thin crust' });
      expect(db.table('family_facts')).toHaveLength(2);
      expect(h.toasts).toEqual({ success: ['Updated'], error: [] });
      const after = screen();
      expect(dialog(after)).toBeUndefined();
      expect(has(factCard(after, 'Bedtime'), 'Lights out at nine')).toBe(true);
      expect(has(factCard(after, 'Bedtime'), 'Weekends only')).toBe(true);
      expect(has(after, 'Lights out at eight')).toBe(false);
    });

    it('CONTROL-7499F804453B Remove asks first, and a declined question removes nothing', async () => {
      const asked: string[] = [];
      vi.stubGlobal('confirm', (question: string) => { asked.push(question); return false; });

      await click(byName(factCard(screen(), 'Friday tradition'), 'Remove', 'button'));

      expect(asked).toEqual(['Remove this?']);
      expect(server.calls).toEqual([]);
      expect(row('family_facts', PIZZA)).toBeTruthy();
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-7499F804453B Remove, once confirmed, forgets that fact and no other', async () => {
      await click(byName(factCard(screen(), 'Friday tradition'), 'Remove', 'button'));

      expect(callsTo('forgetFact')).toEqual([[PIZZA]]);
      expect(row('family_facts', PIZZA)).toBeUndefined();
      expect(row('family_facts', BEDTIME)).toBeTruthy();
      expect(h.toasts).toEqual({ success: ['Removed'], error: [] });
      // "Removed" is true of the page too.
      const after = screen();
      expect(has(after, 'Pizza and a movie')).toBe(false);
      expect(has(after, 'Lights out at eight')).toBe(true);
    });

    it('CONTROL-7499F804453B a removal the server refuses is reported and the fact stays', async () => {
      setRole('parent', 'guest');

      await click(byName(factCard(screen(), 'Friday tradition'), 'Remove', 'button'));

      expect(h.toasts).toEqual({ success: [], error: [GUEST_REFUSED] });
      expect(row('family_facts', PIZZA)).toBeTruthy();
      expect(has(screen(), 'Pizza and a movie')).toBe(true);
    });
  });

  describe('coming up', () => {
    const PET_JOINED: LifeEventSuggestion = {
      templateKey: 'new_pet', title: 'New Pet', reason: 'Biscuit joined the family this week.',
      reasonKey: 'lifeEventsDetect.petJoinedThisWeek', reasonParams: { name: 'Biscuit' }, eventDate: null, score: 80,
    };
    const TERM: LifeEventSuggestion = {
      templateKey: 'school_start', title: 'School Start', reason: 'Autumn term starts in 28 days.',
      reasonKey: 'lifeEventsDetect.termStartsInDays', reasonParams: { label: 'Autumn term', days: 28 }, eventDate: '2026-11-20', score: 90,
    };

    it('CONTROL-DB5C08A878A1 when the proposals could not be worked out, the section says so and its retry asks the server again', async () => {
      const reload = vi.fn();
      vi.stubGlobal('window', { location: { reload } });
      const tree = screen({ suggestionsUnavailable: true });
      const alert = nodes(tree).find((node) => node.props.role === 'alert');
      expect(text(alert)).toContain('Bubaly could not check what is coming up. Try again.');
      expect(has(tree, 'Coming up')).toBe(true);

      await click(byName(alert, 'Try again', 'button'));

      expect(reload).toHaveBeenCalledTimes(1);
      expect(h.refreshes).toEqual([]);
    });

    it('CONTROL-4BAA9B1F1E63 a proposal\'s Start playbook opens that playbook on the date the proposal implies', async () => {
      const props = { suggestions: [TERM, PET_JOINED] };
      const tree = screen(props);
      expect(has(tree, t(TERM.reasonKey, TERM.reasonParams))).toBe(true);
      expect(has(tree, t(PET_JOINED.reasonKey, PET_JOINED.reasonParams))).toBe(true);
      const starts = allByName(tree, 'Start playbook', 'button');
      expect(starts).toHaveLength(2);

      await click(starts[0]);

      const open = screen(props);
      expect(dialog(open)!.props['aria-label']).toBe('Start: School Start');
      expect(field(open, t('lifeEvents.whenIsItTheChecklistSchedules'), 'input').props.value).toBe('2026-11-20');
      await click(byName(dialog(open), 'Start playbook', 'button'));
      expect(callsTo('launch')).toEqual([['school_start', '2026-11-20']]);
    });

    it('CONTROL-4BAA9B1F1E63 a proposal with no date of its own opens its playbook the usual lead time from the family\'s today', async () => {
      // 12:00 UTC on the 23rd is already the 24th on Kiritimati; New Pet leads by 21 days.
      h.timeZone = 'Pacific/Kiritimati';
      const props = { suggestions: [TERM, PET_JOINED] };

      await click(allByName(screen(props), 'Start playbook', 'button')[1]);

      const open = screen(props);
      expect(dialog(open)!.props['aria-label']).toBe('Start: New Pet');
      expect(field(open, t('lifeEvents.whenIsItTheChecklistSchedules'), 'input').props.value).toBe('2026-11-14');
    });
  });

  describe('starting a playbook', () => {
    const WHEN = t('lifeEvents.whenIsItTheChecklistSchedules');
    const openMoving = async () => { await click(tile(screen(), 'Moving Home')); return screen(); };

    it('CONTROL-58923FFA0DCB CONTROL-4FB2648ABDA8 a playbook tile opens the Start dialog for that playbook, dated its lead time from the family\'s today', async () => {
      // The family's day is the 24th; Moving Home leads by 45 days.
      h.timeZone = 'Pacific/Kiritimati';
      const tree = screen();
      expect(has(tile(tree, 'Family Vacation'), 'guided steps')).toBe(true);

      await click(tile(tree, 'Moving Home'));

      const open = screen();
      expect(dialog(open)!.props['aria-label']).toBe('Start: Moving Home');
      const date = field(open, WHEN, 'input');
      expect(date.props.type).toBe('date');
      expect(date.props.value).toBe('2026-12-08');
      expect(has(dialog(open), 'scheduled steps you can check off')).toBe(true);
    });

    it('CONTROL-688073782FFB closing the Start dialog from the modal itself dismisses it and starts nothing', async () => {
      const open = await openMoving();

      (dialog(open)!.props.onClose as () => void)();

      expect(dialog(screen())).toBeUndefined();
      expect(server.calls).toEqual([]);
    });

    it('CONTROL-7E2DF4C9F553 Cancel in the Start dialog dismisses it and starts nothing', async () => {
      const open = await openMoving();
      const cancel = byName(dialog(open), 'Cancel', 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialog(screen())).toBeUndefined();
      expect(server.calls).toEqual([]);
    });

    it('CONTROL-0024138B459E the date field sets the day the playbook is started for, and cleared it starts with no date', async () => {
      await openMoving();
      const date = field(screen(), WHEN, 'input');
      expect(date.props.type).toBe('date');
      expect(date.props.value).toBe('2026-12-07');

      change(date, '2027-03-14');
      expect(field(screen(), WHEN, 'input').props.value).toBe('2027-03-14');
      await click(byName(dialog(screen()), 'Start playbook', 'button'));

      expect(callsTo('launch')).toEqual([['moving', '2027-03-14']]);

      await click(tile(screen(), 'Family Vacation'));
      change(field(screen(), WHEN, 'input'), '');
      await click(byName(dialog(screen()), 'Start playbook', 'button'));

      expect(callsTo('launch')).toEqual([['moving', '2027-03-14'], ['vacation', null]]);
    });

    it('CONTROL-2421755E5491 Start playbook launches it, is held while launching, then says what was created and closes', async () => {
      let answer!: (value: unknown) => void;
      server.launch = () => new Promise((resolve) => { answer = resolve; });
      const open = await openMoving();
      const start = byName(dialog(open), 'Start playbook', 'button');
      expect(start.props.disabled).toBe(false);

      const launching = click(start);
      await settle();
      const held = byName(dialog(screen()), 'Start playbook', 'button');
      expect(held.props.disabled).toBe(true);
      expect(held.props['data-loading']).toBe(true);
      // What the launcher writes: the playbook and its first step.
      db.seed('life_event_plans', [{ id: 'plan-new', family_id: h.app.familyId, template_key: 'vacation', title: 'Family Vacation', status: 'active', event_date: '2026-12-07', created_by: 'user-parent' }]);
      db.seed('life_event_plan_items', [{ id: 'step-new', family_id: h.app.familyId, plan_id: 'plan-new', title: 'Renew the passports', category: 'document', due_on: '2026-11-01', is_done: false, sort: 1, note: null }]);
      answer({ ok: true, planId: 'plan-new', created: { items: 14, todos: 4, reminders: 2, handoff: null } });
      await launching;

      expect(callsTo('launch')).toEqual([['moving', '2026-12-07']]);
      expect(h.toasts).toEqual({ success: ['Started: 14 steps, 4 tasks and 2 reminders created.'], error: [] });
      const after = screen();
      expect(dialog(after)).toBeUndefined();
      // The playbook just started is under "Your playbooks", with its checklist.
      expect(has(planCard(after, 'Family Vacation'), 'Target December 7, 2026 · 0/1 done')).toBe(true);
      expect(tick(after, 'Renew the passports')).toBeTruthy();
    });

    it('CONTROL-2421755E5491 a launch that fails shows the server\'s reason and leaves the dialog open to try again', async () => {
      server.launch = async () => ({ ok: false, error: 'The playbook could not be started. Nothing was saved.' });
      const open = await openMoving();

      await click(byName(dialog(open), 'Start playbook', 'button'));

      expect(h.toasts).toEqual({ success: [], error: ['The playbook could not be started. Nothing was saved.'] });
      const still = screen();
      expect(dialog(still)!.props['aria-label']).toBe('Start: Moving Home');
      expect(byName(dialog(still), 'Start playbook', 'button').props.disabled).toBe(false);
    });

    it('CONTROL-2421755E5491 a launch that fails without a reason still says the playbook did not start', async () => {
      server.launch = async () => ({ ok: false });
      const open = await openMoving();

      await click(byName(dialog(open), 'Start playbook', 'button'));

      expect(h.toasts).toEqual({ success: [], error: ['Could not start that playbook.'] });
    });

    it('CONTROL-2421755E5491 a move already on file is reported with the date it carries, not the date just picked', async () => {
      server.launch = async () => ({
        ok: true, planId: 'plan-new',
        created: { items: 14, todos: 0, reminders: 0, handoff: { kind: 'move', id: 'move-1', href: '/dashboard/moving', created: false, dateOnFile: '2027-06-30' } },
      });
      const open = await openMoving();

      await click(byName(dialog(open), 'Start playbook', 'button'));

      expect(h.toasts).toEqual({
        success: ['A move is already on file for June 30, 2027 — the checklist is in the Move Planner, where the date can be changed.'],
        error: [],
      });
    });
  });

  describe('a running playbook', () => {
    it('shows each playbook with its target date and progress, and leaves an archived one out', () => {
      db.seed('life_event_plans', [{ id: 'plan-old', family_id: h.app.familyId, template_key: 'vacation', title: 'Lisbon trip', status: 'archived', event_date: null, created_by: 'user-parent' }]);
      const tree = screen();
      expect(has(planCard(tree, 'Moving Home'), 'Target December 1, 2026 · 1/2 done')).toBe(true);
      expect(has(planCard(tree, 'New Pet'), 'No date set · 0/0 done')).toBe(true);
      expect(has(tree, 'Lisbon trip')).toBe(false);
      expect(has(tick(tree, 'Order moving boxes'), 'Nov 10')).toBe(true);
    });

    it('CONTROL-356B57298FCD Complete marks that playbook complete', async () => {
      const tree = screen();
      expect(allByName(tree, 'Complete', 'button')).toHaveLength(1);

      await click(byName(planCard(tree, 'Moving Home'), 'Complete', 'button'));

      expect(callsTo('setStatus')).toEqual([[MOVE, 'completed']]);
      expect(row('life_event_plans', MOVE)).toMatchObject({ status: 'completed' });
      expect(row('life_event_plans', PET)).toMatchObject({ status: 'completed' });
      expect(h.toasts).toEqual({ success: ['Marked complete'], error: [] });
      // The card itself now reads as complete and offers Reopen.
      const after = screen();
      expect(allByName(after, 'Complete', 'button')).toHaveLength(0);
      expect(byName(planCard(after, 'Moving Home'), 'Reopen', 'button')).toBeTruthy();
    });

    it('CONTROL-356B57298FCD a Complete the server refuses is reported and the playbook stays active', async () => {
      setRole('parent', 'guest');

      await click(byName(planCard(screen(), 'Moving Home'), 'Complete', 'button'));

      expect(h.toasts).toEqual({ success: [], error: [GUEST_REFUSED] });
      expect(row('life_event_plans', MOVE)).toMatchObject({ status: 'active' });
      expect(byName(planCard(screen(), 'Moving Home'), 'Complete', 'button')).toBeTruthy();
    });

    it('CONTROL-5237D4E6FBEA Reopen puts a completed playbook back to active', async () => {
      const tree = screen();
      expect(allByName(tree, 'Reopen', 'button')).toHaveLength(1);
      expect(has(planCard(tree, 'New Pet'), 'complete')).toBe(true);

      await click(byName(planCard(tree, 'New Pet'), 'Reopen', 'button'));

      expect(callsTo('setStatus')).toEqual([[PET, 'active']]);
      expect(row('life_event_plans', PET)).toMatchObject({ status: 'active' });
      expect(row('life_event_plans', MOVE)).toMatchObject({ status: 'active' });
      expect(h.toasts).toEqual({ success: ['Reopened'], error: [] });
      const after = screen();
      expect(allByName(after, 'Reopen', 'button')).toHaveLength(0);
      expect(byName(planCard(after, 'New Pet'), 'Complete', 'button')).toBeTruthy();
    });

    it('CONTROL-4C84E3337A68 Archive asks first, naming the playbook, and a declined question archives nothing', async () => {
      h.confirmAnswer = false;

      await click(byName(planCard(screen(), 'Moving Home'), 'Archive', 'button'));

      expect(server.asked).toEqual([{ title: 'Archive “Moving Home”?', body: 'It leaves this page with its checklist, and it can’t be brought back.' }]);
      expect(server.calls).toEqual([]);
      expect(row('life_event_plans', MOVE)).toMatchObject({ status: 'active' });
      expect(h.toasts).toEqual({ success: [], error: [] });
      expect(has(screen(), 'Order moving boxes')).toBe(true);
    });

    it('CONTROL-4C84E3337A68 Archive, once confirmed, archives that playbook and it leaves the page with its checklist', async () => {
      await click(byName(planCard(screen(), 'Moving Home'), 'Archive', 'button'));

      expect(server.asked).toHaveLength(1);
      expect(callsTo('setStatus')).toEqual([[MOVE, 'archived']]);
      expect(row('life_event_plans', MOVE)).toMatchObject({ status: 'archived' });
      expect(row('life_event_plans', PET)).toMatchObject({ status: 'completed' });
      expect(h.toasts).toEqual({ success: ['Archived'], error: [] });
      const after = screen();
      expect(has(after, 'Order moving boxes')).toBe(false);
      expect(allByName(after, 'Archive', 'button')).toHaveLength(1);
      expect(byName(planCard(after, 'New Pet'), 'Archive', 'button')).toBeTruthy();
    });

    it('CONTROL-4C84E3337A68 an Archive the server refuses is reported and the playbook stays on the page', async () => {
      setRole('parent', 'guest');

      await click(byName(planCard(screen(), 'Moving Home'), 'Archive', 'button'));

      expect(h.toasts).toEqual({ success: [], error: [GUEST_REFUSED] });
      expect(row('life_event_plans', MOVE)).toMatchObject({ status: 'active' });
      expect(has(screen(), 'Order moving boxes')).toBe(true);
    });

    it('CONTROL-4694AA215035 a step\'s tick marks an open step done and a done step open again', async () => {
      const tree = screen();

      await click(tick(tree, 'Order moving boxes'));
      await click(tick(tree, 'Book the van'));

      expect(callsTo('setItemDone')).toEqual([[BOXES, true], [VAN, false]]);
      expect(row('life_event_plan_items', BOXES)).toMatchObject({ is_done: true });
      expect(row('life_event_plan_items', VAN)).toMatchObject({ is_done: false });
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-4694AA215035 a tick shows on the page at once: the step is struck through and the count moves', async () => {
      const before = screen();
      expect(has(planCard(before, 'Moving Home'), '1/2 done')).toBe(true);

      await click(tick(before, 'Order moving boxes'));

      const after = screen();
      expect(has(planCard(after, 'Moving Home'), '2/2 done')).toBe(true);
      const title = nodes(tick(after, 'Order moving boxes')).find((node) => node.type === 'span' && text(node) === 'Order moving boxes');
      expect(String(title!.props.className)).toContain('line-through');
    });

    it('CONTROL-4694AA215035 a tick the server refuses is reported and the step stays as it was', async () => {
      setRole('parent', 'guest');

      await click(tick(screen(), 'Order moving boxes'));

      expect(h.toasts.error).toEqual([GUEST_REFUSED]);
      expect(row('life_event_plan_items', BOXES)).toMatchObject({ is_done: false });
      expect(has(planCard(screen(), 'Moving Home'), '1/2 done')).toBe(true);
    });
  });
});
