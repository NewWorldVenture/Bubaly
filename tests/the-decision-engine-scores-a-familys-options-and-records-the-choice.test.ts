// components/modules/decisions-module.tsx — the Decision Engine. A family asks
// a question (family_decisions), adds the options with their trade-offs
// (decision_options), reads the engine's ranking, saves the scores and records
// the option it chose. Every control on the screen and in its two dialogs is
// driven here the way a user would: click, type, submit; and the outcome is
// read back from the database, the screen and the toasts.
//
// The REAL DecisionsModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, the locale provider
// and the UI primitives (plain host elements). Neither table is in the realtime
// publication (lib/realtime/published-tables.ts), so the screen changes only
// when the component itself re-reads, which is what the harness models.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { evaluateDecision } from '@/lib/decisions/engine';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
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

const { DecisionsModule } = await import('@/components/modules/decisions-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const notSaved = t('errors.thatChangeWasNotSaved');

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

const DEFAULTS = {
  family_decisions: { family_id: FAMILY, detail: null, status: 'open', budget_cents: null, max_travel_minutes: null, weights: {}, decided_option_id: null, created_by: 'user-1' },
  decision_options: { family_id: FAMILY, cost_cents: null, time_minutes: null, travel_minutes: null, load_delta: null, benefit: null, score: null, rationale: null, feasible: true, created_by: 'user-1' },
};

// A $2,000 budget: Ski breaks it, Beach and City fit, and Beach outranks City.
const VACATION = { id: 'decision-1', question: 'Which vacation?', detail: 'Late July', budget_cents: 200000, max_travel_minutes: 120, updated_at: '2026-10-02T00:00:00Z' };
const CAR = { id: 'decision-2', question: 'Which car?', updated_at: '2026-10-01T00:00:00Z' };
const BEACH = { id: 'option-beach', decision_id: 'decision-1', label: 'Beach week', cost_cents: 150000, travel_minutes: 60, benefit: 80 };
const SKI = { id: 'option-ski', decision_id: 'decision-1', label: 'Ski trip', cost_cents: 250000, travel_minutes: 90, benefit: 90 };
const CITY = { id: 'option-city', decision_id: 'decision-1', label: 'City break', cost_cents: 100000, travel_minutes: 30, benefit: 40 };
const HATCHBACK = { id: 'option-hatch', decision_id: 'decision-2', label: 'Hatchback', cost_cents: 1800000 };

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: DEFAULTS });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

function seedTwoDecisions() {
  db.seed('family_decisions', [VACATION, CAR]);
  db.seed('decision_options', [BEACH, SKI, CITY, HATCHBACK]);
}

