// components/marketplace/listing-questions.tsx — the Q&A under a marketplace
// listing (app/(app)/marketplace/item/[id]/page.tsx). A member who does not own
// the listing asks the seller a question in a textarea and sends it with "Ask";
// the owner answers each unanswered question inline (AnswerForm) with "Reply".
// Every control is driven the way a user would: type, click, submit; and the
// outcome is read from the database, the toasts and the screen.
//
// The REAL ListingQuestions, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, the locale provider
// and the UI primitives (plain host elements).
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { byName, change, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { ListingQuestions } = await import('@/components/marketplace/listing-questions');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY_ID = '0f0f0f0f-0000-4000-8000-000000000001';
const OTHER_FAMILY = '0f0f0f0f-0000-4000-8000-000000000002';
const LISTING = 'listing-1';
const NOW = '2026-10-10T15:00:00.000Z';
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'parent', is_active: true, color: null, birthday: null };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

function question(id: string, extra: Record<string, unknown> = {}) {
  return {
    id, family_id: FAMILY_ID, listing_id: LISTING, asker_member: BEN.id, question: `Question ${id}`,
    answer: null, answered_at: null, answered_by: null, created_by: 'user-2', created_at: '2026-10-01T10:00:00Z', ...extra,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] };
  h.app.familyId = FAMILY_ID;
  h.app.userId = 'user-1';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = (props: { isOwner: boolean; canAsk?: boolean }) =>
  render(h.hooks, createElement(ListingQuestions, { listingId: LISTING, ...props }));
const forms = (tree: ReturnType<typeof screen>) => nodes(tree).filter((n) => n.type === 'form');
const askBox = (tree: ReturnType<typeof screen>): Node => {
  const found = nodes(tree).filter((n) => n.type === 'textarea' && n.props.placeholder === t('listingQuestions.askTheSellerAQuestionIs'));
  expect(found).toHaveLength(1);
  return found[0];
};
const answerBoxes = (tree: ReturnType<typeof screen>) => nodes(tree).filter((n) => n.type === 'input' && n.props.placeholder === 'Answer…');
const submitEvent = { preventDefault() {}, currentTarget: {} };
async function send(formNode: Node) {
  await (formNode.props.onSubmit as (event: unknown) => unknown)(submitEvent);
  await settle();
}

