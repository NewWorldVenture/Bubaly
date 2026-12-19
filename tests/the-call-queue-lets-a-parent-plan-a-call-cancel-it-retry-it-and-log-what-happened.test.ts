// components/modules/concierge-calls-module.tsx — the outbound call queue. A
// parent writes a request (who to call, what for), Bubaly writes the call plan,
// and the row then carries what is known about the call: a parent can cancel
// it, put it back in the queue, or log what happened once they made the call.
//
// The REAL ConciergeCallsModule, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the four server actions (a stand-in
// server that applies the same role check, validation and status filters to an
// InMemorySupabase), the browser Supabase client, toast, confirm, the locale provider
// and two UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { buildCallBrief, NO_PROVIDER_OUTCOME, type CallTaskKind } from '@/lib/concierge-calls/brief';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  requestCallAction: vi.fn(), cancelCallAction: vi.fn(), requeueCallAction: vi.fn(), logCallOutcomeAction: vi.fn(),
}));
/** Every question the module put to the person before acting. */
const asked = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string; cancelLabel?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness's confirm answers `h.confirmAnswer`; this one also keeps the question.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: (typeof asked)[number]) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/dashboard/concierge-calls/actions', () => server);

const { ConciergeCallsModule } = await import('@/components/modules/concierge-calls-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY_ID = h.app.familyId;
const NOT_FOUND = t('actions.requestNotFound');
const PARENTS_ONLY = t('actions.onlyParentsGuardiansCanManage');

type Row = Record<string, unknown> & { id: string; callee_name: string };
type Result = { ok: true; data?: { id: string } } | { ok: false; error: string };
type RequestInput = {
  taskKind: string; calleeName: string; calleePhone?: string; calleeCategory?: string; goal: string;
  details?: { memberName?: string; preferredTimes?: string; referenceNumber?: string; notes?: string };
};

function call(id: string, status: string, calleeName: string, taskKind: CallTaskKind, goal: string, more: Record<string, unknown> = {}): Row {
  return {
    id, family_id: FAMILY_ID, status, callee_name: calleeName, callee_phone: null, callee_category: 'other',
    task_kind: taskKind, goal, provider_ref: null, outcome: null, transcript_summary: null,
    brief: buildCallBrief({ taskKind, calleeName, goal }), created_at: '2026-10-01T08:00:00Z', ...more,
  };
}
// One row per state the queue can show.
const DRAFT = call('call-draft', 'draft', 'Bright Smiles Dental', 'book', 'Book a cleaning for Emma', { created_at: '2026-10-07T08:00:00Z' });
const QUEUED = call('call-queued', 'queued', 'Oak Street School', 'inquire', 'Ask about the bus route', { callee_phone: '+1 555 010 0001', created_at: '2026-10-06T08:00:00Z' });
const PARKED = call('call-parked', 'action_needed', 'City Water', 'follow_up', 'Chase the refund', { outcome: NO_PROVIDER_OUTCOME, created_at: '2026-10-05T08:00:00Z' });
const NEEDS_YOU = call('call-needs-you', 'action_needed', 'Luigi Trattoria', 'reschedule', 'Move dinner to Friday', { provider_ref: 'CA123', outcome: 'They asked for a card number.', created_at: '2026-10-04T08:00:00Z' });
const FAILED = call('call-failed', 'failed', 'Town Hall', 'confirm', 'Confirm the permit slot', { created_at: '2026-10-03T08:00:00Z' });
const LOGGED = call('call-logged', 'completed', 'Fix-It Plumbing', 'book', 'Book a boiler service', { outcome: 'Booked for Tuesday at 9.', created_at: '2026-10-02T08:00:00Z' });
const CANCELLED = call('call-cancelled', 'cancelled', 'Corner Bookshop', 'other', 'Hold the atlas', { created_at: '2026-10-01T08:00:00Z' });
const EVERY_STATE = [DRAFT, QUEUED, PARKED, NEEDS_YOU, FAILED, LOGGED, CANCELLED];

let db: ReturnType<typeof createInMemorySupabase>;
let role: 'parent' | 'child';
/** The viewer's role in the family, as the page read it and handed it to the module. */
let viewerRole: string;
let initial: Row[];

/** What the page read on the server and handed the module. */
function seed(rows: Row[]) {
  db.seed('concierge_calls', rows.map((row) => ({ ...row })));
  initial = rows.map((row) => ({ ...row }));
}
const stored = (id: string) => db.table('concierge_calls').find((row) => row.id === id);

/** The server actions' own rules (app/(app)/dashboard/concierge-calls/actions.ts), over the in-memory database. */
async function serverUpdate(id: string, patch: Record<string, unknown>, from: string[]): Promise<Result> {
  if (role !== 'parent') return { ok: false, error: PARENTS_ONLY };
  const { data } = await db.from('concierge_calls').update(patch).eq('id', id).eq('family_id', FAMILY_ID).in('status', from).select('id');
  return (data as unknown[] | null)?.length ? { ok: true } : { ok: false, error: NOT_FOUND };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true;
  asked.length = 0;
  role = 'parent';
  viewerRole = 'parent';
  initial = [];
  server.requestCallAction.mockReset().mockImplementation(async (input: RequestInput): Promise<Result> => {
    if (role !== 'parent') return { ok: false, error: t('actions.onlyParentsGuardiansCanRequest') };
    const calleeName = input.calleeName.trim();
    const goal = input.goal.trim();
    const taskKind = input.taskKind as CallTaskKind;
    const row = {
      id: 'call-new', family_id: FAMILY_ID, status: input.calleePhone?.trim() ? 'queued' : 'draft',
      callee_name: calleeName, callee_phone: input.calleePhone?.trim() || null, callee_category: input.calleeCategory ?? 'other',
      task_kind: taskKind, goal, provider_ref: null, outcome: null, transcript_summary: null,
      brief: buildCallBrief({ taskKind, calleeName, goal, details: input.details }),
    };
    await db.from('concierge_calls').insert(row);
    return { ok: true, data: { id: row.id } };
  });
  server.cancelCallAction.mockReset().mockImplementation((id: string) => serverUpdate(id, { status: 'cancelled' }, ['draft', 'queued', 'action_needed']));
  server.requeueCallAction.mockReset().mockImplementation((id: string) => serverUpdate(id, { status: 'queued' }, ['draft', 'failed', 'action_needed']));
  server.logCallOutcomeAction.mockReset().mockImplementation((id: string, outcome: string) =>
    serverUpdate(id, { status: 'completed', outcome: outcome.trim(), completed_at: new Date().toISOString() }, ['draft', 'queued', 'failed', 'action_needed']));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(ConciergeCallsModule, { familyId: FAMILY_ID, role: viewerRole, initialCalls: initial as never }));

/** A call's card in the list. */
function card(tree: ReactNode, row: Row): Node {
  const found = nodes(tree).find((node) => node.type === 'div' && node.key === row.id);
  if (!found) throw new Error(`no card for ${row.callee_name}`);
  return found;
}
const cardIds = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'div' && typeof node.key === 'string' && node.key.startsWith('call-')).map((node) => node.key);
/** The button that is the card's header: the whole summary line is the control. */
function summary(tree: ReactNode, row: Row): Node {
  const button = nodes(card(tree, row)).find((node) => node.type === 'button');
  if (!button) throw new Error(`no summary button for ${row.callee_name}`);
  return button;
}
async function expandCard(row: Row): Promise<Node> {
  await click(summary(screen(), row));
  return card(screen(), row);
}

