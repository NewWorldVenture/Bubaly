// components/modules/concierge-module.tsx — the Concierge. A member picks what
// to plan (a getaway, a restaurant, a party …), chats with the AI about it, and
// can save the conversation as a plan. Saved plans (concierge_plans) are listed,
// opened in a detail card where their status is moved, added by hand through a
// dialog, and deleted. Every control is driven here the way a user would: click,
// type, pick, submit; and the outcome is read back from the database, the
// screen, the toasts and the calls that left the page.
//
// The REAL ConciergeModule (with its real PlanWriteBacks and AutopilotPanel
// children), rendered with tests/helpers/module-harness.tsx against an
// InMemorySupabase. Only module boundaries are replaced: the realtime hook, the
// Supabase client, app context, toast, confirm, the locale provider, the UI
// primitives (plain host elements), the concierge server actions and `fetch`.
import { createElement, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  planAcceptedAction: vi.fn(),
  applyConciergePlanAction: vi.fn(),
  dismissQueuedRunAction: vi.fn(),
  executeQueuedRunAction: vi.fn(),
  setConciergeAutopilotAction: vi.fn(),
}));
// What the confirmation dialog was asked, in order.
const asked = vi.hoisted(() => [] as { title: string; body?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness confirm, recording the question so a test can read what was asked.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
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
vi.mock('@/app/(app)/dashboard/concierge/actions', () => actions);

const { ConciergeModule } = await import('@/components/modules/concierge-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const FAMILY_ID = h.app.familyId;

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
const fetchMock = vi.fn();

const LISBON = {
  id: 'plan-a', family_id: FAMILY_ID, created_by: 'user-1', title: 'Lisbon weekend', kind: 'getaway', status: 'planning',
  planned_for: '2026-12-24', budget_cents: 123400, location: 'Alfama, Lisbon', description: 'Two nights by the river',
  ai_suggestion: 'Stay near the tram line', created_at: '2026-10-03T00:00:00Z',
};
const DINNER = {
  id: 'plan-b', family_id: FAMILY_ID, created_by: 'user-1', title: 'Anniversary dinner', kind: 'restaurant', status: 'idea',
  planned_for: null, budget_cents: null, location: 'Chez Nous', description: null, ai_suggestion: null, created_at: '2026-10-02T00:00:00Z',
};
const SKI = {
  id: 'plan-c', family_id: FAMILY_ID, created_by: 'user-1', title: 'Ski trip', kind: 'travel', status: 'completed',
  planned_for: null, budget_cents: null, location: null, description: null, ai_suggestion: null, created_at: '2026-10-01T00:00:00Z',
};

const aiReplies = (message: string) => fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ message }) });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  Object.assign(h.app, { role: 'parent' });
  asked.length = 0;
  for (const action of Object.values(actions)) action.mockReset();
  actions.planAcceptedAction.mockResolvedValue({ ok: true, mode: 'off', applied: [], summary: null });
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(ConciergeModule));
const plans = () => db.table('concierge_plans');
const plan = (id: string) => plans().find((row) => row.id === id);
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const classes = (node: Node) => String(node.props.className ?? '').split(/\s+/);

/** One of the module's two columns: `module-main` or `module-sidebar`. */
function column(tree: ReactNode, name: 'module-main' | 'module-sidebar'): Node {
  const found = nodes(tree).find((node) => classes(node).includes(name));
  if (!found) throw new Error(`no ${name} column`);
  return found;
}
/** The row button of a saved plan inside one column. */
function planRow(within: Node, title: string): Node {
  const found = nodes(within).find((node) => node.type === 'button' && text(node).startsWith(title));
  if (!found) throw new Error(`no row for ${title}`);
  return found;
}
const planRows = (within: Node, title: string) => nodes(within).filter((node) => node.type === 'button' && text(node).startsWith(title));
/** The chat's message box. */
function composer(tree: ReactNode): Node {
  const found = nodes(tree).find((node) => node.type === 'textarea' && node.props.placeholder === t('concierge.tellMeWhatYoudLikeTo'));
  if (!found) throw new Error('the chat is not open');
  return found;
}
const sendButton = (tree: ReactNode) => byName(tree, t('a11y.send'), 'button');
const statusSelect = (tree: ReactNode) => byName(column(tree, 'module-sidebar'), t('fieldName.status'), 'select');
const detailOpen = (tree: ReactNode) => nodes(column(tree, 'module-sidebar')).some((node) => node.type === 'select' && node.props['aria-label'] === t('fieldName.status'));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option');
const optionValues = (select: Node) => options(select).map((node) => node.props.value);

async function startChat(label: string): Promise<ReactNode> {
  await click(byName(screen(), label, 'button'));
  return screen();
}
async function say(message: string): Promise<ReactNode> {
  change(composer(screen()), message);
  await click(sendButton(screen()));
  return screen();
}
async function openPlan(columnName: 'module-main' | 'module-sidebar', title: string): Promise<ReactNode> {
  await click(planRow(column(screen(), columnName), title));
  return screen();
}
async function openAddDialog(): Promise<ReactNode> {
  await click(byName(screen(), t('concierge.addPlanManually'), 'button'));
  return screen();
}
/**
 * What the browser would submit for the two selects when nobody touches them:
 * their first option. (The harness reads a `value`/`defaultValue` prop, which an
 * uncontrolled select does not carry.)
 */
