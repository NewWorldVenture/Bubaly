// components/modules/autopilot-module.tsx — Family Autopilot ("Mission
// Control"). On open it POSTs a scan, then lists the family's
// autopilot_suggestions in sections: recorded executions, previously approved,
// suggested next steps (confidence >= 70) and heads up (below 70). Each card
// offers one action (save a reminder, trust a policy, or a link to the page
// that handles it) and a Dismiss. A failed resolution is shown on the card,
// with a link to a reminder that was saved and a Refresh where the card changed.
//
// The REAL AutopilotModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, the two server actions, the scan route
// (fetch), app context, toast, the locale provider, the UI primitives and the
// "Why this?" affordance (which calls its own server action).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY, HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ resolve: vi.fn(), policy: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/ai/why-this', () => ({ WhyThis: () => null }));
vi.mock('@/app/(app)/dashboard/autopilot/actions', () => ({ resolveAutopilotSuggestionAction: actions.resolve }));
vi.mock('@/app/(app)/dashboard/trust/actions', () => ({ acceptPolicySuggestionAction: actions.policy }));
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

const { AutopilotModule } = await import('@/components/modules/autopilot-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const USER = '0f0f0f0f-0000-4000-8000-0000000000aa';
const fail = { code: 'XX000', message: 'database unavailable' };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
let fetchMock: ReturnType<typeof vi.fn>;

type Row = Record<string, unknown>;
let seq = 0;
function suggestion(over: Row): Row {
  seq += 1;
  return {
    id: `0f0f0f0f-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    family_id: FAMILY, kind: 'appointment', title: `Card ${seq}`, detail: null,
    confidence: 80, urgency: 2, status: 'open', action_type: 'create_reminder', action_label: 'Remind me',
    source_kind: null, source_id: null, member_id: null, payload: {}, dedupe_key: null, expires_at: null,
    created_at: '2026-10-10T08:00:00Z', updated_at: `2026-10-10T08:00:${String(seq % 60).padStart(2, '0')}Z`,
    ...over,
  };
}
const stored = (id: unknown) => db.table('autopilot_suggestions').find((row) => row.id === id)!;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const scanReply = (status: number, body: Row) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
  h.app.members = [ADA];
  h.app.selfMember = ADA;
  Object.assign(h.app, { role: 'parent', userId: USER, familyId: FAMILY });
  fetchMock = vi.fn(async () => scanReply(200, { autoExecuted: 0 }));
  vi.stubGlobal('fetch', fetchMock);
  // The server actions, as the service answers them: the row moves on.
  actions.resolve.mockReset().mockImplementation(async (input: { suggestionId: string; action: 'reminder' | 'dismiss' }) => {
    const row = stored(input.suggestionId);
    if (input.action === 'dismiss') { row.status = 'dismissed'; return { ok: true, status: 'dismissed' }; }
    row.status = 'executed';
    return { ok: true, status: 'executed', reminderId: 'reminder-1' };
  });
  actions.policy.mockReset().mockImplementation(async ({ suggestionId }: { suggestionId: string }) => {
    stored(suggestionId).status = 'approved';
    return { ok: true };
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(AutopilotModule));
/** Open the screen and let the scan it starts on open land. */
async function opened(): Promise<ReactNode> {
  screen();
  await settle();
  return screen();
}
/** The h2 section a card sits under, by the section title. */
function section(tree: ReactNode, title: string): Node {
  const heading = nodes(tree).find((node) => node.type === 'h2' && text(node).trim() === title);
  if (!heading) throw new Error(`no section ${title}`);
  const wrapper = nodes(tree).find((node) => node.type === 'div' && Array.isArray(node.props.children)
    && (node.props.children as unknown[]).includes(heading));
  if (!wrapper) throw new Error(`section ${title} has no wrapper`);
  return wrapper;
}
/** A card: the bordered box holding this title. */
function card(tree: ReactNode, title: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'div' && String(node.props.className ?? '').includes('rounded-xl border px-4 py-3')
    && text(node).includes(title));
  if (found.length !== 1) throw new Error(`expected one card ${title}, found ${found.length}`);
  return found[0];
}
const headings = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h2').map((node) => text(node).trim());

describe('Family Autopilot', () => {
  it('CONTROL-06BD2F45B257 a failed read shows the error with a Try again that re-reads the suggestions', async () => {
    db.seed('autopilot_suggestions', [suggestion({ title: 'Dentist for Ben' })]);
    faultOn = (table, calls) => (table === 'autopilot_suggestions' && calls.some((c) => c.method === 'select') ? fail : null);
    // The scan on open succeeds, and its re-read of the list fails.
    let tree: ReactNode = await opened();
    const alert = nodes(tree).find((node) => node.props.role === 'alert');
    expect(alert).toBeDefined();
    expect(text(alert)).toContain('database unavailable');
    expect(has(tree, 'Dentist for Ben')).toBe(false);

    faultOn = null;
    const retry = byName(tree, 'Try again', 'button');
    const before = h.refreshes.length;
    await click(retry);
    expect(h.refreshes.length).toBe(before + 1);
    tree = screen();
    expect(nodes(tree).some((node) => node.props.role === 'alert')).toBe(false);
    expect(has(card(tree, 'Dentist for Ben'), t('autopilotResolution.saveReminder'))).toBe(true);
  });

  it('CONTROL-27EC2D78F9BE the Re-scan button posts a scan, spins while it runs, and shows what the scan recorded', async () => {
    let tree: ReactNode = await opened();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(has(tree, t('autopilot.allClear'))).toBe(true);
    const rescan = allByName(tree, t('autopilotResolution.rescan'), 'button');
    expect(rescan).toHaveLength(1);
    expect(rescan[0].props.disabled).toBe(false);

    const scan = deferred<ReturnType<typeof scanReply>>();
    fetchMock.mockImplementationOnce(() => scan.promise);
    const running = (rescan[0].props.onClick as () => Promise<void>)();
    tree = screen();
    const spinning = byName(tree, t('autopilotResolution.rescan'), 'button');
    expect(spinning.props['data-loading']).toBe(true);
    expect(spinning.props.disabled).toBe(true);
    expect(fetchMock).toHaveBeenLastCalledWith('/api/autopilot/scan', { method: 'POST' });

    // The scan executed one card on the server; the screen re-reads it.
    db.seed('autopilot_suggestions', [suggestion({ title: 'Renew passport', status: 'auto_executed', confidence: 95 })]);
    scan.resolve(scanReply(200, { autoExecuted: 1 }));
    await running;
    await settle();
    tree = screen();
    expect(byName(tree, t('autopilotResolution.rescan'), 'button').props.disabled).toBe(false);
    expect(h.toasts.success).toEqual([t('autopilotResolution.scanRecorded', { count: 1 })]);
    expect(text(section(tree, t('autopilotResolution.recordedExecutions')))).toContain('Renew passport');
    expect(has(tree, t('autopilot.probabilityTheDayRunsSmoothly'))).toBe(true);
  });

  it('CONTROL-27EC2D78F9BE a refused Re-scan says the scan did not run instead of a forecast', async () => {
    let tree: ReactNode = await opened();
    fetchMock.mockResolvedValueOnce(scanReply(403, { error: 'Autopilot is not on this plan' }));
    await click(byName(tree, t('autopilotResolution.rescan'), 'button'));
    tree = screen();
    const message = describeDbError(new Error('Autopilot is not on this plan'), t('autopilotModule.scanFailed'));
    expect(h.toasts.error).toEqual([message]);
    expect(has(tree, t('autopilotModule.noForecastScanDidNotRun'))).toBe(true);
    expect(has(tree, t('autopilot.probabilityTheDayRunsSmoothly'))).toBe(false);
    expect(text(nodes(tree).find((node) => node.props.role === 'alert'))).toContain(t('autopilotModule.nothingCheckedYet'));
  });

  it('CONTROL-7F1CD624FDC0 the all-clear Scan again button runs another scan and shows what it found', async () => {
    let tree: ReactNode = await opened();
    expect(has(tree, t('autopilotModule.autopilotScannedYourFamilyAnd'))).toBe(true);
    const again = byName(tree, t('autopilot.scanAgain'), 'button');
    expect(again.props.disabled).toBe(false);

    const scan = deferred<ReturnType<typeof scanReply>>();
    fetchMock.mockImplementationOnce(() => scan.promise);
    const running = (again.props.onClick as () => Promise<void>)();
    tree = screen();
    expect(byName(tree, t('autopilot.scanAgain'), 'button').props['data-loading']).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    db.seed('autopilot_suggestions', [suggestion({ title: 'Pick up the cake', urgency: 3 })]);
    scan.resolve(scanReply(200, { autoExecuted: 0 }));
    await running;
    await settle();
    tree = screen();
    expect(has(tree, t('autopilot.allClear'))).toBe(false);
    expect(text(section(tree, t('autopilotResolution.nextSteps')))).toContain('Pick up the cake');
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-D5A487D8095B a previously approved card links to its reminders and can be dismissed from the screen', async () => {
    const approved = suggestion({ title: 'Book the plumber', status: 'approved' });
    db.seed('autopilot_suggestions', [approved]);
    let tree: ReactNode = await opened();
    const approvedSection = section(tree, t('autopilotResolution.previouslyApproved'));
    expect(text(approvedSection)).toContain(t('autopilotResolution.completionUnknown'));
    const row = card(approvedSection, 'Book the plumber');
    const link = byName(row, t('autopilotResolution.openReminders'), 'a');
    expect(link.props.href).toBe('/dashboard/reminders');
    expect(allByName(row, t('autopilotResolution.saveReminder'))).toHaveLength(0);

    await click(byName(row, t('autopilot.dismiss'), 'button'));
    expect(actions.resolve).toHaveBeenCalledWith({
      suggestionId: approved.id, updatedAt: approved.updated_at, action: 'dismiss',
      expectedFamilyId: FAMILY, expectedUserId: USER,
    });
    tree = screen();
    expect(h.toasts.success).toEqual([t('autopilotResolution.dismissed')]);
    expect(has(tree, 'Book the plumber')).toBe(false);
    expect(headings(tree)).not.toContain(t('autopilotResolution.previouslyApproved'));
  });

  it('CONTROL-C12F7302BF52 a suggested next step saves its reminder and moves to recorded executions', async () => {
    const next = suggestion({ title: 'Renew car insurance reminder', confidence: 82, kind: 'document' });
    db.seed('autopilot_suggestions', [next]);
    let tree: ReactNode = await opened();
    const row = card(section(tree, t('autopilotResolution.nextSteps')), 'Renew car insurance reminder');
    await click(byName(row, t('autopilotResolution.saveReminder'), 'button'));
    expect(actions.resolve).toHaveBeenCalledWith({
      suggestionId: next.id, updatedAt: next.updated_at, action: 'reminder',
      expectedFamilyId: FAMILY, expectedUserId: USER,
    });
    expect(actions.policy).not.toHaveBeenCalled();
    tree = screen();
    expect(h.toasts.success).toEqual([t('autopilotResolution.reminderSaved')]);
    expect(headings(tree)).not.toContain(t('autopilotResolution.nextSteps'));
    expect(text(section(tree, t('autopilotResolution.recordedExecutions')))).toContain('Renew car insurance reminder');
  });

  it('CONTROL-FCEC346D97AB a heads-up policy card is trusted through the manager-checked action and moves to previously approved', async () => {
    const policy = suggestion({ title: 'Let Bubaly reorder groceries', kind: 'policy', confidence: 55, action_type: 'create_policy' });
    db.seed('autopilot_suggestions', [policy]);
    let tree: ReactNode = await opened();
    const row = card(section(tree, t('autopilot.headsUp')), 'Let Bubaly reorder groceries');
    await click(byName(row, t('autopilotModule.trustBubalyWithThis'), 'button'));
    expect(actions.policy).toHaveBeenCalledWith({ suggestionId: policy.id });
    expect(actions.resolve).not.toHaveBeenCalled();
    tree = screen();
    expect(h.toasts.success).toEqual([t('autopilotModule.policyAccepted')]);
    expect(headings(tree)).not.toContain(t('autopilot.headsUp'));
    const nowApproved = card(section(tree, t('autopilotResolution.previouslyApproved')), 'Let Bubaly reorder groceries');
    expect(byName(nowApproved, t('autopilotResolution.openTrust'), 'a').props.href).toBe('/dashboard/trust');
  });

  it('CONTROL-FCEC346D97AB a refused policy shows the server reason and leaves the card where it was', async () => {
    const policy = suggestion({ title: 'Let Bubaly pay the sitter', kind: 'policy', confidence: 40, action_type: 'create_policy' });
    db.seed('autopilot_suggestions', [policy]);
    actions.policy.mockResolvedValueOnce({ ok: false, error: 'Only a parent or adult can do that.' });
    let tree: ReactNode = await opened();
    await click(byName(card(tree, 'Let Bubaly pay the sitter'), t('autopilotModule.trustBubalyWithThis'), 'button'));
    tree = screen();
    expect(h.toasts.error).toEqual(['Only a parent or adult can do that.']);
    expect(h.toasts.success).toEqual([]);
    expect(byName(card(section(tree, t('autopilot.headsUp')), 'Let Bubaly pay the sitter'), t('autopilotModule.trustBubalyWithThis'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-5BD53F45329C a card the screen cannot complete links to the page that handles it, and says opening it does not complete it', async () => {
    db.seed('autopilot_suggestions', [
      suggestion({ title: 'Nudge Ben about the bins', kind: 'chore', action_type: 'nudge' }),
      suggestion({ title: 'Plan a party', kind: 'birthday', action_type: 'plan_celebration', confidence: 50 }),
      suggestion({ title: 'Something odd', kind: 'other', action_type: 'mystery' }),
    ]);
    const tree = await opened();
    const chores = card(tree, 'Nudge Ben about the bins');
    const link = byName(chores, t('autopilotResolution.openChores'), 'a');
    expect(link.props.href).toBe('/dashboard/chores');
    expect(text(chores)).toContain(t('autopilotResolution.reviewDoesNotComplete'));
    expect(nodes(chores).filter((node) => node.type === 'button').map((node) => node.props['aria-label'])).toEqual([t('autopilot.dismiss')]);
    // A different action type lands on a different page.
    expect(byName(card(tree, 'Plan a party'), t('autopilotResolution.openCelebrations'), 'a').props.href).toBe('/dashboard/celebrations');
    // No mapped page: a plain note, no link and no action button.
    const odd = card(tree, 'Something odd');
    expect(nodes(odd).filter((node) => node.type === 'a')).toHaveLength(0);
    expect(text(odd)).toContain(t('autopilotResolution.noDirectAction'));
  });

  it('CONTROL-AA59074A84C7 the Save reminder button is disabled while it saves, shows an unconfirmed save on the card, and relabels to retry a pending status', async () => {
    const next = suggestion({ title: 'Call the vet', confidence: 75 });
    db.seed('autopilot_suggestions', [next]);
    let tree: ReactNode = await opened();
    const save = byName(card(tree, 'Call the vet'), t('autopilotResolution.saveReminder'), 'button');
    expect(save.props.disabled).toBe(false);

    // In flight: disabled, as is the card's Dismiss; a second click does nothing.
    const reply = deferred<unknown>();
    actions.resolve.mockImplementationOnce(() => reply.promise);
    const first = (save.props.onClick as () => Promise<void>)();
    tree = screen();
    const row = card(tree, 'Call the vet');
    expect(byName(row, t('autopilotResolution.saveReminder'), 'button').props.disabled).toBe(true);
    expect(byName(row, t('autopilot.dismiss'), 'button').props.disabled).toBe(true);

    // The action could not be confirmed: the card says so and the button is back.
    reply.resolve(Promise.reject(new Error('network down')));
    await first;
    await settle();
    tree = screen();
    expect(text(nodes(card(tree, 'Call the vet')).find((node) => node.props.role === 'status'))).toContain(t('autopilotResolution.unavailable'));
    expect(actions.resolve).toHaveBeenCalledTimes(1);

    // Saved, status not stamped: the button offers to retry the status update.
    actions.resolve.mockResolvedValueOnce({ ok: false, code: 'resolutionPending', saved: true, reminderId: 'reminder-9' });
    await click(byName(card(tree, 'Call the vet'), t('autopilotResolution.saveReminder'), 'button'));
    tree = screen();
    const retry = byName(card(tree, 'Call the vet'), t('autopilotResolution.retryStatus'), 'button');
    expect(retry.props.disabled).toBe(false);
    expect(text(card(tree, 'Call the vet'))).toContain(t('autopilotResolution.resolutionPending'));
    await click(retry);
    expect(actions.resolve).toHaveBeenCalledTimes(3);
    expect(actions.resolve).toHaveBeenLastCalledWith(expect.objectContaining({ suggestionId: next.id, action: 'reminder' }));
    tree = screen();
    expect(text(section(tree, t('autopilotResolution.recordedExecutions')))).toContain('Call the vet');
  });

  it('CONTROL-AA59074A84C7 the Save reminder button is disabled once the server says the card changed under a saved reminder', async () => {
    db.seed('autopilot_suggestions', [suggestion({ title: 'Water the plants' })]);
    actions.resolve.mockResolvedValueOnce({ ok: false, code: 'sourceChanged', saved: true, reminderId: 'reminder-3' });
    let tree: ReactNode = await opened();
    await click(byName(card(tree, 'Water the plants'), t('autopilotResolution.saveReminder'), 'button'));
    tree = screen();
    expect(byName(card(tree, 'Water the plants'), t('autopilotResolution.saveReminder'), 'button').props.disabled).toBe(true);
  });

  it('CONTROL-9C08DAF75566 the named Dismiss button dismisses that card only and takes it off the screen', async () => {
    const keep = suggestion({ title: 'Keep this one', confidence: 60 });
    const drop = suggestion({ title: 'Drop this one', confidence: 60 });
    db.seed('autopilot_suggestions', [keep, drop]);
    let tree: ReactNode = await opened();
    const row = card(section(tree, t('autopilot.headsUp')), 'Drop this one');
    const dismiss = byName(row, t('autopilot.dismiss'), 'button');
    expect(dismiss.props['aria-label']).toBe('Dismiss');
    expect(dismiss.props.disabled).toBe(false);
    await click(dismiss);
    expect(actions.resolve).toHaveBeenCalledTimes(1);
    expect(actions.resolve).toHaveBeenCalledWith(expect.objectContaining({ suggestionId: drop.id, action: 'dismiss', updatedAt: drop.updated_at }));
    expect(stored(keep.id).status).toBe('open');
    tree = screen();
    expect(has(tree, 'Drop this one')).toBe(false);
    expect(has(tree, 'Keep this one')).toBe(true);
    expect(h.toasts.success).toEqual([t('autopilotResolution.dismissed')]);
  });

  it('CONTROL-9C08DAF75566 a refused Dismiss keeps the card and says why on it', async () => {
    db.seed('autopilot_suggestions', [suggestion({ title: 'Stale card' })]);
    actions.resolve.mockResolvedValueOnce({ ok: false, code: 'notFound' });
    let tree: ReactNode = await opened();
    await click(byName(card(tree, 'Stale card'), t('autopilot.dismiss'), 'button'));
    tree = screen();
    const status = nodes(card(tree, 'Stale card')).find((node) => node.props.role === 'status');
    expect(text(status)).toContain(t('autopilotResolution.notFound'));
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-47B75A3C542E a reminder saved under a changed card is linked from the card to the reminders page', async () => {
    db.seed('autopilot_suggestions', [suggestion({ title: 'School form' })]);
    actions.resolve.mockResolvedValueOnce({ ok: false, code: 'sourceChanged', saved: true, reminderId: 'reminder-4' });
    let tree: ReactNode = await opened();
    expect(allByName(card(tree, 'School form'), t('autopilotResolution.openReminders'))).toHaveLength(0);
    await click(byName(card(tree, 'School form'), t('autopilotResolution.saveReminder'), 'button'));
    tree = screen();
    const status = nodes(card(tree, 'School form')).find((node) => node.props.role === 'status')!;
    expect(text(status)).toContain(t('autopilotResolution.sourceChanged'));
    const link = byName(status, t('autopilotResolution.openReminders'), 'a');
    expect(link.props.href).toBe('/dashboard/reminders');
  });

  it('CONTROL-8C88578F89DD Refresh suggestion re-reads the card and clears the changed notice', async () => {
    const changed = suggestion({ title: 'Old wording' });
    db.seed('autopilot_suggestions', [changed]);
    actions.resolve.mockResolvedValueOnce({ ok: false, code: 'changed' });
    let tree: ReactNode = await opened();
    await click(byName(card(tree, 'Old wording'), t('autopilotResolution.saveReminder'), 'button'));
    tree = screen();
    const status = nodes(card(tree, 'Old wording')).find((node) => node.props.role === 'status')!;
    expect(text(status)).toContain(t('autopilotResolution.changed'));
    expect(allByName(status, t('autopilotResolution.openReminders'))).toHaveLength(0);
    const refresh = byName(status, t('autopilotResolution.refresh'), 'button');
    expect(refresh.props.type).toBe('button');

    // The card changed on the server; Refresh shows the new one, without the notice.
    stored(changed.id).title = 'New wording';
    const before = h.refreshes.length;
    await click(refresh);
    expect(h.refreshes.length).toBe(before + 1);
    tree = screen();
    expect(has(tree, 'Old wording')).toBe(false);
    const row = card(tree, 'New wording');
    expect(nodes(row).some((node) => node.props.role === 'status')).toBe(false);
    expect(byName(row, t('autopilotResolution.saveReminder'), 'button').props.disabled).toBe(false);
  });
});