const labelText = (label: Node) => text(nodes(label.props.children as ReactNode).find((node) => node.type === 'span')).replace(/\s+/g, ' ').trim();
/** The control a <label> wraps, found by the words the user reads beside it. */
function field(tree: ReactNode, label: string, type: 'input' | 'select' | 'textarea'): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && labelText(node) === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === type);
  if (!control) throw new Error(`field ${label} holds no ${type}`);
  return control;
}
const labels = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'label').map(labelText);
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]);
const composerOpen = (tree: ReactNode) => labels(tree).includes('Who to call *');

const WHO = 'Harbour Vets';
const GOAL = 'Book the annual check-up';
/** Type the two required fields, then one more, and press Save the call plan. */
async function saveWith(label: string, type: 'input' | 'select' | 'textarea', value: string): Promise<void> {
  change(field(screen(), 'Who to call *', 'input'), WHO);
  change(field(screen(), 'Goal *', 'textarea'), GOAL);
  change(field(screen(), label, type), value);
  expect(field(screen(), label, type).props.value).toBe(value);
  await click(byName(screen(), 'Save the call plan', 'button'));
}
const BLANK_REQUEST = {
  taskKind: 'book', calleeName: WHO, calleePhone: undefined, calleeCategory: 'medical', goal: GOAL,
  details: { memberName: undefined, preferredTimes: undefined, referenceNumber: undefined, notes: undefined },
};
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
};