function untouched(dialog: ReactNode) {
  return {
    kind: String(optionValues(field(dialog, t('concierge.type')))[0]),
    status: String(optionValues(field(dialog, t('concierge.status')))[0]),
  };
}

describe('the concierge', () => {
  it('CONTROL-CE82BE8181DB a failed read of the plans shows the error with a retry that re-reads them', async () => {
    db.seed('concierge_plans', [LISBON]);
    h.readErrors = { concierge_plans: 'network down' };
    const broken = screen();
    expect(nodes(broken).find((node) => node.props.role === 'alert')).toBeTruthy();
    expect(has(broken, t('conciergeModule.couldNotLoadConciergePlans'))).toBe(true);
    expect(has(broken, 'Lisbon weekend')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['concierge_plans']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(planRows(column(healed, 'module-main'), 'Lisbon weekend')).toHaveLength(1);
  });

  describe('starting a chat', () => {
    it.each([
      ['getaway', 'conciergeModule.kind.getaway'],
      ['restaurant', 'conciergeModule.kind.restaurant'],
      ['date_night', 'conciergeModule.kind.dateNight'],
      ['activity', 'conciergeModule.kind.activity'],
      ['party', 'conciergeModule.kind.party'],
      ['travel', 'conciergeModule.kind.travel'],
    ])('CONTROL-16DD74D1FF85 the %s quick action opens a chat of that kind with its own opening line', async (kind, key) => {
      const home = screen();
      expect(has(home, t('concierge.lifeSimplified'))).toBe(true);
      const chat = await startChat(t(`${key}.label`));

      // The chat replaced the home view, is titled for the kind, and opens with the kind's line.
      expect(has(chat, t('concierge.lifeSimplified'))).toBe(false);
      expect(has(chat, t(`${key}.label`))).toBe(true);
      expect(has(chat, t(`${key}.prompt`))).toBe(true);
      expect(composer(chat).props.value).toBe('');

      // And a plan saved from it is filed under that kind.
      aiReplies('Here is an idea');
      await say('Something for six people');
      await click(byName(screen(), t('concierge.savePlan'), 'button'));
      expect(plans().map((row) => row.kind)).toEqual([kind]);
    });

    it('CONTROL-69EEDE839F38 Ask Anything opens a general chat with the concierge introduction', async () => {
      const chat = await startChat(t('concierge.askAnything'));
      expect(has(chat, t('concierge.lifeSimplified'))).toBe(false);
      expect(has(chat, t('conciergeModule.kind.general.prompt'))).toBe(true);
      expect(has(chat, t('conciergeModule.kind.getaway.prompt'))).toBe(false);

      aiReplies('Tell me more');
      await say('Anything fun this weekend?');
      await click(byName(screen(), t('concierge.savePlan'), 'button'));
      expect(plans().map((row) => row.kind)).toEqual(['general']);
    });

    it('CONTROL-408AA8E2451D an inspiration tip opens a general chat about that tip with the tip ready to send', async () => {
      const tip = t('conciergeModule.tip.pizzaSpot');
      const other = t('conciergeModule.tip.beachTrip');
      const home = screen();
      const tips = nodes(column(home, 'module-sidebar')).filter((node) => node.type === 'button' && [tip, other].some((line) => text(node).endsWith(line)));
      expect(tips).toHaveLength(2);

      await click(byName(column(home, 'module-sidebar'), new RegExp(`${tip}$`), 'button'));

      const chat = screen();
      expect(has(chat, t('conciergeModule.tipReply', { tip }))).toBe(true);
      expect(has(chat, t('conciergeModule.tipReply', { tip: other }))).toBe(false);
      expect(composer(chat).props.value).toBe(tip);
      expect(sendButton(chat).props.disabled).toBe(false);

      // Sending it asks the AI about that tip.
      aiReplies('Try the place on Main Street');
      await click(sendButton(chat));
      const body = JSON.parse(String((fetchMock.mock.calls[0][1] as { body: string }).body)) as { messages: { role: string; content: string }[] };
      expect(body.messages.at(-1)).toEqual({ role: 'user', content: tip });
    });
  });

  describe('the chat', () => {
    it('CONTROL-5A29D6AF7390 the message box takes what is typed, sends on Enter and keeps typing on Shift+Enter', async () => {
      const chat = await startChat(t('conciergeModule.kind.getaway.label'));
      const box = composer(chat);
      expect(box.props.enterKeyHint).toBe('send');
      change(box, 'Two nights near the coast');
      expect(composer(screen()).props.value).toBe('Two nights near the coast');

      const keyDown = (event: { key: string; shiftKey: boolean; preventDefault: () => void }) =>
        (composer(screen()).props.onKeyDown as (e: typeof event) => void)(event);

      // Shift+Enter is a new line: nothing is sent and the key is left alone.
      const newline = { key: 'Enter', shiftKey: true, preventDefault: vi.fn() };
      keyDown(newline);
      await settle();
      expect(newline.preventDefault).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();

      aiReplies('How about Cascais?');
      const enter = { key: 'Enter', shiftKey: false, preventDefault: vi.fn() };
      keyDown(enter);
      await settle();
      expect(enter.preventDefault).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const after = screen();
      expect(composer(after).props.value).toBe('');
      expect(has(after, 'Two nights near the coast')).toBe(true);
      expect(has(after, 'How about Cascais?')).toBe(true);
    });

    it('CONTROL-A127F9784937 the Send button is named, off until something is typed, posts the conversation and shows the reply', async () => {
      const chat = await startChat(t('conciergeModule.kind.getaway.label'));
      expect(sendButton(chat).props.disabled).toBe(true);
      change(composer(chat), '   ');
      expect(sendButton(screen()).props.disabled).toBe(true);
      change(composer(screen()), '  Two nights near the coast  ');
      const ready = screen();
      expect(sendButton(ready).props['aria-label']).toBe('Send');
      expect(sendButton(ready).props.disabled).toBe(false);

      let answer: (value: unknown) => void = () => {};
      fetchMock.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
      const sending = click(sendButton(ready));

      // While the AI is thinking: the message is on screen, the box is empty and Send is off.
      const waiting = screen();
      expect(has(waiting, 'Two nights near the coast')).toBe(true);
      expect(composer(waiting).props.value).toBe('');
      change(composer(waiting), 'and a second thought');
      expect(sendButton(screen()).props.disabled).toBe(true);

      answer({ ok: true, json: async () => ({ message: 'How about Cascais?' }) });
      await sending;

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, { method: string; headers: Record<string, string>; body: string }];
      expect(url).toBe('/api/ai/assist');
      expect(init.method).toBe('POST');
      expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
      expect(JSON.parse(init.body)).toEqual({
        purpose: 'concierge',
        messages: [
          { role: 'assistant', content: t('conciergeModule.kind.getaway.prompt') },
          { role: 'user', content: 'Two nights near the coast' },
        ],
      });
      const answered = screen();
      expect(has(answered, 'How about Cascais?')).toBe(true);
      expect(sendButton(answered).props.disabled).toBe(false);
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-A127F9784937 a message the concierge cannot be reached for says so and lets the member try again', async () => {
      await startChat(t('conciergeModule.kind.getaway.label'));
      fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      const after = await say('Two nights near the coast');
      expect(h.toasts.error).toEqual([t('conciergeModule.couldNotReachTheConcierge')]);
      // Not stuck "sending": a new message can go out.
      change(composer(after), 'Are you there?');
      expect(sendButton(screen()).props.disabled).toBe(false);
    });

    it('CONTROL-A127F9784937 a message that failed to send goes back in the box, and sending it again puts it in the chat once', async () => {
      await startChat(t('conciergeModule.kind.getaway.label'));
      const said = 'Two nights near the coast';
      const timesShown = (tree: ReactNode) => text(tree).split(said).length - 1;
      for (const failure of [
        () => fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')),
        () => fetchMock.mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({ error: 'Too many AI requests. Please wait a moment.' }) }),
      ]) {
        failure();
        const failed = await say(said);
        // Not a turn the concierge answered: it is back in the box, ready to send again.
        expect(timesShown(failed)).toBe(0);
        expect(composer(failed).props.value).toBe(said);
      }

      aiReplies('How about Cascais?');
      await click(sendButton(screen()));
      const answered = screen();
      expect(timesShown(answered)).toBe(1);
      expect(has(answered, 'How about Cascais?')).toBe(true);
      const body = JSON.parse(String((fetchMock.mock.calls.at(-1)![1] as { body: string }).body)) as { messages: { role: string; content: string }[] };
      expect(body.messages).toEqual([
        { role: 'assistant', content: t('conciergeModule.kind.getaway.prompt') },
        { role: 'user', content: said },
      ]);
    });

    it('CONTROL-A127F9784937 a message the AI route refuses shows the route’s own reason, not a generic one', async () => {
      await startChat(t('conciergeModule.kind.getaway.label'));
      fetchMock.mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({ error: 'Too many AI requests. Please wait a moment.' }) });
      await say('Two nights near the coast');
      expect(h.toasts.error).toEqual(['Too many AI requests. Please wait a moment.']);

      // A refusal that carries no reason, or no JSON at all, still falls back to the generic line.
      fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
      await say('Hello?');
      fetchMock.mockResolvedValueOnce({ ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token <'); } });
      await say('Hello again?');
      expect(h.toasts.error).toEqual([
        'Too many AI requests. Please wait a moment.',
        t('conciergeModule.couldNotReachTheConcierge'), t('conciergeModule.couldNotReachTheConcierge'),
      ]);
    });

    it('CONTROL-D8E72D658861 the chat Back button is named, returns to the home view and drops the conversation', async () => {
      await startChat(t('conciergeModule.kind.getaway.label'));
      aiReplies('How about Cascais?');
      const chat = await say('Two nights near the coast');
      expect(has(chat, 'How about Cascais?')).toBe(true);
      const back = byName(chat, t('concierge.back'), 'button');
      expect(back.props['aria-label']).toBe('Back');

      await click(back);

      const home = screen();
      expect(has(home, t('concierge.lifeSimplified'))).toBe(true);
      expect(has(home, 'How about Cascais?')).toBe(false);
      expect(plans()).toEqual([]);
      // A new chat starts clean, without the old conversation or its Save Plan.
      const fresh = await startChat(t('conciergeModule.kind.party.label'));
      expect(has(fresh, 'Two nights near the coast')).toBe(false);
      expect(nodes(fresh).filter((node) => node.type === 'button' && text(node).trim() === t('concierge.savePlan'))).toHaveLength(0);
    });

    it('CONTROL-92AEEEEDB77B Save Plan appears once the AI has answered and files the conversation as a plan the home view lists', async () => {
      const chat = await startChat(t('conciergeModule.kind.getaway.label'));
      const saveButtons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button' && text(node).trim() === t('concierge.savePlan'));
      expect(saveButtons(chat)).toHaveLength(0);

      const request = `Two nights near the coast ${'with the grandparents '.repeat(12)}`.trim();
      const reply = `Cascais is lovely. ${'Book early. '.repeat(50)}`.trim();
      expect(request.length).toBeGreaterThan(200);
      expect(reply.length).toBeGreaterThan(500);
      aiReplies(reply);
      const answered = await say(request);
      expect(saveButtons(answered)).toHaveLength(1);

      await click(saveButtons(answered)[0]);

      expect(plans()).toHaveLength(1);
      expect(plans()[0]).toMatchObject({
        family_id: FAMILY_ID, created_by: h.app.userId, kind: 'getaway', status: 'planning',
        title: t('conciergeModule.kind.getaway.label'),
        description: request.slice(0, 200), ai_suggestion: reply.slice(0, 500),
      });
      expect(h.toasts.success).toEqual([t('conciergeModule.planSaved')]);
      const home = screen();
      expect(has(home, t('concierge.lifeSimplified'))).toBe(true);
      // The quick action of the same name is still there; the new row is the one carrying a status.
      expect(planRows(column(home, 'module-main'), t('conciergeModule.kind.getaway.label')).map(text))
        .toEqual([t('conciergeModule.kind.getaway.label'), `${t('conciergeModule.kind.getaway.label')}planning`]);
    });

    it('CONTROL-92AEEEEDB77B a double tap on Save Plan saves one plan, not two', async () => {
      await startChat(t('conciergeModule.kind.getaway.label'));
      aiReplies('How about Cascais?');
      const save = byName(await say('Two nights near the coast'), t('concierge.savePlan'), 'button');

      await Promise.all([click(save), click(save)]);

      expect(plans()).toHaveLength(1);
      expect(h.toasts.success).toEqual([t('conciergeModule.planSaved')]);

      // And the guard lets go: the next conversation can be saved too.
      await startChat(t('conciergeModule.kind.party.label'));
      aiReplies('Balloons?');
      await click(byName(await say('A tenth birthday'), t('concierge.savePlan'), 'button'));
      expect(plans().map((row) => row.kind)).toEqual(['getaway', 'party']);
    });

    it('CONTROL-92AEEEEDB77B a plan the database refuses is reported and the conversation stays open', async () => {
      await startChat(t('conciergeModule.kind.getaway.label'));
      aiReplies('How about Cascais?');
      const answered = await say('Two nights near the coast');
      faultOn = (table, calls) => (table === 'concierge_plans' && calls.some((c) => c.method === 'insert') ? fail : null);

      await click(byName(answered, t('concierge.savePlan'), 'button'));

      expect(plans()).toEqual([]);
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      const still = screen();
      expect(has(still, 'How about Cascais?')).toBe(true);
      expect(composer(still)).toBeTruthy();

      // Trying again once the database answers saves it.
      faultOn = null;
      await click(byName(still, t('concierge.savePlan'), 'button'));
      expect(plans()).toHaveLength(1);
    });
  });

  describe('the saved plans', () => {
    it('CONTROL-FD55713F9856 an active plan row shows its status, date and budget and opens that plan', async () => {
      db.seed('concierge_plans', [LISBON, DINNER, SKI]);
      const home = screen();
      const main = column(home, 'module-main');
      expect(text(planRow(main, 'Lisbon weekend'))).toBe('Lisbon weekendplanningDec 24, 2026$1,234');
      expect(text(planRow(main, 'Anniversary dinner'))).toBe('Anniversary dinneridea');
      // A finished plan is listed under Past Plans, not as a row to open.
      expect(has(main, t('concierge.pastPlans'))).toBe(true);
      expect(planRows(main, 'Ski trip')).toHaveLength(0);
      expect(detailOpen(home)).toBe(false);

      const opened = await openPlan('module-main', 'Anniversary dinner');

      expect(detailOpen(opened)).toBe(true);
      const card = column(opened, 'module-sidebar');
      expect(has(card, 'Anniversary dinner')).toBe(true);
      expect(has(card, 'Chez Nous')).toBe(true);
      expect(has(card, 'Lisbon weekend')).toBe(false);
      expect(statusSelect(opened).props.value).toBe('idea');
    });

    it('CONTROL-FD55713F9856 the other active plan row opens the other plan', async () => {
      db.seed('concierge_plans', [LISBON, DINNER]);
      const opened = await openPlan('module-main', 'Lisbon weekend');
      const card = column(opened, 'module-sidebar');
      expect(has(card, 'Alfama, Lisbon')).toBe(true);
      expect(has(card, 'Chez Nous')).toBe(false);
      expect(statusSelect(opened).props.value).toBe('planning');
    });

    it('CONTROL-1A951D1AE372 a row in the sidebar list opens that plan, finished ones included', async () => {
      db.seed('concierge_plans', [LISBON, DINNER, SKI]);
      const side = column(screen(), 'module-sidebar');
      expect(has(side, t('concierge.yourPlans'))).toBe(true);
      expect(text(planRow(side, 'Ski trip'))).toBe('Ski tripcompleted');
      expect(text(planRow(side, 'Lisbon weekend'))).toBe('Lisbon weekendplanning');

      const opened = await openPlan('module-sidebar', 'Ski trip');

      expect(detailOpen(opened)).toBe(true);
      expect(has(column(opened, 'module-sidebar'), 'Ski trip')).toBe(true);
      expect(has(column(opened, 'module-sidebar'), t('concierge.yourPlans'))).toBe(false);
      expect(statusSelect(opened).props.value).toBe('completed');
    });

    it('CONTROL-FF1EED27CDA4 the plan card shows the plan: date, place, budget, notes and the AI suggestion', async () => {
      db.seed('concierge_plans', [LISBON, DINNER]);
      const opened = await openPlan('module-main', 'Lisbon weekend');
      await settle();
      const card = column(screen(), 'module-sidebar');
      expect(has(card, 'Lisbon weekend')).toBe(true);
      expect(has(card, 'Dec 24, 2026')).toBe(true);
      expect(has(card, 'Alfama, Lisbon')).toBe(true);
      expect(has(card, '$1,234')).toBe(true);
      expect(has(card, 'Two nights by the river')).toBe(true);
      expect(has(card, t('concierge.aiSuggestion'))).toBe(true);
      expect(has(card, 'Stay near the tram line')).toBe(true);
      expect(has(card, t('planWriteBacks.makeItHappen'))).toBe(true);
      expect(detailOpen(opened)).toBe(true);
    });

    it('CONTROL-FD55713F9856 a plan with a zero budget shows no stray figure in its row or its card', async () => {
      db.seed('concierge_plans', [
        { ...DINNER, id: 'plan-free', title: 'Free picnic', budget_cents: 0 },
        { ...DINNER, id: 'plan-open', title: 'Open picnic', budget_cents: null },
      ]);
      expect(text(planRow(column(screen(), 'module-main'), 'Free picnic'))).toBe('Free picnicidea');

      // The card of the zero-budget plan reads exactly like the card of one with no budget.
      const free = text(column(await openPlan('module-main', 'Free picnic'), 'module-sidebar')).replace('Free picnic', '');
      const open = text(column(await openPlan('module-main', 'Open picnic'), 'module-sidebar')).replace('Open picnic', '');
      expect(free).toBe(open);
    });

    it('CONTROL-FF1EED27CDA4 opening another plan while one is open shows the other plan’s own status, and moves that plan from it', async () => {
      db.seed('concierge_plans', [LISBON, DINNER]);
      const first = await openPlan('module-main', 'Lisbon weekend');
      expect(statusSelect(first).props.value).toBe('planning');

      // Without going Back: the active list is still on screen beside the card.
      const second = await openPlan('module-main', 'Anniversary dinner');
      expect(has(column(second, 'module-sidebar'), 'Chez Nous')).toBe(true);
      expect(statusSelect(second).props.value).toBe('idea');

      change(statusSelect(second), 'booked');
      await settle();
      expect(actions.planAcceptedAction).toHaveBeenCalledWith('plan-b', 'idea', 'booked');
      expect(plan('plan-b')).toMatchObject({ status: 'booked' });
      expect(plan('plan-a')).toMatchObject({ status: 'planning' });
      expect(statusSelect(screen()).props.value).toBe('booked');

      // And back again: each card shows what its own plan now says.
      expect(statusSelect(await openPlan('module-main', 'Lisbon weekend')).props.value).toBe('planning');
      expect(statusSelect(await openPlan('module-main', 'Anniversary dinner')).props.value).toBe('booked');
    });

    it('CONTROL-FF1EED27CDA4 on a phone the open plan card takes the place of the home view, and Back brings the home view back', async () => {
      db.seed('concierge_plans', [LISBON]);
      // Below the lg breakpoint the sidebar is hidden, so the card must not live only there.
      const home = screen();
      expect(classes(column(home, 'module-sidebar'))).toEqual(expect.arrayContaining(['hidden', 'lg:flex']));
      expect(classes(column(home, 'module-main'))).not.toContain('hidden');

      const opened = await openPlan('module-main', 'Lisbon weekend');
      expect(classes(column(opened, 'module-sidebar'))).not.toContain('hidden');
      expect(classes(column(opened, 'module-sidebar'))).toContain('flex');
      // The home view steps aside on a phone and stays beside the card on a desktop.
      expect(classes(column(opened, 'module-main'))).toEqual(expect.arrayContaining(['hidden', 'lg:flex']));

      await click(byName(column(opened, 'module-sidebar'), t('concierge.back'), 'button'));
      const closed = screen();
      expect(classes(column(closed, 'module-sidebar'))).toEqual(expect.arrayContaining(['hidden', 'lg:flex']));
      expect(classes(column(closed, 'module-main'))).not.toContain('hidden');
    });

    it('CONTROL-08AF1F0DD250 the plan card Delete button is named, asks first, and removes the plan only on a yes', async () => {
      db.seed('concierge_plans', [LISBON, DINNER]);
      const opened = await openPlan('module-main', 'Lisbon weekend');
      const del = byName(column(opened, 'module-sidebar'), t('a11y.delete'), 'button');
      expect(del.props['aria-label']).toBe('Delete');

      h.confirmAnswer = false;
      await click(del);
      expect(asked).toEqual([{ title: 'Delete “Lisbon weekend”?', body: t('confirm.cannotBeUndone') }]);
      expect(plans()).toHaveLength(2);
      expect(detailOpen(screen())).toBe(true);

      h.confirmAnswer = true;
      await click(byName(column(screen(), 'module-sidebar'), t('a11y.delete'), 'button'));
      expect(asked).toHaveLength(2);
      expect(plans().map((row) => row.id)).toEqual(['plan-b']);
      const after = screen();
      expect(detailOpen(after)).toBe(false);
      expect(planRows(column(after, 'module-main'), 'Lisbon weekend')).toHaveLength(0);
      expect(planRows(column(after, 'module-sidebar'), 'Lisbon weekend')).toHaveLength(0);
      expect(planRows(column(after, 'module-main'), 'Anniversary dinner')).toHaveLength(1);
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-08AF1F0DD250 a delete the database refuses, or that reached no row, is reported and the plan card stays open', async () => {
      db.seed('concierge_plans', [LISBON]);
      const opened = await openPlan('module-main', 'Lisbon weekend');
      faultOn = (table, calls) => (table === 'concierge_plans' && calls.some((c) => c.method === 'delete') ? fail : null);
      await click(byName(column(opened, 'module-sidebar'), t('a11y.delete'), 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(plans()).toHaveLength(1);
      expect(detailOpen(screen())).toBe(true);

      faultOn = null;
      db.replace('concierge_plans', []);
      await click(byName(column(screen(), 'module-sidebar'), t('a11y.delete'), 'button'));
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(detailOpen(screen())).toBe(true);
    });

    it('CONTROL-46FE26551372 the plan card Back button is named and returns the sidebar to the list', async () => {
      db.seed('concierge_plans', [LISBON]);
      const opened = await openPlan('module-main', 'Lisbon weekend');
      const back = byName(column(opened, 'module-sidebar'), t('concierge.back'), 'button');
      expect(back.props['aria-label']).toBe('Back');

      await click(back);

      const closed = screen();
      expect(detailOpen(closed)).toBe(false);
      expect(has(column(closed, 'module-sidebar'), t('concierge.yourPlans'))).toBe(true);
      expect(plans()).toHaveLength(1);
    });

    it('CONTROL-3161D62E6CAA the status picker is named, saves the new status, shows it in the list and tells the autopilot what moved', async () => {
      db.seed('concierge_plans', [LISBON, DINNER]);
      const opened = await openPlan('module-main', 'Lisbon weekend');
      const select = statusSelect(opened);
      expect(select.props['aria-label']).toBe('Status');
      expect(optionValues(select)).toEqual(['idea', 'planning', 'booked', 'confirmed', 'completed', 'cancelled']);
      actions.planAcceptedAction.mockResolvedValueOnce({ ok: true, mode: 'auto', applied: ['calendar'], summary: 'Added Lisbon weekend to the calendar' });

      change(select, 'booked');
      await settle();

      expect(plan('plan-a')).toMatchObject({ status: 'booked' });
      expect(plan('plan-b')).toMatchObject({ status: 'idea' });
      expect(actions.planAcceptedAction).toHaveBeenCalledTimes(1);
      expect(actions.planAcceptedAction).toHaveBeenCalledWith('plan-a', 'planning', 'booked');
      expect(h.toasts.success).toEqual(['Added Lisbon weekend to the calendar']);
      const after = screen();
      expect(statusSelect(after).props.value).toBe('booked');
      expect(text(planRow(column(after, 'module-main'), 'Lisbon weekend'))).toContain('booked');

      // Finishing the plan moves it out of the active list into Past Plans.
      change(statusSelect(after), 'completed');
      await settle();
      expect(plan('plan-a')).toMatchObject({ status: 'completed' });
      expect(actions.planAcceptedAction).toHaveBeenLastCalledWith('plan-a', 'booked', 'completed');
      const finished = screen();
      expect(planRows(column(finished, 'module-main'), 'Lisbon weekend')).toHaveLength(0);
      expect(has(column(finished, 'module-main'), t('concierge.pastPlans'))).toBe(true);
    });

    it('CONTROL-3161D62E6CAA an accepted plan queued for approval, or one the autopilot could not follow through, says so', async () => {
      db.seed('concierge_plans', [LISBON]);
      const opened = await openPlan('module-main', 'Lisbon weekend');
      actions.planAcceptedAction.mockResolvedValueOnce({ ok: true, mode: 'ask', applied: [], summary: 'Waiting for a parent' });
      change(statusSelect(opened), 'booked');
      await settle();
      expect(h.toasts.success).toEqual([t('conciergeModule.queuedForApprovalCheckThe')]);

      actions.planAcceptedAction.mockResolvedValueOnce({ ok: false, error: 'The calendar refused the event' });
      change(statusSelect(screen()), 'confirmed');
      await settle();
      expect(h.toasts.error).toEqual(['The calendar refused the event']);
      // The status change itself saved, and stays on screen.
      expect(plan('plan-a')).toMatchObject({ status: 'confirmed' });
      expect(statusSelect(screen()).props.value).toBe('confirmed');
    });

    it('CONTROL-3161D62E6CAA a status the database refuses, or that reached no row, is put back and reported, and the autopilot is not told', async () => {
      db.seed('concierge_plans', [LISBON]);
      const opened = await openPlan('module-main', 'Lisbon weekend');
      faultOn = (table, calls) => (table === 'concierge_plans' && calls.some((c) => c.method === 'update') ? fail : null);
      change(statusSelect(opened), 'booked');
      await settle();
      expect(h.toasts.error).toEqual([failed]);
      expect(plan('plan-a')).toMatchObject({ status: 'planning' });
      expect(statusSelect(screen()).props.value).toBe('planning');

      // Refused under RLS, or deleted by someone else: no error, no row.
      faultOn = null;
      db.replace('concierge_plans', []);
      change(statusSelect(screen()), 'confirmed');
      await settle();
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(statusSelect(screen()).props.value).toBe('planning');
      expect(actions.planAcceptedAction).not.toHaveBeenCalled();
      expect(h.toasts.success).toEqual([]);
    });
  });

  describe('adding a plan by hand', () => {
    it('CONTROL-7EB711A9AA43 the add button beside Active Plans opens the Add Plan dialog', async () => {
      db.seed('concierge_plans', [LISBON]);
      const home = screen();
      const header = nodes(home).find((node) => node.type === 'div' && Array.isArray(node.props.children)
        && (node.props.children as ReactNode[]).some((child) => isValidElement(child) && child.type === 'h2' && text(child) === t('concierge.activePlans')));
      expect(header).toBeTruthy();
      const buttons = nodes(header as Node).filter((node) => node.type === 'button');
      expect(buttons).toHaveLength(1);
      expect(dialogs(home)).toHaveLength(0);

      await click(buttons[0]);

      expect(dialogs(screen()).map((node) => node.props['aria-label'])).toEqual([t('concierge.addPlan')]);
    });

    it('CONTROL-21ED889DA810 Add plan manually in the sidebar opens the Add Plan dialog', async () => {
      const home = screen();
      expect(has(home, t('concierge.noSavedPlansYet'))).toBe(true);
      expect(dialogs(home)).toHaveLength(0);
      await click(byName(column(home, 'module-sidebar'), t('concierge.addPlanManually'), 'button'));
      expect(dialogs(screen()).map((node) => node.props['aria-label'])).toEqual(['Add Plan']);
    });

    it('CONTROL-2BDCF518F739 the dialog is titled Add Plan and closing it removes it without saving', async () => {
      const dialog = dialogs(await openAddDialog());
      expect(dialog).toHaveLength(1);
      expect(dialog[0].props['aria-label']).toBe('Add Plan');

      (dialog[0].props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(plans()).toEqual([]);
    });

    it('CONTROL-1086EE25C92D Cancel is a plain button that closes the dialog without saving', async () => {
      const dialog = await openAddDialog();
      const cancel = byName(form(dialog), t('concierge.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(plans()).toEqual([]);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-FFBABD9891EB a saved plan closes the dialog and appears in the lists', async () => {
      const dialog = await openAddDialog();
      await submit(form(dialog), { ...untouched(dialog), title: 'Lake cabin' });

      expect(plans()).toHaveLength(1);
      expect(h.refreshes).toEqual(['concierge_plans']);
      const home = screen();
      expect(dialogs(home)).toHaveLength(0);
      expect(planRows(column(home, 'module-main'), 'Lake cabin')).toHaveLength(1);
      expect(planRows(column(home, 'module-sidebar'), 'Lake cabin')).toHaveLength(1);
      expect(has(home, t('concierge.noPlansYet'))).toBe(false);
    });

    it('CONTROL-57B7D618A974 the form files every field on the plan for this family and member', async () => {
      const dialog = await openAddDialog();
      const names = ['concierge.title', 'concierge.type', 'concierge.status', 'concierge.date', 'concierge.budget', 'concierge.location', 'concierge.notes']
        .map((label) => field(form(dialog), t(label)).props.name);
      expect(names).toEqual(['title', 'kind', 'status', 'planned_for', 'budget', 'location', 'description']);

      await submit(form(dialog), {
        title: 'Lake cabin', kind: 'party', status: 'booked', planned_for: '2026-12-24',
        budget: '1234.56', location: 'Lake Tahoe', description: 'Bring the kayaks',
      });

      expect(plans()).toHaveLength(1);
      expect(plans()[0]).toMatchObject({
        family_id: FAMILY_ID, created_by: h.app.userId,
        title: 'Lake cabin', kind: 'party', status: 'booked', planned_for: '2026-12-24',
        budget_cents: 123456, location: 'Lake Tahoe', description: 'Bring the kayaks',
      });
      expect(h.toasts.error).toEqual([]);
      const home = screen();
      expect(text(planRow(column(home, 'module-main'), 'Lake cabin'))).toBe('Lake cabinbookedDec 24, 2026$1,235');
    });

    it('CONTROL-57B7D618A974 a plan the database refuses is reported and the dialog stays open to try again', async () => {
      const dialog = await openAddDialog();
      faultOn = (table, calls) => (table === 'concierge_plans' && calls.some((c) => c.method === 'insert') ? fail : null);
      await submit(form(dialog), { ...untouched(dialog), title: 'Lake cabin' });

      expect(plans()).toEqual([]);
      expect(h.toasts.error).toEqual([failed]);
      const still = screen();
      expect(dialogs(still)).toHaveLength(1);
      const save = nodes(form(still)).filter((node) => node.type === 'button' && node.props.type === 'submit');
      expect(save).toHaveLength(1);
      expect(save[0].props.disabled).toBe(false);

      faultOn = null;
      await submit(form(still), { ...untouched(still), title: 'Lake cabin' });
      expect(plans().map((row) => row.title)).toEqual(['Lake cabin']);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-9AF9044FE861 the Title field names the plan, trimmed, and a blank title is refused with a message', async () => {
      const dialog = await openAddDialog();
      const title = field(form(dialog), t('concierge.title'));
      expect(title.type).toBe('input');
      expect(title.props.name).toBe('title');

      await submit(form(dialog), { ...untouched(dialog), [String(title.props.name)]: '   ' });
      expect(plans()).toEqual([]);
      expect(h.toasts.error).toEqual([t('conciergeModule.addAPlanTitle')]);
      expect(dialogs(screen())).toHaveLength(1);

      await submit(form(screen()), { ...untouched(dialog), [String(title.props.name)]: '  Grandma’s 80th  ' });
      expect(plans().map((row) => row.title)).toEqual(['Grandma’s 80th']);
      expect(planRows(column(screen(), 'module-main'), 'Grandma’s 80th')).toHaveLength(1);
    });

    it('CONTROL-E479555498BD the Type picker offers every kind by name and files the plan under the one picked', async () => {
      const dialog = await openAddDialog();
      const kind = field(form(dialog), t('concierge.type'));
      expect(kind.type).toBe('select');
      expect(kind.props.name).toBe('kind');
      expect(options(kind).map((option) => [option.props.value, text(option)])).toEqual([
        ['getaway', 'Weekend Getaway'], ['restaurant', 'Book a Restaurant'], ['date_night', 'Date Night'],
        ['activity', 'Family Activity'], ['party', 'Plan a Party'], ['travel', 'Vacation Planning'], ['general', 'Ask Anything'],
      ]);

      await submit(form(dialog), { ...untouched(dialog), title: 'Table for eight', [String(kind.props.name)]: 'restaurant' });

      expect(plans()[0]).toMatchObject({ title: 'Table for eight', kind: 'restaurant' });
    });

    it('CONTROL-C986036C1CE1 the Status picker offers the four open statuses and files the plan with the one picked', async () => {
      const dialog = await openAddDialog();
      const status = field(form(dialog), t('concierge.status'));
      expect(status.type).toBe('select');
      expect(status.props.name).toBe('status');
      expect(optionValues(status)).toEqual(['idea', 'planning', 'booked', 'confirmed']);

      await submit(form(dialog), { ...untouched(dialog), title: 'Table for eight', [String(status.props.name)]: 'confirmed' });

      expect(plans()[0]).toMatchObject({ title: 'Table for eight', status: 'confirmed' });
      expect(text(planRow(column(screen(), 'module-main'), 'Table for eight'))).toBe('Table for eightconfirmed');
    });

    it('CONTROL-EF0C5143C2D1 the Date field is a date picker whose day is saved and shown as written', async () => {
      const dialog = await openAddDialog();
      const date = field(form(dialog), t('concierge.date'));
      expect(date.props).toMatchObject({ name: 'planned_for', type: 'date' });

      await submit(form(dialog), { ...untouched(dialog), title: 'New Year’s Eve', [String(date.props.name)]: '2026-12-31' });

      expect(plans()[0]).toMatchObject({ planned_for: '2026-12-31' });
      expect(text(planRow(column(screen(), 'module-main'), 'New Year’s Eve'))).toContain('Dec 31, 2026');
    });

    it('CONTROL-FDAB85711B77 the Budget field takes dollars and cents and saves them as cents', async () => {
      const dialog = await openAddDialog();
      const budget = field(form(dialog), t('concierge.budget'));
      expect(budget.props).toMatchObject({ name: 'budget', type: 'number', min: '0', step: '0.01', inputMode: 'decimal' });

      await submit(form(dialog), { ...untouched(dialog), title: 'Concert', [String(budget.props.name)]: '89.99' });

      expect(plans()[0]).toMatchObject({ budget_cents: 8999 });
      expect(text(planRow(column(screen(), 'module-main'), 'Concert'))).toContain('$90');
    });

    it('CONTROL-C9F6674848DE the Location field saves where the plan happens, trimmed', async () => {
      const dialog = await openAddDialog();
      const location = field(form(dialog), t('concierge.location'));
      expect(location.type).toBe('input');
      expect(location.props.name).toBe('location');

      await submit(form(dialog), { ...untouched(dialog), title: 'Concert', [String(location.props.name)]: '  Red Rocks  ' });

      expect(plans()[0]).toMatchObject({ location: 'Red Rocks' });
      const opened = await openPlan('module-main', 'Concert');
      expect(has(column(opened, 'module-sidebar'), 'Red Rocks')).toBe(true);
    });

    it('CONTROL-EBA524A19733 the Notes box saves the plan’s description, trimmed', async () => {
      const dialog = await openAddDialog();
      const notes = field(form(dialog), t('concierge.notes'));
      expect(notes.type).toBe('textarea');
      expect(notes.props.name).toBe('description');

      await submit(form(dialog), { ...untouched(dialog), title: 'Concert', [String(notes.props.name)]: '  Doors at seven  ' });

      expect(plans()[0]).toMatchObject({ description: 'Doors at seven' });
      const opened = await openPlan('module-main', 'Concert');
      expect(has(column(opened, 'module-sidebar'), 'Doors at seven')).toBe(true);
    });

    it('CONTROL-BD5D0A6B17D5 the save button is the form’s submit, is busy while the plan is saving, and a second submit does not save twice', async () => {
      const dialog = await openAddDialog();
      const saveButtons = (tree: ReactNode) => nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');
      expect(saveButtons(dialog)).toHaveLength(1);
      expect(saveButtons(dialog)[0].props.disabled).toBe(false);

      const saving = submit(form(dialog), { ...untouched(dialog), title: 'Lake cabin' });
      const busy = screen();
      expect(saveButtons(busy)[0].props.disabled).toBe(true);
      expect(saveButtons(busy)[0].props['data-loading']).toBe(true);
      await submit(form(busy), { ...untouched(dialog), title: 'Lake cabin' });
      await saving;

      expect(plans().map((row) => row.title)).toEqual(['Lake cabin']);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });
});
