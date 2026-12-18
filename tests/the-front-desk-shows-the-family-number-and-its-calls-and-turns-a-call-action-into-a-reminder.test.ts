// components/modules/front-desk-module.tsx — the AI Front Desk. It shows the
// family's real number (live, requested, or none) with links to manage it, the
// voice calls the Contact Center filed, links to the outbound concierge and the
// Paperwork Inbox, and — behind a Show/Hide toggle — the frozen, hand-typed call
// log: searchable, filterable by tab, each row opening a detail panel whose
// action items turn into family reminders with one tap.
//
// The REAL FrontDeskModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, the locale provider,
// next/link, the UI primitives (plain host elements) and the reminder server
// action.
import { createElement } from 'react';
import { Loader2 } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const remind = vi.hoisted(() => ({ action: null as unknown as import('vitest').Mock }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/app/(app)/dashboard/reminders/actions', async () => {
  const { vi: v } = await import('vitest');
  remind.action = v.fn();
  return { createReminderAction: (...args: unknown[]) => remind.action(...args) };
});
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

const { FrontDeskModule } = await import('@/components/modules/front-desk-module');
type Props = Parameters<typeof FrontDeskModule>[0];

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY_ID = h.app.familyId;

const call = (id: string, extra: Record<string, unknown>) => ({
  id, family_id: FAMILY_ID, contact_id: null, caller_name: null, caller_number: null, direction: 'inbound',
  status: 'screened', classification: 'unknown', priority: 'normal', transcript: null, ai_summary: null,
  action_items: [], voicemail_url: null, duration_secs: null, is_read: true,
  received_at: '2026-10-10T10:00:00Z', created_by: null, created_at: '2026-10-10T10:00:00Z', updated_at: '2026-10-10T10:00:00Z',
  ...extra,
});

// Each tab lands on a different set: Important = A (classified) + D (high
// priority); Voicemail = A; Screened = B; Blocked = C.
const CALL_A = call('call-a', {
  caller_name: 'Dr. Patel office', caller_number: '+15550100001', status: 'voicemail', classification: 'important',
  priority: 'urgent', ai_summary: 'Reschedule the checkup', is_read: false, duration_secs: 75,
  action_items: ['Call back about the checkup', 'Bring the insurance card'], received_at: '2026-10-10T14:00:00Z',
});
const CALL_B = call('call-b', {
  caller_name: 'School office', caller_number: '+15550100002', status: 'screened', classification: 'known',
  ai_summary: 'Field trip next week', action_items: ['Sign the field trip form'], received_at: '2026-10-10T13:00:00Z',
});
const CALL_C = call('call-c', {
  caller_number: '+15550100003', status: 'blocked', classification: 'spam', contact_id: 'contact-1',
  received_at: '2026-10-10T12:00:00Z',
});
const CALL_D = call('call-d', {
  caller_name: 'Plumber', caller_number: '+15550100004', status: 'answered', classification: 'unknown', priority: 'high',
  ai_summary: 'Quote for the leak', action_items: ['Approve the plumbing quote'], received_at: '2026-10-10T11:00:00Z',
});
const GRANDMA = {
  id: 'contact-1', family_id: FAMILY_ID, name: 'Grandma Rose', relationship: 'family', category: 'family', phone: '+15550100003',
  phone_alt: null, email: null, address: null, notes: null, photo_url: null, is_emergency: false, birthday_month: null,
  birthday_day: null, tags: [], linked_member_id: null, specialty: null, organization: null, created_by: null,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
};

const LIVE = { phone_number: '+15550009999', provisioning_status: 'active', ai_concierge_enabled: true };
const VOICE = [{
  id: 'voice-1', from_addr: '+15550107777', body: 'Hello', ai_summary: 'The dentist confirmed Tuesday', ai_intent: 'appointment',
  ai_handled: true, status: 'new', occurred_at: '2026-10-10T14:30:00Z',
}];