describe('a buyer asks the seller a question', () => {
  it('CONTROL-7496AD199FD3 the question box takes what the buyer types, and sends exactly that question, trimmed', async () => {
    let tree = screen({ isOwner: false });
    const box = askBox(tree);
    expect(box.props.value).toBe('');
    // A field the user types into, not a FormData field: its accessible name is
    // the placeholder prompt.
    expect(box.props.placeholder).toBe('Ask the seller a question — is it still available? pickup options?');
    change(box, '  Can you deliver to Elm Street on Saturday?  ');
    tree = screen({ isOwner: false });
    expect(askBox(tree).props.value).toBe('  Can you deliver to Elm Street on Saturday?  ');
    await send(forms(tree)[0]);
    expect(db.table('marketplace_questions').map((r) => r.question)).toEqual(['Can you deliver to Elm Street on Saturday?']);
  });

  it('CONTROL-AB086F0AB7FB the ask form saves the question for this listing as this member, says it was sent, and clears the box', async () => {
    let tree = screen({ isOwner: false });
    expect(forms(tree)).toHaveLength(1);
    const ask = forms(tree)[0];
    expect(nodes(ask).some((n) => n.type === 'textarea')).toBe(true);
    change(askBox(tree), 'Is the stroller still available?');
    tree = screen({ isOwner: false });
    await send(forms(tree)[0]);

    const saved = db.table('marketplace_questions');
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      family_id: FAMILY_ID, listing_id: LISTING, asker_member: ADA.id, question: 'Is the stroller still available?', created_by: 'user-1',
    });
    expect(h.toasts.success).toEqual(['Question sent']);
    expect(h.toasts.error).toEqual([]);
    tree = screen({ isOwner: false });
    expect(askBox(tree).props.value).toBe('');
    // The sent question is on the listing: marketplace_questions is not in the
    // realtime publication, so nothing but the component's own re-read shows it.
    expect(has(tree, 'Is the stroller still available?')).toBe(true);
    expect(text(tree)).toContain('Questions (1)');
    expect(has(tree, 'Awaiting the seller’s reply…')).toBe(true);
    expect(has(tree, 'No questions yet')).toBe(false);
  });

  it('CONTROL-AB086F0AB7FB a failed ask shows the database error and keeps what the buyer typed', async () => {
    faultOn = (table, calls) => (table === 'marketplace_questions' && calls.some((c) => c.method === 'insert') ? fail : null);
    let tree = screen({ isOwner: false });
    change(askBox(tree), 'Would you take 40?');
    tree = screen({ isOwner: false });
    await send(forms(tree)[0]);
    expect(db.table('marketplace_questions')).toHaveLength(0);
    expect(h.toasts.error).toEqual([failed]);
    expect(h.toasts.success).toEqual([]);
    tree = screen({ isOwner: false });
    expect(askBox(tree).props.value).toBe('Would you take 40?');
    expect(byName(tree, 'Ask', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-84854FB47B63 the Ask button is the form\'s submit, named Ask, off for a blank question and while sending', async () => {
    let tree = screen({ isOwner: false });
    const button = byName(tree, 'Ask', 'button');
    expect(button.props.type).toBe('submit');
    expect(nodes(forms(tree)[0])).toContain(button);
    expect(button.props.disabled).toBe(true);

    change(askBox(tree), '   ');
    tree = screen({ isOwner: false });
    expect(byName(tree, 'Ask', 'button').props.disabled).toBe(true);
    // A blank question submitted anyway (Enter) writes nothing.
    await send(forms(tree)[0]);
    expect(db.table('marketplace_questions')).toHaveLength(0);

    change(askBox(tree), 'Does it fold flat?');
    tree = screen({ isOwner: false });
    expect(byName(tree, 'Ask', 'button').props.disabled).toBe(false);

    // Pressed: off while the insert is in flight, back on (box cleared) after.
    const pending = (forms(tree)[0].props.onSubmit as (event: unknown) => Promise<void>)(submitEvent);
    tree = screen({ isOwner: false });
    expect(byName(tree, 'Ask', 'button').props.disabled).toBe(true);
    await pending;
    await settle();
    expect(db.table('marketplace_questions').map((r) => r.question)).toEqual(['Does it fold flat?']);
    tree = screen({ isOwner: false });
    expect(byName(tree, 'Ask', 'button').props.disabled).toBe(true);
    expect(askBox(tree).props.value).toBe('');
  });

  it('the ask box is not offered to the owner, to a guest, or to someone who is not a member', () => {
    expect(forms(screen({ isOwner: true }))).toHaveLength(0);
    resetHookSlots(h.hooks);
    expect(forms(screen({ isOwner: false, canAsk: false }))).toHaveLength(0);
    resetHookSlots(h.hooks);
    h.app.selfMember = null;
    const tree = screen({ isOwner: false });
    expect(forms(tree)).toHaveLength(0);
    expect(has(tree, 'No questions yet. Be the first to ask.')).toBe(true);
  });
});

describe('the seller answers inline', () => {
  it('CONTROL-F505139534DA an unanswered question gets an answer box for the owner only; a buyer sees it is awaiting the seller, and an answer is shown', () => {
    db.seed('marketplace_questions', [
      question('q-open', { created_at: '2026-10-02T10:00:00Z' }),
      question('q-done', { answer: 'Yes, still here.', answered_by: ADA.id, answered_at: '2026-10-03T10:00:00Z' }),
    ]);
    const owner = screen({ isOwner: true });
    expect(text(owner)).toContain('Questions (2)');
    expect(answerBoxes(owner)).toHaveLength(1);
    expect(forms(owner)).toHaveLength(1);
    expect(byName(owner, 'Reply', 'button')).toBeTruthy();
    expect(has(owner, 'Yes, still here.')).toBe(true);
    expect(has(owner, 'Awaiting the seller’s reply…')).toBe(false);

    resetHookSlots(h.hooks);
    h.rows = {};
    h.app.selfMember = BEN;
    const buyer = screen({ isOwner: false });
    expect(answerBoxes(buyer)).toHaveLength(0);
    expect(has(buyer, 'Awaiting the seller’s reply…')).toBe(true);
    expect(has(buyer, 'Yes, still here.')).toBe(true);
  });

  it('CONTROL-C487BAFD2AFE each answer box keeps its own text, and the typed answer is the one saved', async () => {
    db.seed('marketplace_questions', [
      question('q-1', { question: 'Is it available?', created_at: '2026-10-02T10:00:00Z' }),
      question('q-2', { question: 'Pickup only?', created_at: '2026-10-01T10:00:00Z' }),
    ]);
    let tree = screen({ isOwner: true });
    expect(answerBoxes(tree)).toHaveLength(2);
    expect(answerBoxes(tree).map((b) => b.props.value)).toEqual(['', '']);
    // Newest first: the first box answers "Is it available?".
    change(answerBoxes(tree)[1], '  Pickup or delivery, your choice  ');
    tree = screen({ isOwner: true });
    expect(answerBoxes(tree).map((b) => b.props.value)).toEqual(['', '  Pickup or delivery, your choice  ']);
    await send(forms(tree)[1]);
    const rows = db.table('marketplace_questions');
    expect(rows.find((r) => r.id === 'q-2')?.answer).toBe('Pickup or delivery, your choice');
    expect(rows.find((r) => r.id === 'q-1')?.answer).toBeNull();
  });

  it('CONTROL-8D99060B8DAD the answer form saves the answer, who answered and when, and says it was posted', async () => {
    db.seed('marketplace_questions', [question('q-1')]);
    let tree = screen({ isOwner: true });
    change(answerBoxes(tree)[0], 'Yes, until Sunday.');
    tree = screen({ isOwner: true });
    await send(forms(tree)[0]);
    expect(db.table('marketplace_questions')[0]).toMatchObject({
      answer: 'Yes, until Sunday.', answered_by: ADA.id, answered_at: NOW,
    });
    expect(h.toasts.success).toEqual(['Answer posted']);
    expect(h.toasts.error).toEqual([]);
    // The posted answer replaces the answer box on the seller's screen.
    tree = screen({ isOwner: true });
    expect(has(tree, 'Yes, until Sunday.')).toBe(true);
    expect(answerBoxes(tree)).toHaveLength(0);
    expect(forms(tree)).toHaveLength(0);
  });

  it('CONTROL-8D99060B8DAD an answer the database refused, or that touched no row, is reported as not saved', async () => {
    db.seed('marketplace_questions', [question('q-1')]);
    faultOn = (table, calls) => (table === 'marketplace_questions' && calls.some((c) => c.method === 'update') ? fail : null);
    let tree = screen({ isOwner: true });
    change(answerBoxes(tree)[0], 'Yes.');
    tree = screen({ isOwner: true });
    await send(forms(tree)[0]);
    expect(h.toasts.error).toEqual([failed]);
    expect(db.table('marketplace_questions')[0].answer).toBeNull();

    // Zero rows back (RLS, or a row of another household): not "posted".
    faultOn = null;
    db.table('marketplace_questions')[0].family_id = OTHER_FAMILY;
    await send(forms(screen({ isOwner: true }))[0]);
    expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
    expect(h.toasts.success).toEqual([]);
    expect(db.table('marketplace_questions')[0].answer).toBeNull();
  });

  it('CONTROL-A84F93903620 the Reply button is the answer form\'s submit, off for a blank answer and while saving', async () => {
    db.seed('marketplace_questions', [question('q-1')]);
    let tree = screen({ isOwner: true });
    const reply = byName(tree, 'Reply', 'button');
    expect(reply.props.type).toBe('submit');
    expect(nodes(forms(tree)[0])).toContain(reply);
    expect(reply.props.disabled).toBe(true);
    change(answerBoxes(tree)[0], '  ');
    tree = screen({ isOwner: true });
    expect(byName(tree, 'Reply', 'button').props.disabled).toBe(true);
    await send(forms(tree)[0]);
    expect(db.table('marketplace_questions')[0].answer).toBeNull();

    change(answerBoxes(tree)[0], 'Sure.');
    tree = screen({ isOwner: true });
    expect(byName(tree, 'Reply', 'button').props.disabled).toBe(false);
    const pending = (forms(tree)[0].props.onSubmit as (event: unknown) => Promise<void>)(submitEvent);
    tree = screen({ isOwner: true });
    expect(byName(tree, 'Reply', 'button').props.disabled).toBe(true);
    await pending;
    await settle();
    expect(db.table('marketplace_questions')[0].answer).toBe('Sure.');
  });

  it('a failed read says so and its retry reads again', async () => {
    h.readErrors.marketplace_questions = 'network down';
    const tree = screen({ isOwner: true });
    expect(has(tree, 'Could not load questions. Refresh and try again.')).toBe(true);
    expect(has(tree, 'No questions yet')).toBe(false);
    db.seed('marketplace_questions', [question('q-1', { question: 'Still for sale?' })]);
    const retry = byName(tree, 'Try again', 'button');
    await (retry.props.onClick as () => unknown)();
    await settle();
    expect(h.refreshes).toEqual(['marketplace_questions']);
    expect(has(screen({ isOwner: true }), 'Still for sale?')).toBe(true);
  });
});
