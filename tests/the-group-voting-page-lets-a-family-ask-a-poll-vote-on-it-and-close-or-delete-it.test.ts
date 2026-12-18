// components/modules/voting-module.tsx — Group Voting. A family member asks a
// question with two or more options (optionally a category, a budget cap, a
// deadline on the family's clock, required tags, a linked trip, and a cost,
// travel time and tags per option); everyone taps an option to vote; the poll's
// creator or a parent closes, reopens or deletes it. Every control on the page
// and in the "New poll" dialog is driven here the way a user would, and the
// outcome is read back from the database, the screen and the toasts.
//
// The REAL VotingModule, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook,
// the Supabase client, app context, toast, the locale provider, the UI
// primitives (plain host elements), and the server actions' own boundaries
// (the session, the server client, next/cache) so the REAL close, reopen and
// delete actions run against the same database, behind spies that record what
// the page asked of them.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  setStatus: vi.fn<(id: string, status: 'open' | 'closed') => Promise<unknown>>(),
  remove: vi.fn<(id: string) => Promise<unknown>>(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/why-this', () => ({ WhyThis: () => null }));
// The shared ErrorState with its retry button, so the retry is reachable as
// the user sees it (as tests/contacts-current-read-state.test.ts does).
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});
// The server actions' boundaries: who is signed in, the server's client, the
// cache, and the server's translator.
vi.mock('@/lib/supabase/auth', () => ({ requireUserContext: async () => ({
  user: { id: h.app.userId, email: null },
  active: { familyId: h.app.familyId, role: (h.app as Record<string, unknown>).role, family: { name: 'Family', timezone: 'UTC' }, member: { id: 'member-1' } },
}) }));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => h.db }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES: messages } = await import('@/lib/i18n/messages');
  const { translate: tr } = await import('@/lib/i18n/translate');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => tr(messages, key, params) };
});
vi.mock('@/app/(app)/dashboard/voting/actions', () => ({ setPollStatusAction: actions.setStatus, deletePollAction: actions.remove }));