const screen = () => render(h.hooks, createElement(DecisionsModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const writes = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const heading = (tree: ReactNode) => text(nodes(tree).find((node) => node.type === 'h2'));
const row = (table: string, id: string) => db.table(table).find((r) => r.id === id);

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input');
  if (!control) throw new Error(`field ${label} holds no input`);
  return control;
}

/** Type into the field with that label, and read back what the field now shows. */
function type(label: string, value: string): string {
  change(field(screen(), label), value);
  return field(screen(), label).props.value as string;
}

/** The open form's submit button: the one button of type submit inside it. */
function submitButton(tree: ReactNode): Node {
  const buttons = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(buttons).toHaveLength(1);
  return buttons[0];
}

/** One ranked option's card, by the option's name. */
function card(tree: ReactNode, label: string): Node {
  const found = nodes(tree).find((node) => node.type === 'div' && String(node.props.className).startsWith('rounded-xl border p-4') && text(node).includes(label));
  if (!found) throw new Error(`no option card for ${label}`);
  return found;
}
const cardOrder = (tree: ReactNode) => nodes(tree)
  .filter((node) => node.type === 'span' && node.props.className === 'font-medium').map((node) => text(node));

async function open(tree: ReactNode, name: string): Promise<ReactNode> {
  await click(byName(tree, name, 'button'));
  return screen();
}

describe('the decision engine', () => {
  describe('the page', () => {
    it('CONTROL-7500B98872B8 the header New decision button opens a blank New decision dialog', async () => {
      seedTwoDecisions();
      const tree = screen();
      const buttons = allByName(tree, t('decisions.newDecision'), 'button');
      expect(buttons).toHaveLength(1);
      expect(nodes(nodes(tree).find((node) => node.type === 'header')).includes(buttons[0])).toBe(true);
      expect(dialogs(tree)).toHaveLength(0);

      await click(buttons[0]);

      const opened = screen();
      expect(dialogTitles(opened)).toEqual([t('decisions.newDecision')]);
      expect(field(opened, t('decisions.question')).props.value).toBe('');
    });

    it('CONTROL-A85EA7D8C8CE a failed read shows the error with a retry that re-reads decisions and options', async () => {
      seedTwoDecisions();
      h.readErrors = { decision_options: 'network down' };
      const broken = screen();
      expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain(t('decisionsModule.couldNotLoadDecisionData'));
      expect(has(broken, 'Which vacation?')).toBe(false);

      await click(byName(broken, 'Try again', 'button'));

      expect(h.refreshes).toEqual(['family_decisions', 'decision_options']);
      const healed = screen();
      expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
      expect(heading(healed)).toBe('Which vacation?');
      expect(has(healed, 'Beach week')).toBe(true);
    });

    it('CONTROL-FFAD08D59849 CONTROL-EF0E1F8CC0CB with no decisions the empty state explains the engine and its New decision button opens the dialog', async () => {
      const empty = screen();
      expect(has(empty, t('decisions.decideTheHardOnesTogether'))).toBe(true);
      expect(has(empty, t('decisionsModule.whichVacationFitsTheBudget'))).toBe(true);
      const panel = nodes(empty).find((node) => node.type === 'div' && String(node.props.className).includes('border-dashed'));
      const inPanel = allByName(panel, t('decisions.newDecision'), 'button');
      expect(inPanel).toHaveLength(1);
      expect(dialogs(empty)).toHaveLength(0);

      await click(inPanel[0]);

      expect(dialogTitles(screen())).toEqual([t('decisions.newDecision')]);
    });

    it('CONTROL-FC609ACC3535 a decision in the list selects it and shows its own detail, caps and options', async () => {
      seedTwoDecisions();
      const first = screen();
      expect(heading(first)).toBe('Which vacation?');
      expect(has(first, 'Late July')).toBe(true);
      expect(has(first, 'Budget $2,000')).toBe(true);
      expect(has(first, `${t('decisions.travel')} 120m`)).toBe(true);
      expect(has(first, 'Hatchback')).toBe(false);
      expect(String(byName(first, 'Which vacation?', 'button').props.className)).toContain('border-brand');
      expect(String(byName(first, 'Which car?', 'button').props.className)).not.toContain('border-brand');

      await click(byName(first, 'Which car?', 'button'));

      const second = screen();
      expect(heading(second)).toBe('Which car?');
      expect(cardOrder(second)).toEqual(['Hatchback']);
      expect(has(second, 'Beach week')).toBe(false);
      expect(has(second, 'Budget')).toBe(false);
      expect(String(byName(second, 'Which car?', 'button').props.className)).toContain('border-brand');

      await click(byName(second, 'Which vacation?', 'button'));
      expect(heading(screen())).toBe('Which vacation?');
    });

    it('a decision with no options asks for two or more and offers nothing to save or choose', () => {
      db.seed('family_decisions', [CAR]);
      const tree = screen();
      expect(has(tree, t('decisions.addTwoOrMoreOptionsTo'))).toBe(true);
      expect(allByName(tree, t('decisions.saveScores'), 'button')).toHaveLength(0);
      expect(allByName(tree, t('decisions.choose'), 'button')).toHaveLength(0);
    });

    it('the options are ranked by the engine, an option over the budget cap last and marked with the amount it is over', () => {
      seedTwoDecisions();
      const tree = screen();
      expect(cardOrder(tree)).toEqual(['Beach week', 'City break', 'Ski trip']);
      expect(has(card(tree, 'Ski trip'), t('decisions.doesnAposTFit'))).toBe(true);
      expect(has(card(tree, 'Ski trip'), "Doesn't fit: over budget by $500.")).toBe(true);
      expect(has(card(tree, 'Beach week'), t('decisions.doesnAposTFit'))).toBe(false);
      expect(has(card(tree, 'Beach week'), '$1,500')).toBe(true);
    });

    it('CONTROL-E735BA292DA3 the Option button opens the Add option dialog', async () => {
      seedTwoDecisions();
      const tree = screen();
      expect(allByName(tree, t('decisions.option'), 'button')).toHaveLength(1);

      const opened = await open(tree, t('decisions.option'));

      expect(dialogTitles(opened)).toEqual([t('decisions.addOption')]);
      expect(field(opened, t('decisions.option')).props.value).toBe('');
    });

    it('CONTROL-351293689102 Choose records that option as the decision, takes the button off the winner, and reports a failed or refused write', async () => {
      seedTwoDecisions();
      const tree = screen();
      expect(allByName(tree, t('decisions.choose'), 'button')).toHaveLength(3);

      await click(byName(card(tree, 'City break'), t('decisions.choose'), 'button'));

      expect(row('family_decisions', 'decision-1')).toMatchObject({ decided_option_id: 'option-city', status: 'decided' });
      expect(row('family_decisions', 'decision-2')).toMatchObject({ decided_option_id: null, status: 'open' });
      expect(h.toasts.success).toEqual([t('decisionsModule.decisionRecorded')]);
      const decided = screen();
      expect(allByName(card(decided, 'City break'), t('decisions.choose'), 'button')).toHaveLength(0);
      expect(String(card(decided, 'City break').props.className)).toContain('border-amber-400/50');
      expect(allByName(card(decided, 'Beach week'), t('decisions.choose'), 'button')).toHaveLength(1);
      expect(allByName(card(decided, 'Ski trip'), t('decisions.choose'), 'button')).toHaveLength(1);

      // A write the database refuses outright is reported, not toasted as done.
      faultOn = (table, calls) => (table === 'family_decisions' && calls.some((c) => c.method === 'update') ? fail : null);
      await click(byName(card(decided, 'Beach week'), t('decisions.choose'), 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(row('family_decisions', 'decision-1')).toMatchObject({ decided_option_id: 'option-city' });
      faultOn = null;

      // A write that matched no row (RLS, or the decision is gone) is not "recorded" either.
      db.replace('family_decisions', []);
      await click(byName(card(decided, 'Beach week'), t('decisions.choose'), 'button'));
      expect(h.toasts.error).toEqual([failed, notSaved]);
      expect(h.toasts.success).toHaveLength(1);
    });

    it('CONTROL-13D9CFA2FF7D Save scores writes each option its score, rationale and fit, and reports a failed or refused write', async () => {
      seedTwoDecisions();
      const expected = evaluateDecision(
        [BEACH, SKI, CITY].map((o) => ({ id: o.id, label: o.label, costCents: o.cost_cents, travelMinutes: o.travel_minutes, benefit: o.benefit })),
        { budgetCents: 200000, maxTravelMinutes: 120, weights: {} }, 'en-US', t,
      ).ranked;
      expect(expected.map((r) => r.id)).toEqual(['option-beach', 'option-city', 'option-ski']);
      const tree = screen();
      const save = byName(tree, t('decisions.saveScores'), 'button');

      await click(save);

      for (const r of expected) {
        expect(row('decision_options', r.id)).toMatchObject({ score: r.score, rationale: r.rationale, feasible: r.feasible });
        // The number the card shows is the number that was saved.
        expect(has(card(tree, r.label), String(r.score))).toBe(true);
      }
      expect(row('decision_options', 'option-ski')).toMatchObject({ feasible: false, rationale: "Doesn't fit: over budget by $500." });
      expect(row('decision_options', 'option-beach')!.feasible).toBe(true);
      expect(row('decision_options', 'option-hatch')).toMatchObject({ score: null, rationale: null });
      expect(h.toasts.success).toEqual([t('decisionsModule.scoresSavedToTheDecision')]);

      faultOn = (table, calls) => (table === 'decision_options' && calls.some((c) => c.method === 'update') ? fail : null);
      await click(save);
      expect(h.toasts.error).toEqual([failed]);
      faultOn = null;

      // One option's row refused (gone, or RLS): "Scores saved" is withheld.
      db.replace('decision_options', db.table('decision_options').filter((r) => r.id !== 'option-city'));
      await click(save);
      expect(h.toasts.error).toEqual([failed, notSaved]);
      expect(h.toasts.success).toHaveLength(1);
    });
  });

  describe('the New decision dialog', () => {
    const Q = t('decisions.question');
    const DETAIL = t('decisions.detailOptional');
    const BUDGET = t('decisions.budgetCapOptional');
    const TRAVEL = t('decisions.maxTravelMinOptional');

    async function openNew(): Promise<ReactNode> {
      seedTwoDecisions();
      return open(screen(), t('decisions.newDecision'));
    }

    it('CONTROL-4DF2156CEF90 the dialog is titled New decision and closing it puts it away without writing', async () => {
      const opened = await openNew();
      expect(dialogTitles(opened)).toEqual([t('decisions.newDecision')]);
      type(Q, 'Half typed');

      (dialogs(opened)[0].props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('family_decisions')).toHaveLength(0);
      expect(db.table('family_decisions')).toHaveLength(2);
    });

    it('CONTROL-C5A30A290F7A the Question field takes the question, saved trimmed, and a blank one is refused with a message', async () => {
      await openNew();
      const input = field(screen(), Q);
      expect(input.props).toMatchObject({ value: '', placeholder: t('decisions.whichVacationThisSummer'), autoFocus: true });

      expect(type(Q, '   ')).toBe('   ');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([t('decisionsModule.askTheQuestionFirst')]);
      expect(writes('family_decisions')).toHaveLength(0);
      expect(dialogs(screen())).toHaveLength(1);

      expect(type(Q, '  Which school?  ')).toBe('  Which school?  ');
      await submit(form(screen()));
      expect(db.table('family_decisions').map((r) => r.question)).toEqual(['Which vacation?', 'Which car?', 'Which school?']);
      // Everything optional was left blank, and blank saves as nothing.
      expect(db.table('family_decisions')[2]).toMatchObject({ detail: null, budget_cents: null, max_travel_minutes: null });
    });

    it('CONTROL-BF45E4B07E83 the Detail field is saved trimmed with the decision', async () => {
      await openNew();
      expect(field(screen(), DETAIL).props).toMatchObject({ value: '', placeholder: t('decisions.lateJulyEveryoneFree') });
      type(Q, 'Which school?');
      expect(type(DETAIL, '  Starting next autumn ')).toBe('  Starting next autumn ');
      await submit(form(screen()));
      expect(db.table('family_decisions')[2]).toMatchObject({ question: 'Which school?', detail: 'Starting next autumn' });
    });

    it('CONTROL-805D6C9F189B the Budget cap field is a dollar amount saved in cents', async () => {
      await openNew();
      expect(field(screen(), BUDGET).props).toMatchObject({ value: '', type: 'number', min: '0' });
      type(Q, 'Which school?');
      expect(type(BUDGET, '1234.56')).toBe('1234.56');
      await submit(form(screen()));
      expect(db.table('family_decisions')[2]).toMatchObject({ question: 'Which school?', budget_cents: 123456, max_travel_minutes: null });
    });

    it('CONTROL-7F93B113BFB1 the Max travel field is saved in minutes', async () => {
      await openNew();
      expect(field(screen(), TRAVEL).props).toMatchObject({ value: '', type: 'number', min: '0' });
      type(Q, 'Which school?');
      expect(type(TRAVEL, '95')).toBe('95');
      await submit(form(screen()));
      expect(db.table('family_decisions')[2]).toMatchObject({ question: 'Which school?', max_travel_minutes: 95, budget_cents: null });
    });

    it('CONTROL-DE60C04AF6F8 Cancel closes the dialog and saves nothing', async () => {
      const opened = await openNew();
      type(Q, 'Never asked');
      const cancel = byName(form(opened), t('decisions.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('family_decisions')).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-9E59BB86B370 Create is the form\'s submit button, and is disabled and reads Creating… while the save is in flight', async () => {
      await openNew();
      type(Q, 'Which school?');
      const before = submitButton(screen());
      expect(before.props.disabled).toBe(false);
      expect(text(before)).toBe('Create');

      let during: Node | null = null;
      faultOn = (table, calls) => {
        if (table === 'family_decisions' && calls.some((c) => c.method === 'insert')) during = submitButton(screen());
        return null;
      };
      await submit(form(screen()));

      expect(during).not.toBeNull();
      expect(during!.props.disabled).toBe(true);
      expect(text(during!)).toBe('Creating…');
      expect(db.table('family_decisions')).toHaveLength(3);
    });

    it('CONTROL-CA65DC462712 CONTROL-AD4ADF5BAED8 submitting the form creates the decision for this family and member, closes the dialog and says Decision created', async () => {
      await openNew();
      type(Q, ' Which school? ');
      type(DETAIL, 'Starting next autumn');
      type(BUDGET, '18000.5');
      type(TRAVEL, '40');

      await submit(form(screen()));

      expect(db.table('family_decisions')).toHaveLength(3);
      expect(db.table('family_decisions')[2]).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', question: 'Which school?', detail: 'Starting next autumn',
        budget_cents: 1800050, max_travel_minutes: 40, status: 'open', decided_option_id: null,
      });
      expect(h.toasts).toEqual({ success: [t('decisionsModule.decisionCreated')], error: [] });
      expect(dialogs(screen())).toHaveLength(0);
      // The screen, not only the row: neither table is published to realtime, so
      // the module re-reads. The new decision is listed, selected and shown.
      const after = screen();
      expect(allByName(after, 'Which school?', 'button')).toHaveLength(1);
      expect(String(byName(after, 'Which school?', 'button').props.className)).toContain('border-brand');
      expect(heading(after)).toBe('Which school?');
      expect(has(after, 'Starting next autumn')).toBe(true);
      expect(has(after, 'Budget $18,000.50')).toBe(true);
      expect(has(after, t('decisions.addTwoOrMoreOptionsTo'))).toBe(true);
      expect(allByName(after, 'Which vacation?', 'button')).toHaveLength(1);
    });

    it('a decision the database refuses is reported, and the dialog stays open with what was typed and Create enabled again', async () => {
      await openNew();
      type(Q, 'Which school?');
      type(BUDGET, '900');
      faultOn = (table, calls) => (table === 'family_decisions' && calls.some((c) => c.method === 'insert') ? fail : null);

      await submit(form(screen()));

      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(db.table('family_decisions')).toHaveLength(2);
      const still = screen();
      expect(dialogTitles(still)).toEqual([t('decisions.newDecision')]);
      expect(field(still, Q).props.value).toBe('Which school?');
      expect(field(still, BUDGET).props.value).toBe('900');
      expect(submitButton(still).props.disabled).toBe(false);
    });
  });

  describe('the Add option dialog', () => {
    const NAME = t('decisions.option');
    const COST = t('decisions.cost');
    const EFFORT = t('decisions.effortMin');
    const TRAVEL = t('decisions.travelMin');
    const LOAD = t('decisions.familyLoad0100');
    const BENEFIT = t('decisions.benefit0100');
    const added = () => db.table('decision_options').slice(4);

    /** Open Add option on the SECOND decision, so the option must name the selected decision. */
    async function openAdd(): Promise<ReactNode> {
      seedTwoDecisions();
      await click(byName(screen(), 'Which car?', 'button'));
      return open(screen(), NAME);
    }

    it('CONTROL-3273121FBDA1 the dialog is titled Add option and closing it puts it away without writing', async () => {
      const opened = await openAdd();
      expect(dialogTitles(opened)).toEqual([t('decisions.addOption')]);
      type(NAME, 'Half typed');

      (dialogs(opened)[0].props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('decision_options')).toHaveLength(0);
      expect(added()).toEqual([]);
    });

    it('CONTROL-FFE0DD415E63 the Option field names the option, saved trimmed, and a blank one is refused with a message', async () => {
      await openAdd();
      expect(field(screen(), NAME).props).toMatchObject({ value: '', placeholder: t('decisions.beachWeek'), autoFocus: true });

      expect(type(NAME, '  ')).toBe('  ');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([t('decisionsModule.nameTheOption')]);
      expect(writes('decision_options')).toHaveLength(0);
      expect(dialogs(screen())).toHaveLength(1);

      expect(type(NAME, '  Estate car ')).toBe('  Estate car ');
      await submit(form(screen()));
      expect(added().map((r) => r.label)).toEqual(['Estate car']);
      // Every metric was left blank, and blank saves as nothing.
      expect(added()[0]).toMatchObject({ cost_cents: null, time_minutes: null, travel_minutes: null, load_delta: null, benefit: null });
    });

    it('CONTROL-60744ECA6251 the Cost field is a dollar amount saved in cents', async () => {
      await openAdd();
      expect(field(screen(), COST).props).toMatchObject({ value: '', type: 'number', min: '0' });
      type(NAME, 'Estate car');
      expect(type(COST, '23499.99')).toBe('23499.99');
      await submit(form(screen()));
      expect(added()[0]).toMatchObject({ label: 'Estate car', cost_cents: 2349999 });
    });

    it('CONTROL-E0F7D9A28D8E the Effort field is saved in minutes', async () => {
      await openAdd();
      expect(field(screen(), EFFORT).props).toMatchObject({ value: '', type: 'number', min: '0' });
      type(NAME, 'Estate car');
      expect(type(EFFORT, '45')).toBe('45');
      await submit(form(screen()));
      expect(added()[0]).toMatchObject({ label: 'Estate car', time_minutes: 45, travel_minutes: null, load_delta: null, benefit: null });
    });

    it('CONTROL-500510754A03 the Travel field is saved in minutes', async () => {
      await openAdd();
      expect(field(screen(), TRAVEL).props).toMatchObject({ value: '', type: 'number', min: '0' });
      type(NAME, 'Estate car');
      expect(type(TRAVEL, '75')).toBe('75');
      await submit(form(screen()));
      expect(added()[0]).toMatchObject({ label: 'Estate car', travel_minutes: 75, time_minutes: null, load_delta: null, benefit: null });
    });

    it('CONTROL-FE54036931E1 the Family load field is a 0 to 100 number saved as the option\'s load', async () => {
      await openAdd();
      expect(field(screen(), LOAD).props).toMatchObject({ value: '', type: 'number', min: '0', max: '100' });
      type(NAME, 'Estate car');
      expect(type(LOAD, '35')).toBe('35');
      await submit(form(screen()));
      expect(added()[0]).toMatchObject({ label: 'Estate car', load_delta: 35, time_minutes: null, travel_minutes: null, benefit: null });
    });

    it('CONTROL-9AF19BD78568 the Benefit field is a 0 to 100 number saved as the option\'s benefit', async () => {
      await openAdd();
      expect(field(screen(), BENEFIT).props).toMatchObject({ value: '', type: 'number', min: '0', max: '100' });
      type(NAME, 'Estate car');
      expect(type(BENEFIT, '85')).toBe('85');
      await submit(form(screen()));
      expect(added()[0]).toMatchObject({ label: 'Estate car', benefit: 85, time_minutes: null, travel_minutes: null, load_delta: null });
    });

    it('CONTROL-8CFC789C308A Cancel closes the dialog and saves nothing', async () => {
      const opened = await openAdd();
      type(NAME, 'Never added');
      const cancel = byName(form(opened), t('decisions.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('decision_options')).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-096AE2AA4D60 Add is the form\'s submit button, and is disabled and reads Adding… while the save is in flight', async () => {
      await openAdd();
      type(NAME, 'Estate car');
      const before = submitButton(screen());
      expect(before.props.disabled).toBe(false);
      expect(text(before)).toBe('Add');

      let during: Node | null = null;
      faultOn = (table, calls) => {
        if (table === 'decision_options' && calls.some((c) => c.method === 'insert')) during = submitButton(screen());
        return null;
      };
      await submit(form(screen()));

      expect(during).not.toBeNull();
      expect(during!.props.disabled).toBe(true);
      expect(text(during!)).toBe('Adding…');
      expect(added()).toHaveLength(1);
    });

    it('CONTROL-C9284ACA02FE CONTROL-D4E903D33C6A submitting the form adds the option to the selected decision, closes the dialog and says Option added', async () => {
      await openAdd();
      type(NAME, ' Estate car ');
      type(COST, '23499.99');
      type(EFFORT, '45');
      type(TRAVEL, '75');
      type(LOAD, '35');
      type(BENEFIT, '85');

      await submit(form(screen()));

      expect(added()).toHaveLength(1);
      expect(added()[0]).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', decision_id: 'decision-2', label: 'Estate car',
        cost_cents: 2349999, time_minutes: 45, travel_minutes: 75, load_delta: 35, benefit: 85,
      });
      expect(h.toasts).toEqual({ success: [t('decisionsModule.optionAdded')], error: [] });
      expect(dialogs(screen())).toHaveLength(0);
      // The screen, not only the row: the new option is ranked beside the old
      // one, under the decision it was added to.
      const after = screen();
      expect(heading(after)).toBe('Which car?');
      expect([...cardOrder(after)].sort()).toEqual(['Estate car', 'Hatchback']);
      expect(has(card(after, 'Estate car'), '$23,499.99')).toBe(true);
      expect(allByName(card(after, 'Estate car'), t('decisions.choose'), 'button')).toHaveLength(1);
    });

    it('an option the database refuses is reported, and the dialog stays open with what was typed and Add enabled again', async () => {
      await openAdd();
      type(NAME, 'Estate car');
      type(COST, '900');
      faultOn = (table, calls) => (table === 'decision_options' && calls.some((c) => c.method === 'insert') ? fail : null);

      await submit(form(screen()));

      expect(h.toasts).toEqual({ success: [], error: [failed] });
      expect(added()).toEqual([]);
      const still = screen();
      expect(dialogTitles(still)).toEqual([t('decisions.addOption')]);
      expect(field(still, NAME).props.value).toBe('Estate car');
      expect(field(still, COST).props.value).toBe('900');
      expect(submitButton(still).props.disabled).toBe(false);
    });
  });
});