let db: ReturnType<typeof createInMemorySupabase>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  db.seed('call_logs', [CALL_A, CALL_B, CALL_C, CALL_D]);
  db.seed('family_contacts', [GRANDMA]);
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  remind.action.mockReset();
  remind.action.mockResolvedValue({ ok: true, id: 'reminder-1' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const defaults: Props = {
  channel: LIVE, familyEmail: 'rivera@bubaly.com', voice: VOICE,
  counts: { calls: 1, filed: 1, urgent: 0 }, unavailable: { channel: false, voice: false },
};
const screen = (props: Partial<Props> = {}) => render(h.hooks, createElement(FrontDeskModule, { ...defaults, ...props }));
type Tree = ReturnType<typeof screen>;

const historyToggle = (tree: ReturnType<typeof screen>) =>
  byName(tree, new RegExp(`^${t('frontDesk.earlierCallLog')}`), 'button');
const searchBox = (tree: ReturnType<typeof screen>) =>
  nodes(tree).find((n) => n.type === 'input' && n.props.placeholder === t('frontDesk.searchCallsNumbersSummaries')) as Node;
/** The call rows of the frozen log, in order. */
const rows = (tree: ReturnType<typeof screen>) =>
  nodes(tree).filter((n) => n.type === 'button' && String(n.props.className).includes('group w-full'));
const row = (tree: ReturnType<typeof screen>, caller: string) => {
  const found = rows(tree).find((n) => text(n).startsWith(caller));
  if (!found) throw new Error(`no row for ${caller}`);
  return found;
};
/** The caller line of one call row. */
const callerOf = (n: Node) => text(nodes(n).find((m) => m.type === 'span' && String(m.props.className).startsWith('truncate text-sm')) as Node);
const panel = (tree: ReturnType<typeof screen>) =>
  nodes(tree).find((n) => n.type === 'div' && String(n.props.className).startsWith('fixed inset-0 z-50'));
const sidebar = (tree: ReturnType<typeof screen>) =>
  nodes(tree).find((n) => n.type === 'div' && String(n.props.className).startsWith('module-sidebar'));
/** The Remind/Added button beside one action item in the open detail panel. */
const itemButton = (tree: ReturnType<typeof screen>, item: string) => {
  const holder = nodes(panel(tree)).find((n) => n.type === 'div'
    && String(n.props.className).includes('bg-amber-500/10 border') && text(n).startsWith(item));
  if (!holder) throw new Error(`no action item ${item}`);
  return nodes(holder).find((n) => n.type === 'button') as Node;
};

async function openHistory() {
  const tree = screen();
  await click(historyToggle(tree));
  return screen();
}

describe('the Front Desk header and links', () => {
  it('CONTROL-1901DA0E53DA the header link "Manage number & address" goes to the Contact Center', () => {
    const tree = screen();
    const link = byName(tree, t('frontDesk.manageNumberAndAddress'), 'a');
    expect(link.props.href).toBe('/dashboard/contact-center');
    // It sits in the page header, beside the page title.
    const header = nodes(tree).find((n) => n.type === 'header') as Node;
    expect(nodes(header)).toContain(link);
    expect(has(header, t('frontDesk.aiFrontDesk'))).toBe(true);
  });

  it('CONTROL-7F715D958AD5 the number card says what is true of the number and its Manage link goes to the Contact Center', () => {
    // Live: the number itself, styled green.
    let tree = screen();
    expect(has(tree, t('frontDesk.theFamilyNumberIsAnswering'))).toBe(true);
    expect(has(tree, '+15550009999')).toBe(true);
    expect(has(tree, 'rivera@bubaly.com')).toBe(true);
    let manage = byName(tree, t('frontDesk.manage'), 'a');
    expect(manage.props.href).toBe('/dashboard/contact-center');
    expect(String(manage.props.className)).toContain('text-green-400');

    // Live, but the concierge is off: the card says so.
    tree = screen({ channel: { ...LIVE, ai_concierge_enabled: false } });
    expect(has(tree, `+15550009999 · ${t('frontDesk.conciergeOff')}`)).toBe(true);

    // Requested, not yet live: amber, and no number claimed.
    tree = screen({ channel: { phone_number: null, provisioning_status: 'pending', ai_concierge_enabled: true } });
    expect(has(tree, t('frontDesk.noFamilyNumberYet'))).toBe(true);
    expect(has(tree, t('frontDesk.aNumberHasBeenRequested'))).toBe(true);
    manage = byName(tree, t('frontDesk.manage'), 'a');
    expect(manage.props.href).toBe('/dashboard/contact-center');
    expect(String(manage.props.className)).toContain('text-amber-400');

    // None at all.
    tree = screen({ channel: null, familyEmail: null });
    expect(has(tree, t('frontDesk.setOneUpInTheContactCenter'))).toBe(true);
    expect(has(tree, 'rivera@bubaly.com')).toBe(false);

    // A failed read says it failed rather than "no number", and offers no Manage card.
    tree = screen({ unavailable: { channel: true, voice: false } });
    expect(has(tree, t('frontDesk.theFrontDeskSettingsCouldNot'))).toBe(true);
    expect(has(tree, t('frontDesk.noFamilyNumberYet'))).toBe(false);
    expect(allByName(tree, t('frontDesk.manage'), 'a')).toHaveLength(0);
  });

  it('CONTROL-A488E20E90F4 "See the whole household inbox" sits under the filed calls and goes to the Inbox', () => {
    const tree = screen();
    expect(has(tree, 'The dentist confirmed Tuesday')).toBe(true);
    expect(has(tree, t('frontDesk.filedWithBubaly'))).toBe(true);
    const link = byName(tree, t('frontDesk.seeTheWholeHouseholdInbox'), 'a');
    expect(link.props.href).toBe('/dashboard/inbox');
    // Still offered when the voice read failed, beside the failure notice.
    const failed = screen({ unavailable: { channel: false, voice: true } });
    expect(has(failed, t('frontDesk.theVoiceInboxCouldNotBe'))).toBe(true);
    expect(byName(failed, t('frontDesk.seeTheWholeHouseholdInbox'), 'a').props.href).toBe('/dashboard/inbox');
  });

  it('CONTROL-4EE8927031AC the outbound card "Get a call plan from Bubaly" goes to the concierge calls', () => {
    const tree = screen();
    const link = byName(tree, new RegExp(`^${t('frontDesk.haveBubalyMakeACallFor')}`), 'a');
    expect(link.props.href).toBe('/dashboard/concierge-calls');
    expect(text(link)).toContain(t('frontDesk.bookRescheduleConfirmOrChaseThe'));
  });

  it('CONTROL-B213FEB8A9B5 the Paperwork Inbox card goes to the paperwork page', () => {
    const tree = screen();
    const link = byName(tree, new RegExp(`^${t('frontDesk.paperworkInboxBubalyReadsItFor')}`), 'a');
    expect(link.props.href).toBe('/dashboard/paperwork');
    expect(text(link)).toContain(t('frontDesk.slipsFormsFlyersAndBillsWhat'));
  });
});

describe('the earlier call log', () => {
  it('CONTROL-CC76E51629B7 the Earlier call log button shows the frozen log and hides it again', async () => {
    let tree = screen();
    const toggle = historyToggle(tree);
    expect(toggle.props.type).toBe('button');
    expect(text(toggle)).toContain(t('frontDesk.show'));
    expect(rows(tree)).toHaveLength(0);
    expect(searchBox(tree)).toBeUndefined();

    await click(toggle);
    tree = screen();
    expect(text(historyToggle(tree))).toContain(t('frontDesk.hide'));
    expect(rows(tree).map(callerOf)).toEqual(['Dr. Patel office', 'School office', '+15550100003', 'Plumber']);
    expect(searchBox(tree)).toBeDefined();

    await click(historyToggle(tree));
    tree = screen();
    expect(text(historyToggle(tree))).toContain(t('frontDesk.show'));
    expect(rows(tree)).toHaveLength(0);
  });

  it('CONTROL-2ABCAADB94FE a failed read of the log shows its error, and Try again re-reads it into the list', async () => {
    h.readErrors.call_logs = 'database unavailable';
    let tree: Tree = await openHistory();
    const alert = nodes(tree).find((n) => n.props.role === 'alert') as Node;
    expect(text(alert)).toContain('database unavailable');
    expect(rows(tree)).toHaveLength(0);
    // The live half is not taken down with it.
    expect(has(tree, 'The dentist confirmed Tuesday')).toBe(true);

    await click(byName(alert, 'Try again', 'button'));
    expect(h.refreshes).toEqual(['call_logs']);
    tree = screen();
    expect(nodes(tree).some((n) => n.props.role === 'alert')).toBe(false);
    expect(rows(tree)).toHaveLength(4);
    // The re-read joins the contact: the blocked call now shows its name.
    expect(text(row(tree, 'Grandma Rose'))).toContain('+15550100003');
  });

  it('CONTROL-942F1766944F typing in the search box narrows the log by caller, number or summary', async () => {
    let tree: Tree = await openHistory();
    const box = searchBox(tree);
    expect(box.props.inputMode).toBe('search');
    expect(box.props.value).toBe('');

    change(box, 'plumb');
    tree = screen();
    expect(searchBox(tree).props.value).toBe('plumb');
    expect(rows(tree).map(callerOf)).toEqual(['Plumber']);

    change(searchBox(tree), '+15550100003');
    tree = screen();
    expect(rows(tree)).toHaveLength(1);
    expect(rows(tree).map(callerOf)).toEqual(['+15550100003']);

    change(searchBox(tree), 'FIELD TRIP');
    tree = screen();
    expect(rows(tree)).toHaveLength(1);
    expect(rows(tree).map(callerOf)).toEqual(['School office']);

    change(searchBox(tree), 'nobody called this');
    tree = screen();
    expect(rows(tree)).toHaveLength(0);
    expect(has(tree, t('frontDesk.noCallsHere'))).toBe(true);
  });

  it('CONTROL-6F03D8092B77 the Clear search button empties the box and brings every call back', async () => {
    let tree: Tree = await openHistory();
    expect(allByName(tree, t('a11y.clearSearch'), 'button')).toHaveLength(0);
    change(searchBox(tree), 'plumb');
    tree = screen();
    expect(rows(tree)).toHaveLength(1);

    const clear = byName(tree, t('a11y.clearSearch'), 'button');
    await click(clear);
    tree = screen();
    expect(searchBox(tree).props.value).toBe('');
    expect(rows(tree)).toHaveLength(4);
    expect(allByName(tree, t('a11y.clearSearch'), 'button')).toHaveLength(0);
  });

  it('CONTROL-90A5FA797200 each filter tab shows only its calls and marks itself active', async () => {
    let tree: Tree = await openHistory();
    const expectTab = async (key: string, expected: string[]) => {
      await click(byName(tree, t(key), 'button'));
      tree = screen();
      expect(rows(tree).map(callerOf)).toEqual(expected);
      expect(String(byName(tree, t(key), 'button').props.className)).toContain('tab-item-active');
    };
    expect(rows(tree).map(callerOf)).toEqual(['Dr. Patel office', 'School office', '+15550100003', 'Plumber']);
    await expectTab('frontDesk.important', ['Dr. Patel office', 'Plumber']);
    expect(String(byName(tree, t('frontDesk.all'), 'button').props.className)).toContain('tab-item-inactive');
    await expectTab('frontDesk.voicemail', ['Dr. Patel office']);
    await expectTab('frontDesk.screened', ['School office']);
    await expectTab('frontDesk.blocked', ['+15550100003']);
    await expectTab('frontDesk.all', ['Dr. Patel office', 'School office', '+15550100003', 'Plumber']);
  });

  it('CONTROL-9914894B612C a call row opens that call in the detail panel and marks the row selected', async () => {
    let tree: Tree = await openHistory();
    expect(panel(tree)).toBeUndefined();
    expect(sidebar(tree)).toBeDefined();

    await click(row(tree, 'Dr. Patel office'));
    tree = screen();
    const detail = panel(tree) as Node;
    expect(detail).toBeDefined();
    expect(text(detail)).toContain('Reschedule the checkup');
    expect(text(detail)).toContain('Call back about the checkup');
    expect(text(detail)).toContain('1:15');
    expect(String(row(tree, 'Dr. Patel office').props.className)).toContain('bg-brand/5');
    expect(String(row(tree, 'Plumber').props.className)).not.toContain('bg-brand/5');
    expect(sidebar(tree)).toBeUndefined();

    // Another row switches the panel to that call.
    await click(row(tree, 'Plumber'));
    tree = screen();
    expect(text(panel(tree))).toContain('Quote for the leak');
    expect(text(panel(tree))).not.toContain('Reschedule the checkup');
    expect(String(row(tree, 'Plumber').props.className)).toContain('bg-brand/5');
    // Opening a call writes nothing back to the frozen log.
    expect(h.calls.filter((c) => c.calls.some((m) => ['update', 'insert', 'delete', 'upsert'].includes(m)))).toEqual([]);
  });

  it('CONTROL-92F3FEDF6C96 the detail panel holds the selected call and its onClose removes it, bringing the sidebar back', async () => {
    let tree: Tree = await openHistory();
    await click(row(tree, 'School office'));
    tree = screen();
    const detail = panel(tree) as Node;
    expect(text(detail)).toContain('Field trip next week');
    // CallDetail's onClose is wired straight to its back button's onClick.
    const onClose = byName(detail, t('frontDesk.back'), 'button').props.onClick as () => void;
    onClose();
    tree = screen();
    expect(panel(tree)).toBeUndefined();
    expect(sidebar(tree)).toBeDefined();
    expect(text(sidebar(tree))).toContain(t('frontDesk.byClassification'));
    expect(rows(tree)).toHaveLength(4);
  });

  it('CONTROL-2F44DFF31DD6 the Back button is named and closes the detail panel', async () => {
    let tree: Tree = await openHistory();
    await click(row(tree, 'Plumber'));
    tree = screen();
    const back = byName(panel(tree) as Node, t('frontDesk.back'), 'button');
    expect(back.props['aria-label']).toBe('Back');
    await click(back);
    tree = screen();
    expect(panel(tree)).toBeUndefined();
    expect(String(row(tree, 'Plumber').props.className)).not.toContain('bg-brand/5');
  });
});

describe('turning a call action item into a reminder', () => {
  async function openCall(caller: string) {
    let tree: Tree = await openHistory();
    await click(row(tree, caller));
    tree = screen();
    return tree;
  }

  it('CONTROL-2C7CEB567A30 Remind saves that item as a reminder and the button turns to Added', async () => {
    let tree: Tree = await openCall('Dr. Patel office');
    const button = itemButton(tree, 'Bring the insurance card');
    expect(text(button).trim()).toBe(t('frontDesk.remind'));
    expect(button.props.disabled).toBe(false);

    await click(button);
    expect(remind.action).toHaveBeenCalledTimes(1);
    expect(remind.action).toHaveBeenCalledWith({
      title: 'Bring the insurance card',
      notes: t('frontDesk.fromCallWith', { caller: 'Dr. Patel office' }),
      kind: 'task',
      priority: 'high',
      aiSuggested: true,
      submissionId: expect.any(String),
    });
    expect(h.toasts.success).toEqual([t('frontDeskModule.addedToReminders')]);

    tree = screen();
    const added = itemButton(tree, 'Bring the insurance card');
    expect(text(added).trim()).toBe(t('frontDesk.added'));
    expect(added.props.disabled).toBe(true);
    // The other item is still offered.
    const other = itemButton(tree, 'Call back about the checkup');
    expect(text(other).trim()).toBe(t('frontDesk.remind'));
    expect(other.props.disabled).toBe(false);
  });

  it('CONTROL-2C7CEB567A30 a call that is not urgent makes a medium reminder', async () => {
    const tree = await openCall('Plumber');
    await click(itemButton(tree, 'Approve the plumbing quote'));
    expect(remind.action).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Approve the plumbing quote', priority: 'medium', notes: t('frontDesk.fromCallWith', { caller: 'Plumber' }),
    }));
  });

  it('CONTROL-2C7CEB567A30 while a reminder is saving every Remind button is disabled and the tapped one spins', async () => {
    let tree: Tree = await openCall('Dr. Patel office');
    let resolve!: (value: unknown) => void;
    remind.action.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    const running = (itemButton(tree, 'Call back about the checkup').props.onClick as () => Promise<void>)();
    tree = screen();
    const busy = itemButton(tree, 'Call back about the checkup');
    expect(busy.props.disabled).toBe(true);
    expect(nodes(busy).some((n) => n.type === Loader2)).toBe(true);
    expect(text(busy).trim()).toBe('');
    expect(itemButton(tree, 'Bring the insurance card').props.disabled).toBe(true);

    resolve({ ok: true, id: 'reminder-2' });
    await running;
    tree = screen();
    expect(text(itemButton(tree, 'Call back about the checkup')).trim()).toBe(t('frontDesk.added'));
    expect(itemButton(tree, 'Bring the insurance card').props.disabled).toBe(false);
  });

  it('CONTROL-2C7CEB567A30 a refused reminder shows the error, keeps Remind, and a retry sends the same submission id', async () => {
    let tree: Tree = await openCall('Dr. Patel office');
    remind.action.mockResolvedValueOnce({ ok: false, error: 'You cannot add reminders.' });
    await click(itemButton(tree, 'Call back about the checkup'));
    expect(h.toasts.error).toEqual(['You cannot add reminders.']);
    expect(h.toasts.success).toEqual([]);
    tree = screen();
    const again = itemButton(tree, 'Call back about the checkup');
    expect(text(again).trim()).toBe(t('frontDesk.remind'));
    expect(again.props.disabled).toBe(false);

    await click(again);
    expect(remind.action).toHaveBeenCalledTimes(2);
    const [first, second] = remind.action.mock.calls.map((c) => (c[0] as { submissionId: string }).submissionId);
    expect(second).toBe(first);
    tree = screen();
    expect(text(itemButton(tree, 'Call back about the checkup')).trim()).toBe(t('frontDesk.added'));
  });

  it('CONTROL-2C7CEB567A30 an item added on one call does not show as Added on the next call opened', async () => {
    let tree: Tree = await openCall('Dr. Patel office');
    await click(itemButton(tree, 'Call back about the checkup'));
    tree = screen();
    expect(text(itemButton(tree, 'Call back about the checkup')).trim()).toBe(t('frontDesk.added'));

    // On a wide screen the list stays beside the panel: open the next call from it.
    await click(row(tree, 'School office'));
    tree = screen();
    const next = itemButton(tree, 'Sign the field trip form');
    expect(text(next).trim()).toBe(t('frontDesk.remind'));
    expect(next.props.disabled).toBe(false);
    await click(next);
    expect(remind.action).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Sign the field trip form' }));
    tree = screen();
    expect(text(itemButton(tree, 'Sign the field trip form')).trim()).toBe(t('frontDesk.added'));

    // And going back to the first call still shows what was added there.
    await click(row(tree, 'Dr. Patel office'));
    tree = screen();
    expect(text(itemButton(tree, 'Call back about the checkup')).trim()).toBe(t('frontDesk.added'));
    expect(text(itemButton(tree, 'Bring the insurance card')).trim()).toBe(t('frontDesk.remind'));
  });

  it('CONTROL-2C7CEB567A30 a reminder from a call with no name or number is noted as from an unknown caller, in the reader\'s language', async () => {
    db.seed('call_logs', [call('call-e', { action_items: ['Return the call'], received_at: '2026-10-10T09:00:00Z' })]);
    const tree = await openCall(t('frontDesk.unknownCaller'));
    await click(itemButton(tree, 'Return the call'));
    expect(remind.action).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Return the call', notes: t('frontDesk.fromCallWith', { caller: t('frontDesk.unknownCaller') }),
    }));
  });
});