const realActions = await vi.importActual<typeof import('@/app/(app)/dashboard/voting/actions')>('@/app/(app)/dashboard/voting/actions');
const { VotingModule } = await import('@/components/modules/voting-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const ME = 'member-1';
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
const inserting = (calls: FaultCall[]) => calls.some((call) => call.method === 'insert');
let askedToConfirm: string[];
let confirmAnswer: boolean;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-12T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.userId = 'user-1';
  h.app.members = [{ id: ME, display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null }];
  h.app.selfMember = { ...h.app.members[0], family_id: FAMILY };
  Object.assign(h.app, { role: 'parent' });
  actions.setStatus.mockReset().mockImplementation(realActions.setPollStatusAction);
  actions.remove.mockReset().mockImplementation(realActions.deletePollAction);
  askedToConfirm = []; confirmAnswer = true;
  vi.stubGlobal('confirm', (message: string) => { askedToConfirm.push(message); return confirmAnswer; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => { await settle(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(VotingModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const writes = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
/** A control inside the open form, by a prop the user can perceive. */
function inForm(tree: ReactNode, prop: 'placeholder' | 'aria-label', value: string): Node {
  const found = nodes(form(tree)).filter((node) => node.type === 'input' && node.props[prop] === value);
  if (found.length !== 1) throw new Error(`${found.length} inputs with ${prop}=${value}`);
  return found[0];
}
const optionLabel = (tree: ReactNode, n: number) => inForm(tree, 'placeholder', t('voting.optionN', { n }));
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const optionLabels = (tree: ReactNode) => nodes(form(tree))
  .filter((node) => node.type === 'input' && String(node.props.placeholder).startsWith('Option '))
  .map((node) => node.props.value);

/** Type into (or pick in) a control of the form as it is on screen NOW. */
const enter = (find: (tree: ReactNode) => Node, value: string) => change(find(screen()), value);

/** Open "New poll" and fill the least a poll needs: a question and two options. */
async function startPoll(question = 'Where to eat?', first = 'Pizza', second = 'Tacos') {
  await click(byName(screen(), t('voting.newPoll'), 'button'));
  enter((tree) => field(tree, t('voting.question')), question);
  enter((tree) => optionLabel(tree, 1), first);
  enter((tree) => optionLabel(tree, 2), second);
}
/** Press "Create poll" and hand back the screen afterwards. */
async function create(): Promise<ReactNode> {
  await submit(form(screen()));
  return screen();
}

const POLL = {
  id: 'poll-1', family_id: FAMILY, question: 'Pizza or tacos?', description: null, kind: 'single', status: 'open', closes_at: null,
  vacation_id: null, decision_category: 'general', budget_cents: null, required_tags: [], created_by: 'user-1', created_at: '2026-10-10T00:00:00Z',
};
const PIZZA = { id: 'opt-pizza', family_id: FAMILY, poll_id: 'poll-1', label: 'Pizza', sort: 0, cost_cents: null, travel_minutes: null, tags: [] };
const TACOS = { id: 'opt-tacos', family_id: FAMILY, poll_id: 'poll-1', label: 'Tacos', sort: 1, cost_cents: null, travel_minutes: null, tags: [] };
function seedPoll(over: Record<string, unknown> = {}) {
  db.seed('family_polls', [{ ...POLL, ...over }]);
  db.seed('family_poll_options', [PIZZA, TACOS]);
}

const card = (tree: ReactNode, pollId = 'poll-1') => {
  const found = nodes(tree).find((node) => node.type === 'div' && node.key === pollId);
  if (!found) throw new Error(`no card for ${pollId}`);
  return found;
};
/** The vote button of an option, by the label it starts with. */
const optionButton = (tree: ReactNode, label: string) => {
  const found = nodes(tree).filter((node) => node.type === 'button' && text(node).startsWith(label));
  if (found.length !== 1) throw new Error(`${found.length} option buttons for ${label}`);
  return found[0];
};
/** The two run controls of a poll: the bin, and the close/reopen button beside it. */
function runControls(tree: ReactNode, pollId = 'poll-1') {
  const row = nodes(card(tree, pollId)).find((node) => node.type === 'div'
    && nodes(node.props.children as ReactNode).filter((child) => child.type === 'button').length === 2
    && allByName(node, t('voting.delete'), 'button').length === 1);
  if (!row) return { toggle: undefined, bin: undefined };
  const [toggle, bin] = nodes(row.props.children as ReactNode).filter((child) => child.type === 'button');
  return { toggle, bin };
}
const myVotes = () => db.table('family_poll_votes').map((row) => ({ option_id: row.option_id, member_id: row.member_id, poll_id: row.poll_id }));

describe('group voting', () => {
  it('CONTROL-3D89BD18E8C4 a failed read shows the error with a retry that re-reads all five lists', async () => {
    seedPoll();
    h.readErrors = { family_poll_votes: 'network down' };
    const broken = screen();
    expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain(t('votingModule.couldNotLoadFamilyVoting'));
    expect(has(broken, 'Pizza or tacos?')).toBe(false);

    await click(byName(broken, 'Try again', 'button'));

    expect([...h.refreshes].sort()).toEqual(['budgets', 'family_poll_options', 'family_poll_votes', 'family_polls', 'vacations']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(has(healed, 'Pizza or tacos?')).toBe(true);
  });

  it('CONTROL-E1747B732CB6 "New poll" opens a blank poll form with two empty options', async () => {
    const closed = screen();
    expect(dialogs(closed)).toEqual([]);
    expect(has(closed, t('voting.noPollsYet'))).toBe(true);

    await click(byName(closed, t('voting.newPoll'), 'button'));

    const open = screen();
    expect(dialogs(open).map((node) => node.props['aria-label'])).toEqual([t('voting.newPoll')]);
    expect(field(open, t('voting.question')).props.value).toBe('');
    expect(field(open, t('voting.category')).props.value).toBe('general');
    expect(field(open, t('voting.type')).props.value).toBe('single');
    expect(optionLabels(open)).toEqual(['', '']);
  });

  describe('a poll on the page', () => {
    it('CONTROL-04601765C864 tapping an option votes for it, a single-choice poll moves the vote, and tapping it again takes it back', async () => {
      seedPoll();
      const before = screen();
      expect(text(optionButton(before, 'Pizza'))).toContain('0 · 0%');
      expect(optionButton(before, 'Pizza').props.disabled).toBe(false);

      await click(optionButton(before, 'Pizza'));
      expect(myVotes()).toEqual([{ option_id: 'opt-pizza', member_id: ME, poll_id: 'poll-1' }]);
      const voted = screen();
      expect(text(optionButton(voted, 'Pizza'))).toContain('1 · 100%');
      expect(text(card(voted))).toContain('1 voted');

      // Single choice: the other option takes the vote, it is not a second one.
      await click(optionButton(voted, 'Tacos'));
      expect(myVotes()).toEqual([{ option_id: 'opt-tacos', member_id: ME, poll_id: 'poll-1' }]);
      const moved = screen();
      expect(text(optionButton(moved, 'Pizza'))).toContain('0 · 0%');
      expect(text(optionButton(moved, 'Tacos'))).toContain('1 · 100%');

      await click(optionButton(moved, 'Tacos'));
      expect(myVotes()).toEqual([]);
      expect(text(optionButton(screen(), 'Tacos'))).toContain('0 · 0%');
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-04601765C864 a multiple-choice poll keeps a vote on each option tapped', async () => {
      seedPoll({ kind: 'multi' });
      await click(optionButton(screen(), 'Pizza'));
      await click(optionButton(screen(), 'Tacos'));

      expect(myVotes().map((vote) => vote.option_id).sort()).toEqual(['opt-pizza', 'opt-tacos']);
      const tree = screen();
      expect(text(optionButton(tree, 'Pizza'))).toContain('1 · 50%');
      expect(text(optionButton(tree, 'Tacos'))).toContain('1 · 50%');
      expect(text(card(tree))).toContain('1 voted');
    });

    it('CONTROL-04601765C864 a vote that fails to save is reported and not shown', async () => {
      seedPoll();
      faultOn = (table, calls) => (table === 'family_poll_votes' && inserting(calls) ? fail : null);
      await click(optionButton(screen(), 'Pizza'));

      expect(h.toasts.error).toEqual([failed]);
      expect(myVotes()).toEqual([]);
      expect(text(optionButton(screen(), 'Pizza'))).toContain('0 · 0%');
    });

    it('CONTROL-04601765C864 a closed poll\'s options are disabled and take no vote, and someone without a member profile is told why they cannot vote', async () => {
      seedPoll({ status: 'closed' });
      const closedTree = screen();
      expect(optionButton(closedTree, 'Pizza').props.disabled).toBe(true);
      await click(optionButton(closedTree, 'Pizza'));
      expect(myVotes()).toEqual([]);

      // Same page, an open poll, and a viewer who is not a family member.
      db.table('family_polls')[0].status = 'open';
      h.rows = {};
      h.app.selfMember = null;
      const guestTree = screen();
      expect(has(guestTree, t('voting.youNeedAFamilyMemberProfile'))).toBe(true);
      await click(optionButton(guestTree, 'Pizza'));
      expect(h.toasts.error).toEqual([t('votingModule.joinTheFamilyAsA')]);
      expect(myVotes()).toEqual([]);
    });

    it('CONTROL-DBB709D69E04 the close button closes the poll through the checked action, the same button reopens it, and a refusal is shown', async () => {
      seedPoll();
      const open = screen();
      const closeLabel = text(runControls(open).toggle);

      await click(runControls(open).toggle!);
      expect(actions.setStatus).toHaveBeenLastCalledWith('poll-1', 'closed');
      expect(db.table('family_polls')[0].status).toBe('closed');
      expect(writes('family_polls')).toEqual([]); // the action wrote it, not the browser
      const closed = screen();
      expect(optionButton(closed, 'Pizza').props.disabled).toBe(true);
      const reopenLabel = text(runControls(closed).toggle);
      expect(reopenLabel).not.toBe(closeLabel);

      await click(runControls(closed).toggle!);
      expect(actions.setStatus).toHaveBeenLastCalledWith('poll-1', 'open');
      expect(db.table('family_polls')[0].status).toBe('open');
      const reopened = screen();
      expect(optionButton(reopened, 'Pizza').props.disabled).toBe(false);
      expect(text(runControls(reopened).toggle)).toBe(closeLabel);
      expect(h.toasts.error).toEqual([]);

      // Refused by the server, then a server that cannot be reached.
      actions.setStatus.mockResolvedValueOnce({ ok: false, error: t('actionRefusal.notAllowed') });
      await click(runControls(reopened).toggle!);
      actions.setStatus.mockRejectedValueOnce(fail);
      await click(runControls(screen()).toggle!);
      expect(h.toasts.error).toEqual([t('actionRefusal.notAllowed'), failed]);
      expect(db.table('family_polls')[0].status).toBe('open');
      expect(optionButton(screen(), 'Pizza').props.disabled).toBe(false);
    });

    it('CONTROL-DBB709D69E04 CONTROL-2691F4C6DA25 a child is offered neither close nor delete on a poll someone else asked', () => {
      seedPoll({ created_by: 'user-parent' });
      Object.assign(h.app, { role: 'child' });
      expect(runControls(screen())).toEqual({ toggle: undefined, bin: undefined });
      expect(allByName(screen(), t('voting.delete'))).toEqual([]);
    });

    it('CONTROL-2691F4C6DA25 the bin asks first, then deletes the poll through the checked action and takes it off the page', async () => {
      seedPoll();
      db.seed('family_polls', [{ ...POLL, id: 'poll-2', question: 'Beach or mountains?', created_at: '2026-10-09T00:00:00Z' }]);
      const tree = screen();
      const { bin } = runControls(tree);
      expect(bin!.props['aria-label']).toBe(t('voting.delete'));

      // Declined: nothing happens.
      confirmAnswer = false;
      await click(bin!);
      expect(askedToConfirm).toEqual([t('votingModule.deleteThisPoll')]);
      expect(actions.remove).not.toHaveBeenCalled();
      expect(has(screen(), 'Pizza or tacos?')).toBe(true);

      confirmAnswer = true;
      await click(runControls(screen()).bin!);
      expect(actions.remove).toHaveBeenCalledExactlyOnceWith('poll-1');
      expect(db.table('family_polls').map((row) => row.id)).toEqual(['poll-2']);
      expect(writes('family_polls')).toEqual([]);
      expect(h.toasts.success).toEqual([t('votingModule.deleted')]);
      const after = screen();
      expect(has(after, 'Pizza or tacos?')).toBe(false);
      expect(has(after, 'Beach or mountains?')).toBe(true);
    });

    it('CONTROL-2691F4C6DA25 a delete the server refuses or cannot take is reported, and the poll stays', async () => {
      seedPoll();
      actions.remove.mockResolvedValueOnce({ ok: false, error: t('actionRefusal.notAllowed') });
      await click(runControls(screen()).bin!);
      actions.remove.mockRejectedValueOnce(fail);
      await click(runControls(screen()).bin!);

      expect(h.toasts.error).toEqual([t('actionRefusal.notAllowed'), failed]);
      expect(h.toasts.success).toEqual([]);
      expect(has(screen(), 'Pizza or tacos?')).toBe(true);
    });
  });

  describe('the "New poll" dialog', () => {
    it('CONTROL-B5E1CC51C907 closing the dialog discards the draft and writes nothing', async () => {
      await startPoll('A draft nobody asked');
      const open = screen();
      expect(dialogs(open)).toHaveLength(1);

      (dialogs(open)[0].props.onClose as () => void)();

      expect(dialogs(screen())).toEqual([]);
      expect(db.table('family_polls')).toEqual([]);
      await click(byName(screen(), t('voting.newPoll'), 'button'));
      expect(field(screen(), t('voting.question')).props.value).toBe('');
    });

    it('CONTROL-E4DF89EB0AEA Cancel closes the dialog without creating a poll', async () => {
      await startPoll('A draft nobody asked');
      const cancel = byName(form(screen()), t('voting.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toEqual([]);
      expect(db.table('family_polls')).toEqual([]);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-E1203A860F55 submitting the form saves the poll and its options in order, says so and closes the dialog', async () => {
      await startPoll();
      const after = await create();

      expect(db.table('family_polls')).toEqual([expect.objectContaining({
        family_id: FAMILY, question: 'Where to eat?', description: null, kind: 'single', decision_category: 'general',
        budget_cents: null, required_tags: [], closes_at: null, vacation_id: null, created_by: 'user-1',
      })]);
      const pollId = db.table('family_polls')[0].id;
      expect(db.table('family_poll_options').map((row) => ({ poll_id: row.poll_id, label: row.label, sort: row.sort, cost_cents: row.cost_cents, travel_minutes: row.travel_minutes, tags: row.tags, family_id: row.family_id }))).toEqual([
        { poll_id: pollId, label: 'Pizza', sort: 0, cost_cents: null, travel_minutes: null, tags: [], family_id: FAMILY },
        { poll_id: pollId, label: 'Tacos', sort: 1, cost_cents: null, travel_minutes: null, tags: [], family_id: FAMILY },
      ]);
      expect(h.toasts).toEqual({ success: [t('votingModule.pollCreated')], error: [] });
      expect(dialogs(after)).toEqual([]);
    });

    it('CONTROL-E1203A860F55 a poll just created is on the page, with its options ready to vote on, without a reload', async () => {
      seedPoll();
      await startPoll('Where to eat?', 'Sushi', 'Ramen');
      const after = await create();

      expect(has(after, 'Where to eat?')).toBe(true);
      expect(has(after, 'Pizza or tacos?')).toBe(true);
      const pollId = db.table('family_polls').find((row) => row.question === 'Where to eat?')!.id as string;
      await click(nodes(card(after, pollId)).find((node) => node.type === 'button' && text(node).startsWith('Ramen'))!);
      expect(myVotes()).toEqual([{ option_id: db.table('family_poll_options').find((row) => row.label === 'Ramen')!.id, member_id: ME, poll_id: pollId }]);
      expect(text(card(screen(), pollId))).toContain('1 voted');
    });

    it('CONTROL-E1203A860F55 a poll with no question is refused out loud', async () => {
      await startPoll('   ');
      const after = await create();

      expect(h.toasts).toEqual({ success: [], error: [t('votingModule.addAQuestion')] });
      expect(db.table('family_polls')).toEqual([]);
      expect(dialogs(after)).toHaveLength(1);
      expect(field(after, t('voting.question')).props.required).toBe(true);
    });

    it('CONTROL-E1203A860F55 a poll with fewer than two options is refused with a message and the form stays open', async () => {
      await startPoll('Where to eat?', 'Pizza', '   ');
      const after = await create();

      expect(h.toasts).toEqual({ success: [], error: [t('votingModule.addAtLeastTwoOptions')] });
      expect(db.table('family_polls')).toEqual([]);
      expect(dialogs(after)).toHaveLength(1);
      expect(field(after, t('voting.question')).props.value).toBe('Where to eat?');
    });

    it('CONTROL-E1203A860F55 a poll that cannot be saved is reported, keeps what was typed, and leaves no half-made poll behind', async () => {
      faultOn = (table, calls) => (table === 'family_polls' && inserting(calls) ? fail : null);
      await startPoll();
      const refused = await create();
      const notCreated = describeDbError(fail, t('votingModule.couldNotCreate'));
      expect(h.toasts).toEqual({ success: [], error: [notCreated] });
      expect(db.table('family_polls')).toEqual([]);
      expect(field(refused, t('voting.question')).props.value).toBe('Where to eat?');

      // The options fail instead: the poll that was already written is taken back.
      faultOn = (table, calls) => (table === 'family_poll_options' && inserting(calls) ? fail : null);
      const rolledBack = await create();
      expect(h.toasts).toEqual({ success: [], error: [notCreated, failed] });
      expect(db.table('family_polls')).toEqual([]);
      expect(db.table('family_poll_options')).toEqual([]);
      expect(dialogs(rolledBack)).toHaveLength(1);
    });

    it('CONTROL-4640F47775FB "Create poll" is the form\'s submit button, shows it is working while the poll saves, and a second press then does nothing', async () => {
      await startPoll();
      const idle = byName(form(screen()), t('voting.createPoll'), 'button');
      expect(idle.props.type).toBe('submit');
      expect(idle.props.disabled).toBe(false);
      expect(nodes(form(screen())).filter((node) => node.type === 'button' && node.props.type === 'submit')).toEqual([idle]);

      const during: ReactNode[] = [];
      faultOn = (table, calls) => {
        if (table === 'family_polls' && inserting(calls) && !during.length) during.push(screen());
        return null;
      };
      await submit(form(screen()));

      expect(during).toHaveLength(1);
      const busy = byName(form(during[0]), t('voting.createPoll'), 'button');
      expect(busy.props.disabled).toBe(true);
      expect(busy.props['data-loading']).toBe(true);
      // The form as it was while saving: Enter on it must not create a second poll.
      await submit(form(during[0]));
      expect(db.table('family_polls')).toHaveLength(1);
      expect(h.toasts.success).toEqual([t('votingModule.pollCreated')]);
    });

    it('CONTROL-CA769B8EC1B7 the Question field is the poll\'s question, trimmed', async () => {
      await startPoll();
      const question = field(screen(), t('voting.question'));
      expect(question.type).toBe('input');
      expect(question.props.placeholder).toBe(t('voting.whereShouldWeGoThisSummer'));
      change(question, '  Which film on Friday?  ');
      expect(field(screen(), t('voting.question')).props.value).toBe('  Which film on Friday?  ');
      const after = await create();

      expect(db.table('family_polls')[0].question).toBe('Which film on Friday?');
      expect(has(after, 'Which film on Friday?')).toBe(true);
    });

    it('CONTROL-650B3DB2F277 the Description field is saved with the poll', async () => {
      await startPoll();
      const description = field(screen(), t('voting.descriptionOptional'));
      expect(description.type).toBe('textarea');
      change(description, '  Somewhere we can walk to.  ');
      expect(field(screen(), t('voting.descriptionOptional')).props.value).toBe('  Somewhere we can walk to.  ');
      const after = await create();

      expect(db.table('family_polls')[0].description).toBe('Somewhere we can walk to.');
      expect(has(after, 'Somewhere we can walk to.')).toBe(true);
    });

    it('CONTROL-786947F95EC8 the Category select offers the five categories by name and saves the one picked', async () => {
      await startPoll();
      const category = field(screen(), t('voting.category'));
      expect(category.type).toBe('select');
      expect(optionValues(category)).toEqual(['general', 'meal', 'vacation', 'shopping', 'activity']);
      expect(nodes(category.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node)))
        .toEqual(['General', 'Meal', 'Vacation', 'Shopping', 'Activity']);
      change(category, 'shopping');
      expect(field(screen(), t('voting.category')).props.value).toBe('shopping');
      const after = await create();

      expect(db.table('family_polls')[0].decision_category).toBe('shopping');
      expect(has(after, t('votingModule.category.shopping'))).toBe(true);
    });

    it('CONTROL-3C0C1EF36778 the Type select makes the poll multiple choice', async () => {
      await startPoll();
      const kind = field(screen(), t('voting.type'));
      expect(kind.type).toBe('select');
      expect(optionValues(kind)).toEqual(['single', 'multi']);
      change(kind, 'multi');
      expect(field(screen(), t('voting.type')).props.value).toBe('multi');
      const after = await create();

      expect(db.table('family_polls')[0].kind).toBe('multi');
      expect(has(after, t('voting.multipleChoice'))).toBe(true);
    });

    it('CONTROL-1FF24174CB80 the Budget cap field is saved in cents', async () => {
      await startPoll();
      const budget = field(screen(), t('voting.budgetCapOptional'));
      expect(budget.props).toMatchObject({ type: 'number', min: '0', step: '0.01', placeholder: t('voting.usesYourBudgetIfBlank') });
      change(budget, '120.50');
      expect(field(screen(), t('voting.budgetCapOptional')).props.value).toBe('120.50');
      const after = await create();

      expect(db.table('family_polls')[0].budget_cents).toBe(12050);
      expect(has(after, t('voting.budgetAmount', { amount: '$120.50' }))).toBe(true);
    });

    it('CONTROL-46FBB2069C97 the Closes field is read on the family\'s clock, and a time that does not exist is refused', async () => {
      h.timeZone = 'America/New_York';
      await startPoll();
      const closes = field(screen(), t('voting.closesOptional'));
      expect(closes.props.type).toBe('datetime-local');
      // 02:30 on the night the clocks go back does exist; 30 February does not.
      change(closes, '2027-02-30T20:00');
      await create();
      expect(h.toasts.error).toEqual([t('errors.thatTimeIsNotOnTheFamilysClock')]);
      expect(db.table('family_polls')).toEqual([]);

      enter((tree) => field(tree, t('voting.closesOptional')), '2026-10-20T20:00');
      expect(field(screen(), t('voting.closesOptional')).props.value).toBe('2026-10-20T20:00');
      const after = await create();

      // 8:00 PM in New York (EDT, UTC-4), whatever zone this device is in.
      expect(db.table('family_polls')[0].closes_at).toBe('2026-10-21T00:00:00.000Z');
      expect(text(card(after, db.table('family_polls')[0].id as string))).toMatch(/closes Tue, Oct 20, 8:00\sPM/);
    });

    it('CONTROL-C33BF60D687E the Required tags field is saved as a list of trimmed tags', async () => {
      await startPoll();
      const tags = field(screen(), t('voting.requiredTagsOptionalCommaSeparated'));
      expect(tags.props.placeholder).toBe(t('voting.vegetarianGlutenFree'));
      change(tags, ' nut-free , wheelchair access,, ');
      expect(field(screen(), t('voting.requiredTagsOptionalCommaSeparated')).props.value).toBe(' nut-free , wheelchair access,, ');
      const after = await create();

      expect(db.table('family_polls')[0].required_tags).toEqual(['nut-free', 'wheelchair access']);
      expect(has(after, 'nut-free, wheelchair access')).toBe(true);
    });

    it('CONTROL-79BE16CAA1AD the trip select appears when the family has trips and links the poll to the one picked', async () => {
      // No trips: no such field.
      await click(byName(screen(), t('voting.newPoll'), 'button'));
      expect(() => field(screen(), t('voting.linkToATripOptional'))).toThrow('no field labelled');
      (dialogs(screen())[0].props.onClose as () => void)();

      db.seed('vacations', [
        { id: 'trip-1', family_id: FAMILY, title: 'Lisbon in May', created_at: '2026-09-01T00:00:00Z' },
        { id: 'trip-2', family_id: FAMILY, title: 'Ski week', created_at: '2026-09-02T00:00:00Z' },
      ]);
      h.rows = {};
      await startPoll();
      const trip = field(screen(), t('voting.linkToATripOptional'));
      expect(trip.type).toBe('select');
      expect(trip.props.value).toBe('');
      expect([...optionValues(trip)].sort()).toEqual(['', 'trip-1', 'trip-2']);
      expect(text(nodes(trip.props.children as ReactNode).find((node) => node.type === 'option' && node.props.value === '')))
        .toBe(t('voting.none'));
      change(trip, 'trip-1');
      expect(field(screen(), t('voting.linkToATripOptional')).props.value).toBe('trip-1');
      const after = await create();

      expect(db.table('family_polls')[0].vacation_id).toBe('trip-1');
      const made = text(card(after, db.table('family_polls')[0].id as string));
      expect(made).toContain('Lisbon in May');
      expect(made).not.toContain('Ski week');
    });

    it('CONTROL-ABD0C9799075 each option\'s name field names that option', async () => {
      await startPoll();
      expect(optionLabel(screen(), 1).props.value).toBe('Pizza');
      enter((tree) => optionLabel(tree, 2), '  Dumplings  ');
      expect(optionLabels(screen())).toEqual(['Pizza', '  Dumplings  ']);
      const after = await create();

      expect(db.table('family_poll_options').map((row) => row.label)).toEqual(['Pizza', 'Dumplings']);
      const made = card(after, db.table('family_polls')[0].id as string);
      expect(nodes(made).filter((node) => node.type === 'button' && /^(Pizza|Dumplings)/.test(text(node))).map((node) => text(node).replace(/\d.*$/, ''))).toEqual(['Pizza', 'Dumplings']);
    });

    it('CONTROL-B6DAF82D973F "+ Add option" adds another empty option to the form', async () => {
      await startPoll();
      const add = byName(form(screen()), t('voting.addOption'), 'button');
      expect(add.props.type).toBe('button');

      await click(add);

      expect(optionLabels(screen())).toEqual(['Pizza', 'Tacos', '']);
      enter((tree) => optionLabel(tree, 3), 'Curry');
      await create();
      expect(db.table('family_poll_options').map((row) => [row.label, row.sort])).toEqual([['Pizza', 0], ['Tacos', 1], ['Curry', 2]]);
    });

    it('CONTROL-C7FEC424A74D an option\'s bin removes that option, and is not offered when only two are left', async () => {
      await startPoll();
      expect(allByName(form(screen()), t('voting.removeOption'))).toEqual([]);
      await click(byName(form(screen()), t('voting.addOption'), 'button'));
      enter((tree) => optionLabel(tree, 3), 'Curry');
      const bins = allByName(form(screen()), t('voting.removeOption'), 'button');
      expect(bins).toHaveLength(3);
      expect(bins[1].props.type).toBe('button');

      await click(bins[1]); // the middle one: Tacos

      expect(optionLabels(screen())).toEqual(['Pizza', 'Curry']);
      expect(allByName(form(screen()), t('voting.removeOption'))).toEqual([]);
      await create();
      expect(db.table('family_poll_options').map((row) => row.label)).toEqual(['Pizza', 'Curry']);
    });

    it('CONTROL-784F62068293 an option\'s cost field is saved in cents for that option', async () => {
      await startPoll();
      const cost = inForm(screen(), 'aria-label', t('voting.optionNCost', { n: 2 }));
      expect(cost.props).toMatchObject({ type: 'number', min: '0', step: '0.01', placeholder: t('voting.cost') });
      change(cost, '45.5');
      expect(inForm(screen(), 'aria-label', t('voting.optionNCost', { n: 2 })).props.value).toBe('45.5');
      expect(inForm(screen(), 'aria-label', t('voting.optionNCost', { n: 1 })).props.value).toBe('');
      const after = await create();

      expect(db.table('family_poll_options').map((row) => [row.label, row.cost_cents])).toEqual([['Pizza', null], ['Tacos', 4550]]);
      const made = card(after, db.table('family_polls')[0].id as string);
      expect(text(nodes(made).find((node) => node.type === 'button' && text(node).startsWith('Tacos')))).toContain('$45.50');
      expect(text(nodes(made).find((node) => node.type === 'button' && text(node).startsWith('Pizza')))).not.toContain('$');
    });

    it('CONTROL-1C8A1F68032E an option\'s travel field is saved as whole minutes for that option', async () => {
      await startPoll();
      const travel = inForm(screen(), 'aria-label', t('voting.optionNTravel', { n: 1 }));
      expect(travel.props).toMatchObject({ type: 'number', min: '0', placeholder: t('voting.travelMin') });
      change(travel, '25');
      expect(inForm(screen(), 'aria-label', t('voting.optionNTravel', { n: 1 })).props.value).toBe('25');
      const after = await create();

      expect(db.table('family_poll_options').map((row) => [row.label, row.travel_minutes])).toEqual([['Pizza', 25], ['Tacos', null]]);
      const made = card(after, db.table('family_polls')[0].id as string);
      expect(text(nodes(made).find((node) => node.type === 'button' && text(node).startsWith('Pizza')))).toContain('25m');
    });

    it('CONTROL-053E71F77957 an option\'s tags field is saved as that option\'s list of tags', async () => {
      await startPoll();
      const tags = inForm(screen(), 'aria-label', t('voting.optionNTags', { n: 2 }));
      change(tags, 'vegan , outdoor seating');
      expect(inForm(screen(), 'aria-label', t('voting.optionNTags', { n: 2 })).props.value).toBe('vegan , outdoor seating');
      const after = await create();

      expect(db.table('family_poll_options').map((row) => [row.label, row.tags])).toEqual([['Pizza', []], ['Tacos', ['vegan', 'outdoor seating']]]);
      const made = card(after, db.table('family_polls')[0].id as string);
      const tacos = text(nodes(made).find((node) => node.type === 'button' && text(node).startsWith('Tacos')));
      expect(tacos).toContain('vegan');
      expect(tacos).toContain('outdoor seating');
    });
  });
});