describe('the call queue', () => {
  describe('the composer', () => {
    it('CONTROL-9C84470C4BA1 the header’s Request a call button opens the composer and, pressed again, closes it', async () => {
      seed([QUEUED]);
      const closed = screen();
      expect(composerOpen(closed)).toBe(false);
      const opener = byName(closed, 'Request a call', 'button');
      expect(opener.props.type).toBe('button');

      await click(opener);
      const open = screen();
      expect(composerOpen(open)).toBe(true);
      expect(labels(open)).toEqual([
        'What to do', 'Type of place', 'Who to call *', 'Phone (optional)', 'For whom', 'Goal *', 'Preferred times', 'Reference #', 'Anything else',
      ]);

      await click(byName(open, 'Request a call', 'button'));
      expect(composerOpen(screen())).toBe(false);
      expect(server.requestCallAction).not.toHaveBeenCalled();
    });

    it('opens by itself for a family with no calls yet, and shows the empty message once it is closed', async () => {
      seed([]);
      const first = screen();
      expect(composerOpen(first)).toBe(true);
      expect(has(first, t('conciergeCallsModule.noCallRequestsYetAdd'))).toBe(false);

      await click(byName(first, 'Request a call', 'button'));
      const closed = screen();
      expect(composerOpen(closed)).toBe(false);
      expect(has(closed, 'No call requests yet — add one and Bubaly writes the call plan.')).toBe(true);
    });

    it('CONTROL-9813855FEAC9 the composer’s Close button (the X) closes it without saving anything', async () => {
      seed([]);
      const open = screen();
      change(field(open, 'Who to call *', 'input'), WHO);
      const close = byName(open, 'Close', 'button');
      expect(close.props['aria-label']).toBe('Close');

      await click(close);
      expect(composerOpen(screen())).toBe(false);
      expect(server.requestCallAction).not.toHaveBeenCalled();
      expect(db.table('concierge_calls')).toEqual([]);
    });

    it('CONTROL-20AFA9430859 the composer’s Cancel button closes it without saving, and is disabled while a save is running', async () => {
      seed([]);
      const open = screen();
      const cancel = byName(open, 'Cancel', 'button');
      expect(cancel.props.disabled).toBe(false);

      // While the request is on its way, Cancel cannot pull the form out from under it.
      const gate = deferred<Result>();
      server.requestCallAction.mockImplementationOnce(() => gate.promise);
      change(field(open, 'Who to call *', 'input'), WHO);
      change(field(screen(), 'Goal *', 'textarea'), GOAL);
      const saving = (byName(screen(), 'Save the call plan', 'button').props.onClick as () => void)();
      expect(byName(screen(), 'Cancel', 'button').props.disabled).toBe(true);
      gate.resolve({ ok: false, error: 'The server said no.' });
      await saving;
      await settle();

      const after = screen();
      expect(byName(after, 'Cancel', 'button').props.disabled).toBe(false);
      await click(byName(after, 'Cancel', 'button'));
      expect(composerOpen(screen())).toBe(false);
      expect(db.table('concierge_calls')).toEqual([]);
      expect(h.toasts.success).toEqual([]);
    });

    it('CONTROL-52987A4E082B CONTROL-46E710473E60 What to do offers the seven kinds of call and sends the one picked', async () => {
      seed([]);
      const select = field(screen(), 'What to do', 'select');
      expect(select.props.value).toBe('book');
      expect(options(select)).toEqual([
        ['book', 'Book an appointment'], ['reschedule', 'Reschedule'], ['cancel', 'Cancel'], ['confirm', 'Confirm'],
        ['inquire', 'Ask a question'], ['follow_up', 'Follow up'], ['other', 'Other'],
      ]);

      await saveWith('What to do', 'select', 'follow_up');
      expect(server.requestCallAction.mock.calls).toStrictEqual([[{ ...BLANK_REQUEST, taskKind: 'follow_up' }]]);
      expect(stored('call-new')).toMatchObject({ task_kind: 'follow_up' });
    });

    it('CONTROL-9DE477C5354C CONTROL-99F035F7682D Type of place offers the nine kinds of place and sends the one picked', async () => {
      seed([]);
      const select = field(screen(), 'Type of place', 'select');
      expect(select.props.value).toBe('medical');
      expect(options(select)).toEqual([
        ['medical', 'Medical'], ['dental', 'Dental'], ['school', 'School'], ['restaurant', 'Restaurant'], ['service', 'Service'],
        ['utility', 'Utility'], ['retail', 'Retail'], ['government', 'Government'], ['other', 'Other'],
      ]);

      await saveWith('Type of place', 'select', 'government');
      expect(server.requestCallAction.mock.calls).toStrictEqual([[{ ...BLANK_REQUEST, calleeCategory: 'government' }]]);
      expect(stored('call-new')).toMatchObject({ callee_category: 'government' });
    });

    it('CONTROL-B714DD9FE122 CONTROL-73E7EAB36DC6 Who to call is required: the name typed is the name sent, and one letter is not enough to save', async () => {
      seed([]);
      const input = field(screen(), 'Who to call *', 'input');
      expect(input.props.value).toBe('');
      expect(input.props.placeholder).toBe('Bright Smiles Dental');
      change(field(screen(), 'Goal *', 'textarea'), GOAL);

      change(input, 'H');
      expect(byName(screen(), 'Save the call plan', 'button').props.disabled).toBe(true);
      change(field(screen(), 'Who to call *', 'input'), ' H ');
      expect(byName(screen(), 'Save the call plan', 'button').props.disabled).toBe(true);

      change(field(screen(), 'Who to call *', 'input'), 'Northside Clinic');
      expect(field(screen(), 'Who to call *', 'input').props.value).toBe('Northside Clinic');
      await click(byName(screen(), 'Save the call plan', 'button'));
      expect(server.requestCallAction.mock.calls).toStrictEqual([[{ ...BLANK_REQUEST, calleeName: 'Northside Clinic' }]]);
      expect(stored('call-new')).toMatchObject({ callee_name: 'Northside Clinic', status: 'draft' });
    });

    it('CONTROL-A864BF895B07 CONTROL-4DC1DFC22138 Phone is optional: a number typed is sent and queues the call, and it asks for a telephone keypad', async () => {
      seed([]);
      const input = field(screen(), 'Phone (optional)', 'input');
      expect(input.props.value).toBe('');
      expect(input.props.inputMode).toBe('tel');

      await saveWith('Phone (optional)', 'input', '+44 20 7946 0018');
      expect(server.requestCallAction.mock.calls).toStrictEqual([[{ ...BLANK_REQUEST, calleePhone: '+44 20 7946 0018' }]]);
      expect(stored('call-new')).toMatchObject({ callee_phone: '+44 20 7946 0018', status: 'queued' });
    });

    it('CONTROL-818D225E1462 CONTROL-1C7E39681EA5 For whom sends the family member the call is about', async () => {
      seed([]);
      expect(field(screen(), 'For whom', 'input').props.placeholder).toBe('Emma');

      await saveWith('For whom', 'input', 'Grandpa Joe');
      expect(server.requestCallAction.mock.calls).toStrictEqual([[{ ...BLANK_REQUEST, details: { ...BLANK_REQUEST.details, memberName: 'Grandpa Joe' } }]]);
      expect((stored('call-new')?.brief as { keyPoints: string[] }).keyPoints).toContain('This is regarding Grandpa Joe.');
    });

    it('CONTROL-D7207C27C7F8 CONTROL-63790188AE87 Goal is required: the words typed are the goal sent, and three letters are not enough to save', async () => {
      seed([]);
      const textarea = field(screen(), 'Goal *', 'textarea');
      expect(textarea.props.value).toBe('');
      expect(textarea.props.placeholder).toBe('Book a cleaning, ideally a weekday morning in the next two weeks.');
      change(field(screen(), 'Who to call *', 'input'), WHO);

      change(textarea, 'abc');
      expect(byName(screen(), 'Save the call plan', 'button').props.disabled).toBe(true);

      change(field(screen(), 'Goal *', 'textarea'), 'Renew the parking permit');
      expect(field(screen(), 'Goal *', 'textarea').props.value).toBe('Renew the parking permit');
      await click(byName(screen(), 'Save the call plan', 'button'));
      expect(server.requestCallAction.mock.calls).toStrictEqual([[{ ...BLANK_REQUEST, goal: 'Renew the parking permit' }]]);
      expect(stored('call-new')).toMatchObject({ goal: 'Renew the parking permit' });
    });

    it('CONTROL-2E3E9F3B4E0B CONTROL-2BBE8846828D Preferred times sends when the family would like the appointment', async () => {
      seed([]);
      expect(field(screen(), 'Preferred times', 'input').props.placeholder).toBe('Weekday mornings');

      await saveWith('Preferred times', 'input', 'Saturdays after 2pm');
      expect(server.requestCallAction.mock.calls).toStrictEqual([[{ ...BLANK_REQUEST, details: { ...BLANK_REQUEST.details, preferredTimes: 'Saturdays after 2pm' } }]]);
      expect((stored('call-new')?.brief as { keyPoints: string[] }).keyPoints).toContain('Preferred times: Saturdays after 2pm.');
    });

    it('CONTROL-2E81D49F385C CONTROL-C19B1A63D666 Reference # sends the account or booking number to quote', async () => {
      seed([]);
      expect(field(screen(), 'Reference #', 'input').props.placeholder).toBe('Account / booking #');

      await saveWith('Reference #', 'input', 'ACC-99812');
      expect(server.requestCallAction.mock.calls).toStrictEqual([[{ ...BLANK_REQUEST, details: { ...BLANK_REQUEST.details, referenceNumber: 'ACC-99812' } }]]);
      expect((stored('call-new')?.brief as { keyPoints: string[] }).keyPoints).toContain('Reference / account number: ACC-99812.');
    });

    it('CONTROL-2C3B09CE4878 CONTROL-E02A87E4EFDF Anything else sends the extra instruction for the call', async () => {
      seed([]);
      expect(field(screen(), 'Anything else', 'input').props.placeholder).toBe('Don\'t agree to anything over $150.');

      await saveWith('Anything else', 'input', 'Ask for Dr Patel only');
      expect(server.requestCallAction.mock.calls).toStrictEqual([[{ ...BLANK_REQUEST, details: { ...BLANK_REQUEST.details, notes: 'Ask for Dr Patel only' } }]]);
      expect((stored('call-new')?.brief as { keyPoints: string[] }).keyPoints).toContain('Note: Ask for Dr Patel only');
    });

    it('CONTROL-C05138354C9F Save the call plan sends the request once, is disabled while it is on its way, and shows why a refused one was not saved', async () => {
      seed([]);
      const empty = byName(screen(), 'Save the call plan', 'button');
      expect(empty.props.type).toBe('button');
      expect(empty.props.disabled).toBe(true);

      change(field(screen(), 'Who to call *', 'input'), WHO);
      change(field(screen(), 'Goal *', 'textarea'), GOAL);
      const ready = byName(screen(), 'Save the call plan', 'button');
      expect(ready.props.disabled).toBe(false);

      // On its way: a second press cannot send a second request.
      const gate = deferred<Result>();
      server.requestCallAction.mockImplementationOnce(() => gate.promise);
      const saving = (ready.props.onClick as () => void)();
      expect(byName(screen(), 'Save the call plan', 'button').props.disabled).toBe(true);
      // A child is told why; the form and what they typed stay.
      gate.resolve({ ok: false, error: 'Only parents/guardians can request concierge calls' });
      await saving;
      await settle();
      expect(h.toasts.error).toEqual(['Only parents/guardians can request concierge calls']);
      expect(h.toasts.success).toEqual([]);
      const refused = screen();
      expect(composerOpen(refused)).toBe(true);
      expect(field(refused, 'Who to call *', 'input').props.value).toBe(WHO);
      expect(byName(refused, 'Save the call plan', 'button').props.disabled).toBe(false);

      await click(byName(refused, 'Save the call plan', 'button'));
      expect(server.requestCallAction).toHaveBeenCalledTimes(2);
      expect(server.requestCallAction.mock.calls[1]).toStrictEqual([BLANK_REQUEST]);
      expect(db.table('concierge_calls')).toHaveLength(1);
    });

    it('CONTROL-1F5254DF55DE a saved plan closes the composer and says “Call plan saved.”', async () => {
      seed([QUEUED]);
      await click(byName(screen(), 'Request a call', 'button'));
      await saveWith('Phone (optional)', 'input', '+1 555 010 0042');

      expect(h.toasts.success).toEqual(['Call plan saved.']);
      expect(h.toasts.error).toEqual([]);
      expect(composerOpen(screen())).toBe(false);
      expect(stored('call-new')).toMatchObject({ callee_name: WHO, goal: GOAL, status: 'queued', family_id: FAMILY_ID });
    });
  });

  describe('a call in the list', () => {
    it('shows each call with the state its row persists, and counts them in the three tiles', () => {
      seed(EVERY_STATE);
      const tree = screen();
      expect(EVERY_STATE.map((row) => text(summary(tree, row)).replace(/\s+/g, ' ').trim())).toEqual([
        'Bright Smiles Dental DraftBook an appointment · Book a cleaning for Emma',
        'Oak Street School Queued for a callAsk a question · Ask about the bus route',
        'City Water Waiting for a person to callFollow up · Chase the refund',
        'Luigi Trattoria Needs youReschedule · Move dinner to Friday',
        'Town Hall FailedConfirm · Confirm the permit slot',
        'Fix-It Plumbing Done — logged by handBook an appointment · Book a boiler service',
        'Corner Bookshop CancelledOther · Hold the atlas',
      ]);
      const tiles = nodes(tree).filter((node) => node.type === 'div' && node.props.className === 'min-w-0').map((node) => text(node));
      expect(tiles).toEqual(['1Queued', '2Needs you', '1Completed']);
    });

    it('CONTROL-5092036B51E5 a call’s summary line opens its call plan, closes it again, and only one call is open at a time', async () => {
      seed([DRAFT, QUEUED]);
      const closed = screen();
      expect(summary(closed, DRAFT).props.type).toBe('button');
      expect(has(closed, 'Bubaly’s call plan')).toBe(false);

      const dentist = await expandCard(DRAFT);
      expect(has(dentist, 'Bubaly’s call plan')).toBe(true);
      expect(has(dentist, 'Goal: Book a cleaning for Emma')).toBe(true);
      expect(has(dentist, 'Questions to get answered')).toBe(true);
      expect(has(dentist, 'Can I get a confirmation number?')).toBe(true);
      expect(has(dentist, 'Success: The booking is done and a confirmation reference is captured.')).toBe(true);
      expect(has(card(screen(), QUEUED), 'Bubaly’s call plan')).toBe(false);

      // Opening the other call closes this one.
      const school = await expandCard(QUEUED);
      expect(has(school, 'Goal: Ask about the bus route')).toBe(true);
      expect(has(card(screen(), DRAFT), 'Bubaly’s call plan')).toBe(false);

      await click(summary(screen(), QUEUED));
      expect(has(screen(), 'Bubaly’s call plan')).toBe(false);
    });

    it('shows a logged outcome, and for a parked call says a parent places it rather than repeating the parking note as an outcome', async () => {
      seed([PARKED, LOGGED]);
      const logged = await expandCard(LOGGED);
      expect(has(logged, 'Outcome')).toBe(true);
      expect(has(logged, 'Booked for Tuesday at 9.')).toBe(true);

      const parked = await expandCard(PARKED);
      expect(has(parked, 'No phone provider connected — a parent places this call.')).toBe(true);
      expect(nodes(parked).filter((node) => node.type === 'p' && text(node) === 'Outcome')).toEqual([]);
    });

    it('CONTROL-BDC2EB52FBAC the log-what-happened box is offered only on a call still waiting to be made, and a logged outcome says “Outcome logged”', async () => {
      seed(EVERY_STATE);
      const offered: [string, boolean][] = [];
      for (const row of EVERY_STATE) offered.push([row.id, labels(await expandCard(row)).includes('Log what happened')]);
      expect(offered).toEqual([
        ['call-draft', true], ['call-queued', true], ['call-parked', true], ['call-needs-you', false], ['call-failed', true], ['call-logged', false], ['call-cancelled', false],
      ]);

      const parked = await expandCard(PARKED);
      change(field(parked, 'Log what happened', 'textarea'), 'Refund is on its way, ref 7781.');
      await click(byName(card(screen(), PARKED), 'Save outcome', 'button'));
      expect(server.logCallOutcomeAction.mock.calls).toEqual([['call-parked', 'Refund is on its way, ref 7781.']]);
      expect(h.toasts.success).toEqual(['Outcome logged']);
      expect(h.toasts.error).toEqual([]);
      expect(stored('call-parked')).toMatchObject({ status: 'completed', outcome: 'Refund is on its way, ref 7781.', completed_at: '2026-10-10T15:00:00.000Z' });
    });

    it('CONTROL-8BE35A40EF54 CONTROL-AFB728BE6C6A the Log what happened box takes what the parent types, keeps it when the save is refused and empties once it is saved', async () => {
      seed([FAILED]);
      const open = await expandCard(FAILED);
      const box = field(open, 'Log what happened', 'textarea');
      expect(box.props.value).toBe('');
      expect(box.props.placeholder).toBe('What happened on the call? Booked for Tuesday at 9, confirmation #…');

      change(box, 'Slot confirmed for the 14th.');
      expect(field(card(screen(), FAILED), 'Log what happened', 'textarea').props.value).toBe('Slot confirmed for the 14th.');

      role = 'child';
      await click(byName(card(screen(), FAILED), 'Save outcome', 'button'));
      expect(h.toasts.error).toEqual(['Only parents/guardians can manage concierge calls']);
      expect(field(card(screen(), FAILED), 'Log what happened', 'textarea').props.value).toBe('Slot confirmed for the 14th.');
      expect(stored('call-failed')).toMatchObject({ status: 'failed', outcome: null });

      role = 'parent';
      await click(byName(card(screen(), FAILED), 'Save outcome', 'button'));
      expect(server.logCallOutcomeAction.mock.calls[1]).toEqual(['call-failed', 'Slot confirmed for the 14th.']);
      expect(stored('call-failed')).toMatchObject({ status: 'completed', outcome: 'Slot confirmed for the 14th.' });
      // The box the parent typed into is empty again (or gone with the row's new state).
      expect(nodes(card(screen(), FAILED)).filter((node) => node.type === 'textarea').map((node) => node.props.value).join('')).toBe('');
    });

    it('CONTROL-C2CC074D313F Save outcome needs at least two letters, sends the outcome for that call once, and is disabled while it is on its way', async () => {
      seed([DRAFT, QUEUED]);
      const open = await expandCard(QUEUED);
      const save = byName(open, 'Save outcome', 'button');
      expect(save.props.type).toBe('button');
      expect(save.props.disabled).toBe(true);
      change(field(open, 'Log what happened', 'textarea'), ' x ');
      expect(byName(card(screen(), QUEUED), 'Save outcome', 'button').props.disabled).toBe(true);

      change(field(card(screen(), QUEUED), 'Log what happened', 'textarea'), 'Bus 12 stops at Elm Road.');
      const ready = byName(card(screen(), QUEUED), 'Save outcome', 'button');
      expect(ready.props.disabled).toBe(false);

      const gate = deferred<Result>();
      server.logCallOutcomeAction.mockImplementationOnce(() => gate.promise);
      const saving = (ready.props.onClick as () => void)();
      expect(byName(card(screen(), QUEUED), 'Save outcome', 'button').props.disabled).toBe(true);
      gate.resolve({ ok: false, error: NOT_FOUND });
      await saving;
      await settle();
      expect(h.toasts.error).toEqual(['Request not found.']);
      expect(h.toasts.success).toEqual([]);
      expect(byName(card(screen(), QUEUED), 'Save outcome', 'button').props.disabled).toBe(false);

      await click(byName(card(screen(), QUEUED), 'Save outcome', 'button'));
      expect(server.logCallOutcomeAction.mock.calls).toEqual([
        ['call-queued', 'Bus 12 stops at Elm Road.'], ['call-queued', 'Bus 12 stops at Elm Road.'],
      ]);
      expect(stored('call-queued')).toMatchObject({ status: 'completed', outcome: 'Bus 12 stops at Elm Road.' });
      expect(stored('call-draft')).toMatchObject({ status: 'draft', outcome: null });
      expect(h.toasts.success).toEqual(['Outcome logged']);
    });

    it('CONTROL-F5451B93FAEB Cancel is offered only on a call that has not been made, cancels that call, and shows why a refused one was not cancelled', async () => {
      seed(EVERY_STATE);
      const offered: [string, boolean][] = [];
      for (const row of EVERY_STATE) offered.push([row.id, allByName(await expandCard(row), 'Cancel', 'button').length === 1]);
      expect(offered).toEqual([
        ['call-draft', true], ['call-queued', true], ['call-parked', true], ['call-needs-you', true], ['call-failed', false], ['call-logged', false], ['call-cancelled', false],
      ]);

      const open = await expandCard(QUEUED);
      const cancel = byName(open, 'Cancel', 'button');
      expect(cancel.props.type).toBe('button');
      role = 'child';
      await click(cancel);
      expect(h.toasts.error).toEqual(['Only parents/guardians can manage concierge calls']);
      expect(h.toasts.success).toEqual([]);
      expect(stored('call-queued')).toMatchObject({ status: 'queued' });

      role = 'parent';
      await click(byName(card(screen(), QUEUED), 'Cancel', 'button'));
      expect(server.cancelCallAction.mock.calls).toEqual([['call-queued'], ['call-queued']]);
      expect(h.toasts.success).toEqual(['Call cancelled']);
      expect(stored('call-queued')).toMatchObject({ status: 'cancelled' });
      expect(stored('call-draft')).toMatchObject({ status: 'draft' });
    });

    it('CONTROL-E661761FEC2F Try again is offered on a failed, draft or needs-you call, puts that call back in the queue, and shows why a refused one was not', async () => {
      seed(EVERY_STATE);
      const offered: [string, boolean][] = [];
      for (const row of EVERY_STATE) offered.push([row.id, allByName(await expandCard(row), 'Try again', 'button').length === 1]);
      expect(offered).toEqual([
        ['call-draft', true], ['call-queued', false], ['call-parked', false], ['call-needs-you', true], ['call-failed', true], ['call-logged', false], ['call-cancelled', false],
      ]);

      const open = await expandCard(FAILED);
      const retry = byName(open, 'Try again', 'button');
      expect(retry.props.type).toBe('button');
      role = 'child';
      await click(retry);
      expect(h.toasts.error).toEqual(['Only parents/guardians can manage concierge calls']);
      expect(h.toasts.success).toEqual([]);
      expect(stored('call-failed')).toMatchObject({ status: 'failed' });

      role = 'parent';
      await click(byName(card(screen(), FAILED), 'Try again', 'button'));
      expect(server.requeueCallAction.mock.calls).toEqual([['call-failed'], ['call-failed']]);
      expect(h.toasts.success).toEqual(['Back in the queue']);
      expect(stored('call-failed')).toMatchObject({ status: 'queued' });
      expect(stored('call-draft')).toMatchObject({ status: 'draft' });
    });
  });

  describe('a member the server refuses every write to', () => {
    // requestCallAction, cancelCallAction, requeueCallAction and
    // logCallOutcomeAction all refuse anyone but a parent or an adult.
    const WRITES = ['Request a call', 'Save the call plan', 'Save outcome', 'Cancel', 'Try again'];
    const writeControls = (tree: ReactNode) => WRITES.flatMap((name) => allByName(tree, name, 'button'));

    for (const viewer of ['child', 'teen', 'caregiver', 'guest']) {
      it(`a ${viewer} reads the queue and each call plan, and is offered no write the server would refuse`, async () => {
        viewerRole = viewer;
        seed(EVERY_STATE);
        const tree = screen();
        expect(cardIds(tree)).toEqual(EVERY_STATE.map((row) => row.id));
        expect(composerOpen(tree)).toBe(false);
        expect(writeControls(tree)).toEqual([]);
        for (const row of EVERY_STATE) {
          const open = await expandCard(row);
          expect(has(open, 'Bubaly’s call plan')).toBe(true);
          expect(writeControls(open)).toEqual([]);
          expect(nodes(open).filter((node) => node.type === 'textarea')).toEqual([]);
        }
      });
    }

    it('a child in a family with no calls sees that there are none, with no composer and no invitation to add one', () => {
      viewerRole = 'child';
      seed([]);
      const tree = screen();
      expect(composerOpen(tree)).toBe(false);
      expect(writeControls(tree)).toEqual([]);
      expect(has(tree, t('conciergeCallsModule.noCallRequestsYetAdd'))).toBe(false);
      expect(has(tree, t('conciergeCallsModule.noCallRequestsYet'))).toBe(true);
    });

    it('an adult is offered the same writes as a parent', async () => {
      viewerRole = 'adult';
      seed([FAILED]);
      expect(allByName(screen(), 'Request a call', 'button')).toHaveLength(1);
      const open = await expandCard(FAILED);
      expect(allByName(open, 'Try again', 'button')).toHaveLength(1);
      expect(allByName(open, 'Save outcome', 'button')).toHaveLength(1);
    });
  });

  describe('the list after a write', () => {
    // concierge_calls is not in the realtime publication, so nothing but the
    // module itself can bring the list up to date after its own write.
    const pill = (row: Row) => text(summary(screen(), row));
    const tiles = () => nodes(screen()).filter((node) => node.type === 'div' && node.props.className === 'min-w-0').map((node) => text(node));

    it('a saved plan is in the list, newest first, by the time the toast says it was saved', async () => {
      seed([QUEUED]);
      await click(byName(screen(), 'Request a call', 'button'));
      await saveWith('Phone (optional)', 'input', '+1 555 010 0042');

      expect(h.toasts.success).toEqual(['Call plan saved.']);
      expect(cardIds(screen())).toEqual(['call-new', 'call-queued']);
      expect(text(nodes(screen()).find((node) => node.type === 'div' && node.key === 'call-new'))).toContain('Harbour Vets Queued for a call');
      expect(tiles()).toEqual(['2Queued', '0Needs you', '0Completed']);
    });

    it('the first plan a family saves replaces the empty state with the call', async () => {
      seed([]);
      await saveWith('For whom', 'input', 'Grandpa Joe');

      expect(cardIds(screen())).toEqual(['call-new']);
      expect(has(screen(), t('conciergeCallsModule.noCallRequestsYetAdd'))).toBe(false);
      expect(text(nodes(screen()).find((node) => node.type === 'div' && node.key === 'call-new'))).toContain('Harbour Vets Draft');
    });

    it('Cancel asks first, naming the call; declined it changes nothing, confirmed the call reads Cancelled and offers nothing more', async () => {
      seed([DRAFT, QUEUED]);
      await expandCard(QUEUED);

      h.confirmAnswer = false;
      await click(byName(card(screen(), QUEUED), 'Cancel', 'button'));
      expect(asked).toEqual([{
        title: 'Cancel the call to “Oak Street School”?', body: 'This can’t be undone.',
        confirmLabel: 'Cancel the call', cancelLabel: 'Keep the call',
      }]);
      expect(server.cancelCallAction).not.toHaveBeenCalled();
      expect(stored('call-queued')).toMatchObject({ status: 'queued' });
      expect(h.toasts).toEqual({ success: [], error: [] });
      expect(pill(QUEUED)).toContain('Queued for a call');

      h.confirmAnswer = true;
      await click(byName(card(screen(), QUEUED), 'Cancel', 'button'));
      expect(asked).toHaveLength(2);
      expect(server.cancelCallAction.mock.calls).toEqual([['call-queued']]);
      expect(h.toasts.success).toEqual(['Call cancelled']);
      expect(pill(QUEUED)).toContain('Oak Street School Cancelled');
      const cancelled = card(screen(), QUEUED);
      expect(allByName(cancelled, 'Cancel', 'button')).toEqual([]);
      expect(labels(cancelled)).toEqual([]);
      expect(tiles()).toEqual(['0Queued', '0Needs you', '0Completed']);
      expect(pill(DRAFT)).toContain('Bright Smiles Dental Draft');
    });

    it('Try again turns a failed call into a queued one on screen and stops offering Try again', async () => {
      seed([FAILED, DRAFT]);
      await expandCard(FAILED);
      await click(byName(card(screen(), FAILED), 'Try again', 'button'));

      expect(h.toasts.success).toEqual(['Back in the queue']);
      expect(pill(FAILED)).toContain('Town Hall Queued for a call');
      const queued = card(screen(), FAILED);
      expect(allByName(queued, 'Try again', 'button')).toEqual([]);
      expect(allByName(queued, 'Cancel', 'button')).toHaveLength(1);
      expect(tiles()).toEqual(['1Queued', '0Needs you', '0Completed']);
    });

    it('a logged outcome is shown on the call, which reads Done — logged by hand and no longer asks what happened', async () => {
      seed([PARKED, DRAFT]);
      const parked = await expandCard(PARKED);
      change(field(parked, 'Log what happened', 'textarea'), 'Refund is on its way, ref 7781.');
      await click(byName(card(screen(), PARKED), 'Save outcome', 'button'));

      expect(h.toasts.success).toEqual(['Outcome logged']);
      expect(pill(PARKED)).toContain('City Water Done — logged by hand');
      const logged = card(screen(), PARKED);
      expect(has(logged, 'Refund is on its way, ref 7781.')).toBe(true);
      expect(labels(logged)).toEqual([]);
      expect(allByName(logged, 'Cancel', 'button')).toEqual([]);
      expect(tiles()).toEqual(['0Queued', '0Needs you', '1Completed']);
    });

    it('keeps the list that is on screen when the re-read after a write fails', async () => {
      seed([FAILED, DRAFT]);
      await expandCard(FAILED);
      h.fault = (table, calls) => (table === 'concierge_calls' && calls.includes('select') ? { message: 'network down' } : null);
      await click(byName(card(screen(), FAILED), 'Try again', 'button'));

      expect(stored('call-failed')).toMatchObject({ status: 'queued' });
      expect(cardIds(screen())).toEqual(['call-failed', 'call-draft']);
      expect(console.error).toHaveBeenCalledWith('[concierge-calls] refresh read failed', expect.objectContaining({ message: 'network down' }));
    });
  });

  describe('a request that never reaches the server', () => {
    // A server action REJECTS when the request cannot be made at all (offline,
    // a dropped connection). The person is told, and the control works again.
    const offline = () => Promise.reject(new TypeError('Failed to fetch'));
    const NETWORK = 'Network problem — check your connection and try again.';

    it('Save the call plan says so, keeps the form and can be pressed again', async () => {
      seed([]);
      server.requestCallAction.mockImplementationOnce(offline);
      await saveWith('For whom', 'input', 'Grandpa Joe');

      expect(h.toasts).toEqual({ success: [], error: [NETWORK] });
      const after = screen();
      expect(composerOpen(after)).toBe(true);
      expect(field(after, 'For whom', 'input').props.value).toBe('Grandpa Joe');
      expect(byName(after, 'Save the call plan', 'button').props.disabled).toBe(false);
      expect(byName(after, 'Cancel', 'button').props.disabled).toBe(false);
    });

    it('Save outcome says so, keeps what was typed and can be pressed again', async () => {
      seed([FAILED]);
      const open = await expandCard(FAILED);
      change(field(open, 'Log what happened', 'textarea'), 'Slot confirmed for the 14th.');
      server.logCallOutcomeAction.mockImplementationOnce(offline);
      await click(byName(card(screen(), FAILED), 'Save outcome', 'button'));

      expect(h.toasts).toEqual({ success: [], error: [NETWORK] });
      const after = card(screen(), FAILED);
      expect(field(after, 'Log what happened', 'textarea').props.value).toBe('Slot confirmed for the 14th.');
      expect(byName(after, 'Save outcome', 'button').props.disabled).toBe(false);
    });

    it('Cancel and Try again say so and leave the call as it was', async () => {
      seed([DRAFT]);
      await expandCard(DRAFT);
      server.cancelCallAction.mockImplementationOnce(offline);
      await click(byName(card(screen(), DRAFT), 'Cancel', 'button'));
      server.requeueCallAction.mockImplementationOnce(() => Promise.reject(new Error('')));
      await click(byName(card(screen(), DRAFT), 'Try again', 'button'));

      expect(h.toasts).toEqual({ success: [], error: [NETWORK, 'Could not save that. Try again.'] });
      expect(text(summary(screen(), DRAFT))).toContain('Bright Smiles Dental Draft');
      expect(stored('call-draft')).toMatchObject({ status: 'draft' });
    });
  });

  it('lists the calls in the order the page read them', () => {
    seed([QUEUED, DRAFT]);
    expect(cardIds(screen())).toEqual(['call-queued', 'call-draft']);
  });
});
