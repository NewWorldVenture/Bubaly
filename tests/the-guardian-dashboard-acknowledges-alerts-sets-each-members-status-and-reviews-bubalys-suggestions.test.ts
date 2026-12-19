// components/guardian/guardian-dashboard.tsx — the Guardian page's client half,
// mounted by app/(app)/guardian/page.tsx. Its controls: Acknowledge on each
// unacknowledged emergency alert, a status (context) switcher per member
// profile, "Scan for tips", Apply and Skip on each pending suggestion, and the
// "View all" link to the communication history.
//
// The real GuardianDashboard, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are mocked: the four server actions, the router, the
// toast host and the locale provider (real en-US catalogue). The page is a
// server component, so a successful write shows on screen through
// router.refresh(), which re-renders the page with the new rows.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { allByName, byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const seam = vi.hoisted(() => ({
  refresh: vi.fn(),
  updateContextAction: vi.fn(),
  reviewSuggestionAction: vi.fn(),
  acknowledgeEscalationAction: vi.fn(),
  generateGuardianSuggestionsAction: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: seam.refresh }) }));
vi.mock('@/app/(app)/guardian/actions', () => ({
  updateContextAction: seam.updateContextAction,
  reviewSuggestionAction: seam.reviewSuggestionAction,
  acknowledgeEscalationAction: seam.acknowledgeEscalationAction,
  generateGuardianSuggestionsAction: seam.generateGuardianSuggestionsAction,
}));

const { GuardianDashboard } = await import('@/components/guardian/guardian-dashboard');

type Props = Parameters<typeof GuardianDashboard>[0];
const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const NOW = new Date('2026-10-20T02:00:00.000Z');

const ESCALATIONS: Props['escalations'] = [
  {
    id: 'esc-open', escalation_type: 'scam_attempt', severity: 'critical', description: 'Caller asked for a bank code',
    caller_number: '+14155550123', acknowledged_at: null, escalated_at: '2026-10-20T01:30:00.000Z', notified_member_ids: ['m-ada'],
  },
  {
    id: 'esc-done', escalation_type: 'scam_attempt', severity: 'high', description: 'Already handled alert',
    caller_number: '+14155550199', acknowledged_at: '2026-10-19T10:00:00.000Z', escalated_at: '2026-10-19T09:00:00.000Z', notified_member_ids: ['m-ada'],
  },
];

const PROFILES: Props['memberProfiles'] = [
  { id: 'p-ada', member_id: 'm-ada', current_context: 'normal', ai_persona_name: 'Ada', guardian_phone: null },
  { id: 'p-ben', member_id: 'm-ben', current_context: 'sleeping', ai_persona_name: 'Ben', guardian_phone: null },
];

const SUGGESTIONS: Props['suggestions'] = [
  { id: 's-trust', suggestion_type: 'trust_upgrade', title: 'Trust the dentist', reasoning: 'Called 4 times, always answered', proposed_trust_level: null },
  { id: 's-block', suggestion_type: 'block', title: 'Block the robocaller', reasoning: 'Seven hang-ups this week', proposed_trust_level: null },
];

function props(overrides: Partial<Props> = {}): Props {
  return {
    recentComms: [], suggestions: SUGGESTIONS, escalations: ESCALATIONS, memberProfiles: PROFILES,
    stats: { totalCalls: 3, blockedToday: 1, scamsBlocked: 1, screened: 2 }, isTwilioConfigured: true,
    ...overrides,
  };
}

const screen = (overrides: Partial<Props> = {}) => render(h.hooks, createElement(GuardianDashboard, props(overrides)));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

/** The row of context buttons under a profile's "<name>'s Status" line. */
function statusRow(tree: ReturnType<typeof screen>, name: string): Node[] {
  const heading = nodes(tree).find((node) => node.type === 'p' && text(node) === t('guardianDashboard.personaStatus', { name }));
  if (!heading) throw new Error(`no status row for ${name}`);
  // The innermost block holding both: nodes() lists ancestors before descendants.
  const block = nodes(tree).filter((node) => node.type === 'div' && nodes(node.props.children as never).includes(heading)
    && nodes(node.props.children as never).some((child) => child.type === 'button')).at(-1);
  if (!block) throw new Error(`no buttons for ${name}`);
  return nodes(block.props.children as never).filter((node) => node.type === 'button');
}

const contextButton = (row: Node[], label: string) => {
  const found = row.find((node) => text(node).endsWith(label));
  if (!found) throw new Error(`no ${label} button`);
  return found;
};

/** The Apply / Skip pair inside the card that carries `title`. */
function suggestionCard(tree: ReturnType<typeof screen>, title: string) {
  const card = nodes(tree).filter((node) => node.type === 'div' && text(node).includes(title)
    && allByName(node, t('guardianDashboard.apply'), 'button').length === 1).at(-1);
  if (!card) throw new Error(`no card for ${title}`);
  return { apply: byName(card, t('guardianDashboard.apply'), 'button'), skip: byName(card, t('guardianDashboard.skip'), 'button') };
}

const logged = vi.spyOn(console, 'error');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.timeZone = 'UTC';
  logged.mockReset().mockImplementation(() => {});
  for (const fn of Object.values(seam)) fn.mockReset();
});
afterEach(() => { vi.useRealTimers(); logged.mockReset(); });

describe('the Guardian dashboard', () => {
  it('CONTROL-00E060160776 Acknowledge on an open emergency alert acknowledges that alert and refreshes the page', async () => {
    seam.acknowledgeEscalationAction.mockResolvedValue({ ok: true });
    const tree = screen();
    // Only the unacknowledged alert is shown, with one Acknowledge.
    expect(has(tree, 'Caller asked for a bank code')).toBe(true);
    expect(has(tree, 'Already handled alert')).toBe(false);
    const buttons = allByName(tree, t('guardianDashboard.acknowledge'), 'button');
    expect(buttons).toHaveLength(1);

    await click(buttons[0]);
    expect(seam.acknowledgeEscalationAction).toHaveBeenCalledTimes(1);
    expect(seam.acknowledgeEscalationAction).toHaveBeenCalledWith('esc-open');
    expect(h.toasts.success).toEqual([t('guardianDashboard.escalationAcknowledged')]);
    expect(h.toasts.error).toEqual([]);
    expect(seam.refresh).toHaveBeenCalledTimes(1);

    // The refreshed page carries the row as acknowledged: the alert is gone.
    const after = screen({ escalations: ESCALATIONS.map((e) => ({ ...e, acknowledged_at: e.acknowledged_at ?? NOW.toISOString() })) });
    expect(has(after, 'Caller asked for a bank code')).toBe(false);
    expect(allByName(after, t('guardianDashboard.acknowledge'), 'button')).toHaveLength(0);
  });

  it('CONTROL-00E060160776 an Acknowledge the server refuses, or that throws, says so and does not refresh', async () => {
    seam.acknowledgeEscalationAction.mockResolvedValueOnce({ ok: false, error: 'Could not acknowledge' });
    let tree = screen();
    await click(byName(tree, t('guardianDashboard.acknowledge'), 'button'));
    expect(h.toasts.error).toEqual(['Could not acknowledge']);

    seam.acknowledgeEscalationAction.mockRejectedValueOnce(new Error('network down'));
    tree = screen();
    await click(byName(tree, t('guardianDashboard.acknowledge'), 'button'));
    expect(h.toasts.error).toEqual(['Could not acknowledge', t('globalError.somethingWentWrong')]);
    expect(h.toasts.success).toEqual([]);
    expect(seam.refresh).not.toHaveBeenCalled();
    expect(has(screen(), 'Caller asked for a bank code')).toBe(true);
  });

  it('CONTROL-1B496EED8DCB a status button sets that member\'s context, locks only that member\'s row while saving, and refreshes', async () => {
    const pending = deferred<{ ok: boolean }>();
    seam.updateContextAction.mockReturnValue(pending.promise);
    let tree = screen();
    const ben = statusRow(tree, 'Ben');
    // Each button's name is its emoji followed by the translated context.
    expect(ben.map((b) => text(b).slice(text(nodes(b.props.children as never).find((n) => n.type === 'span')).length))).toEqual([
      'contextNormal', 'contextDriving', 'contextMeeting', 'contextSleeping', 'contextVacation', 'contextDoNotDisturb',
    ].map((key) => t(`guardianDashboard.${key}`)));
    // Ben's current context is the highlighted one.
    expect(String(contextButton(ben, t('guardianDashboard.contextSleeping')).props.className)).toContain('border-brand ');
    expect(String(contextButton(ben, t('guardianDashboard.contextDriving')).props.className)).not.toContain('border-brand ');

    const running = (contextButton(ben, t('guardianDashboard.contextDriving')).props.onClick as () => Promise<void>)();
    tree = screen();
    expect(statusRow(tree, 'Ben').every((b) => b.props.disabled === true)).toBe(true);
    expect(statusRow(tree, 'Ada').every((b) => b.props.disabled === false)).toBe(true);
    expect(seam.updateContextAction).toHaveBeenCalledWith('m-ben', 'driving');

    pending.resolve({ ok: true });
    await running;
    await settle();
    expect(h.toasts.success).toEqual([t('guardianDashboard.statusUpdatedTo', { status: t('guardianDashboard.contextDriving') })]);
    expect(seam.refresh).toHaveBeenCalledTimes(1);
    tree = screen({ memberProfiles: PROFILES.map((p) => (p.member_id === 'm-ben' ? { ...p, current_context: 'driving' } : p)) });
    expect(statusRow(tree, 'Ben').every((b) => b.props.disabled === false)).toBe(true);
    expect(String(contextButton(statusRow(tree, 'Ben'), t('guardianDashboard.contextDriving')).props.className)).toContain('border-brand ');
  });

  it('CONTROL-1B496EED8DCB a status change the server refuses, or that throws, is reported and unlocks the row', async () => {
    seam.updateContextAction.mockResolvedValueOnce({ ok: false, error: 'Only a parent can do that' });
    let tree = screen();
    await click(contextButton(statusRow(tree, 'Ada'), t('guardianDashboard.contextDoNotDisturb')));
    expect(seam.updateContextAction).toHaveBeenLastCalledWith('m-ada', 'do_not_disturb');
    expect(h.toasts.error).toEqual(['Only a parent can do that']);

    seam.updateContextAction.mockRejectedValueOnce(new Error('dropped'));
    tree = screen();
    await click(contextButton(statusRow(tree, 'Ada'), t('guardianDashboard.contextVacation')));
    expect(seam.updateContextAction).toHaveBeenLastCalledWith('m-ada', 'vacation');
    expect(h.toasts.error).toEqual(['Only a parent can do that', t('globalError.somethingWentWrong')]);
    expect(seam.refresh).not.toHaveBeenCalled();
    expect(statusRow(screen(), 'Ada').every((b) => b.props.disabled === false)).toBe(true);
  });

  it('CONTROL-487F845FD98B Scan for tips runs the scan, shows it is scanning, and refreshes only when it found something', async () => {
    const pending = deferred<{ ok: true; data: { created: number } }>();
    seam.generateGuardianSuggestionsAction.mockReturnValueOnce(pending.promise);
    let tree = screen();
    const scan = byName(tree, t('guardianDashboard.scanForTips'), 'button');
    expect(scan.props.disabled).toBe(false);
    const running = (scan.props.onClick as () => Promise<void>)();
    tree = screen();
    const busy = nodes(tree).filter((node) => node.type === 'button' && text(node).startsWith('Scanning'));
    expect(busy).toHaveLength(1);
    expect(busy[0].props.disabled).toBe(true);
    expect(seam.generateGuardianSuggestionsAction).toHaveBeenCalledWith();

    pending.resolve({ ok: true, data: { created: 2 } });
    await running;
    await settle();
    expect(h.toasts.success).toEqual([t('guardianDashboard.foundNewSuggestionsMany', { count: 2 })]);
    expect(seam.refresh).toHaveBeenCalledTimes(1);
    expect(byName(screen(), t('guardianDashboard.scanForTips'), 'button').props.disabled).toBe(false);

    seam.generateGuardianSuggestionsAction.mockResolvedValueOnce({ ok: true, data: { created: 0 } });
    await click(byName(screen(), t('guardianDashboard.scanForTips'), 'button'));
    expect(h.toasts.success.at(-1)).toBe(t('guardianDashboard.allCaughtUpNoSuggestions'));
    expect(seam.refresh).toHaveBeenCalledTimes(1);

    seam.generateGuardianSuggestionsAction.mockRejectedValueOnce(new Error('timeout'));
    await click(byName(screen(), t('guardianDashboard.scanForTips'), 'button'));
    expect(h.toasts.error).toEqual([t('globalError.somethingWentWrong')]);
    expect(byName(screen(), t('guardianDashboard.scanForTips'), 'button').props.disabled).toBe(false);
  });

  it('CONTROL-0DB70ECAF7C6 Apply approves that suggestion, locks only its card while saving, and refreshes', async () => {
    const pending = deferred<{ ok: boolean }>();
    seam.reviewSuggestionAction.mockReturnValueOnce(pending.promise);
    let tree = screen();
    const running = (suggestionCard(tree, 'Block the robocaller').apply.props.onClick as () => Promise<void>)();
    tree = screen();
    expect(suggestionCard(tree, 'Block the robocaller').apply.props.disabled).toBe(true);
    expect(suggestionCard(tree, 'Block the robocaller').skip.props.disabled).toBe(true);
    expect(suggestionCard(tree, 'Trust the dentist').apply.props.disabled).toBe(false);
    expect(seam.reviewSuggestionAction).toHaveBeenCalledWith('s-block', 'approved');

    pending.resolve({ ok: true });
    await running;
    await settle();
    expect(h.toasts.success).toHaveLength(1);
    expect(h.toasts.error).toEqual([]);
    expect(seam.refresh).toHaveBeenCalledTimes(1);
    // The refreshed page reads only pending suggestions: the applied one is gone.
    tree = screen({ suggestions: SUGGESTIONS.filter((s) => s.id !== 's-block') });
    expect(has(tree, 'Block the robocaller')).toBe(false);
    expect(allByName(tree, t('guardianDashboard.apply'), 'button')).toHaveLength(1);

    seam.reviewSuggestionAction.mockResolvedValueOnce({ ok: false, error: 'Could not review' });
    await click(suggestionCard(tree, 'Trust the dentist').apply);
    expect(seam.reviewSuggestionAction).toHaveBeenLastCalledWith('s-trust', 'approved');
    expect(h.toasts.error).toEqual(['Could not review']);
    expect(seam.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-854ABB439278 Skip dismisses that suggestion and refreshes; a throw is reported and unlocks the card', async () => {
    seam.reviewSuggestionAction.mockResolvedValueOnce({ ok: true });
    let tree = screen();
    await click(suggestionCard(tree, 'Trust the dentist').skip);
    expect(seam.reviewSuggestionAction).toHaveBeenCalledWith('s-trust', 'dismissed');
    expect(h.toasts.success).toHaveLength(1);
    expect(seam.refresh).toHaveBeenCalledTimes(1);

    seam.reviewSuggestionAction.mockRejectedValueOnce(new Error('dropped'));
    tree = screen();
    await click(suggestionCard(tree, 'Block the robocaller').skip);
    expect(seam.reviewSuggestionAction).toHaveBeenLastCalledWith('s-block', 'dismissed');
    expect(h.toasts.error).toEqual([t('globalError.somethingWentWrong')]);
    expect(suggestionCard(screen(), 'Block the robocaller').skip.props.disabled).toBe(false);
  });

  it('CONTROL-80149897FF6B View all is one named link to the communication history page', () => {
    const tree = screen();
    const links = allByName(tree, t('guardianDashboard.viewAll'), 'a');
    expect(links).toHaveLength(1);
    expect(links[0].props.href).toBe('/guardian/history');
    expect(existsSync('app/(app)/guardian/history/page.tsx')).toBe(true);
  });
  it('a recent communication shows a time when it is from the FAMILY\'s today and a date when it is from the family\'s yesterday, whatever the device zone', () => {
    // The family keeps Kiritimati time (UTC+14): at NOW it is 20 October, 16:00
    // there, while the device running this test may be in UTC, Los Angeles or
    // Tokyo. "Today" is the family's day, the same zone every timestamp on the
    // page is printed in.
    h.timeZone = 'Pacific/Kiritimati';
    const comm = (id: string, from: string, started: string): Props['recentComms'][number] => ({
      id, comm_type: 'call_inbound', from_number: null, from_name: from, summary: 'Screened', body: null,
      trust_level_at_time: null, routing_mode_used: null, scam_detected: false, scam_type: null, status: 'handled', started_at: started,
    });
    const tree = screen({ recentComms: [
      // 01:00 on the family's 20 October (19 October on a UTC, LA or Tokyo device).
      comm('c-today', 'Grandma', '2026-10-19T11:00:00.000Z'),
      // 23:00 on the family's 19 October (still "today" on a Los Angeles device).
      comm('c-yesterday', 'Dentist', '2026-10-19T09:00:00.000Z'),
    ] });
    const stamp = (from: string) => {
      const row = nodes(tree).filter((node) => node.type === 'div' && text(node).includes(from) && String(node.props.className).includes('px-4 py-3')).at(-1);
      if (!row) throw new Error(`no row for ${from}`);
      const p = nodes(row).find((node) => node.type === 'p' && String(node.props.className).includes('text-[11px]'));
      return p ? text(p) : '';
    };
    expect(stamp('Grandma')).toBe('01:00 AM');
    expect(stamp('Dentist')).toBe('10/19/2026');
  });
});
