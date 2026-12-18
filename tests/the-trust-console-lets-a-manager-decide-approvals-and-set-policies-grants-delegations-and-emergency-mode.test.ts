// components/modules/trust-module.tsx — the Trust & Permissions console. Seven
// tabs over one page read: the approvals inbox, the activity ledger, household
// policies, the per-member permission matrix, delegations, emergency mode and
// the audit trail. Every control is driven here the way a person would use it
// (click, pick, type, submit) and the outcome is read back from the server
// action it called, the toasts, the page refresh and the screen.
//
// The REAL TrustModule and the real components it mounts (ApprovalCard,
// TrustActivityTab, TrustSharingSection), rendered with
// tests/helpers/module-harness.tsx. Only module boundaries are replaced: the
// server actions, the router, toast, the locale provider and the UI primitives
// (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { pluralize, translate } from '@/lib/i18n/translate';
import { createFormat } from '@/lib/utils/format';
import { CAPABILITIES, TRUST_DOMAINS } from '@/lib/trust/engine';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Result = { ok: boolean; error?: string };
type Decided =
  | { ok: true; data: { status: string; summary: string; resumedRunId: string | null } }
  | { ok: false; error: string };

const h = await vi.hoisted(async () => ({
  ...(await import('./helpers/module-state')).createModuleState(),
  /** How many times the screen asked the server page to re-read. */
  pageRefreshes: 0,
}));

const actions = vi.hoisted(() => ({
  savePolicyAction: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  togglePolicyAction: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  deletePolicyAction: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  setPermissionGrantAction: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  createDelegationAction: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  revokeDelegationAction: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  decideApprovalAction: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  activateEmergencyAction: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  endEmergencyAction: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
  createSharingPresetAction: vi.fn<(input: Record<string, unknown>) => Promise<Result>>(),
}));
const approvalActions = vi.hoisted(() => ({
  decideApproval: vi.fn<(input: Record<string, unknown>) => Promise<Decided>>(),
  editAndApproveApproval: vi.fn<(input: Record<string, unknown>) => Promise<Decided>>(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/app/(app)/dashboard/trust/actions', () => actions);
vi.mock('@/app/(app)/dashboard/approvals-actions', () => approvalActions);
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => { h.pageRefreshes += 1; }, push: () => {} }) }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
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

const { TrustModule } = await import('@/components/modules/trust-module');

type TrustData = Parameters<typeof TrustModule>[0]['data'];
type Policy = TrustData['policies'][number];
type Approval = TrustData['approvals'][number];

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const plural = (key: string, count: number, params?: Record<string, string | number>) => pluralize(SOURCE_MESSAGES, 'en-US', key, count, params);
/** A time as the console prints it: in the family's zone (UTC here), whatever the machine's. */
const when = (iso: string) => createFormat('en-US', t, 'UTC').fmtDate(iso, 'MMM d, h:mm a');

const NOW = '2026-12-18T15:00:00Z';
const HOUR = 3_600_000;
const later = (hours: number) => new Date(Date.parse(NOW) + hours * HOUR).toISOString();

const ADA = { id: 'm-ada', name: 'Ada', role: 'parent', color: null };
const BEN = { id: 'm-ben', name: 'Ben', role: 'adult', color: '#f97316' };
const KIM = { id: 'm-kim', name: 'Kim', role: 'teen', color: null };

const policy = (over: Partial<Policy>): Policy => ({
  id: 'pol-1', name: 'Rides need a yes', description: 'Ask before booking a ride', domain: 'transportation', capability: 'create',
  subject_kind: 'everyone', subject_role: null, subject_member_id: null, effect: 'require_approval', conditions: {},
  approval_model: 'single', required_approvals: 1, priority: 100, enabled: true, is_system: false, created_at: '2026-11-01T00:00:00Z',
  ...over,
});
const RIDES = policy({});
const SITTER = policy({
  id: 'pol-2', name: 'Sitter spending', description: null, domain: 'shopping', capability: 'edit',
  subject_kind: 'role', subject_role: 'caregiver', effect: 'require_approval',
  conditions: { maxAmountCents: 2550, minConfidence: 0.9, timeStart: '08:00', timeEnd: '20:00' },
  approval_model: 'two_parent', required_approvals: 2, priority: 250, enabled: false,
});

const approval = (over: Partial<Approval>): Approval => ({
  id: 'ap-1', domain: 'shopping', capability: 'create', requested_by_kind: 'member', requested_by_member_id: KIM.id, agent: null,
  title: 'Buy soccer cleats', summary: 'Kim asked for new cleats', payload: {}, payload_kind: null, amount_cents: 4500,
  confidence: null, reasoning: null, required_approvals: 1, approval_model: 'single', approvals: [], status: 'pending',
  priority: 'normal', created_at: '2026-12-18T09:05:00Z', expires_at: null, run_id: null, plan_step_id: null, plan_step_ids: null,
  consequences: [], edited_payload: null,
  ...over,
});
const CLEATS = approval({});
const TRIP = approval({ id: 'ap-2', title: 'Book the museum trip', summary: null, amount_cents: null, requested_by_member_id: BEN.id });
const DECIDED = approval({ id: 'ap-3', title: 'Renew the library card', status: 'approved', created_at: '2026-12-17T21:40:00Z' });

const DELEGATION_SOON = { id: 'del-1', from_member_id: ADA.id, to_member_id: BEN.id, domains: ['medical', 'school_forms'], reason: 'Business trip', starts_at: NOW, expires_at: later(5) };
const DELEGATION_LATER = { id: 'del-2', from_member_id: BEN.id, to_member_id: KIM.id, domains: [], reason: null, starts_at: NOW, expires_at: later(72) };

const MEDICAL = { id: 'em-1', kind: 'medical', reason: null, elevated_domains: ['medical', 'phone_calls'], activated_at: '2026-12-18T14:10:00Z', expires_at: '2026-12-18T18:10:00Z' };
const WEATHER = { id: 'em-2', kind: 'severe_weather', reason: null, elevated_domains: ['transportation'], activated_at: '2026-12-18T13:00:00Z', expires_at: null };

const emptyData = (): TrustData => ({
  members: [ADA, BEN, KIM], policies: [], grants: [], delegations: [], approvals: [], emergencies: [], audit: [],
  activity: { toolCalls: [], hiddenToolCalls: 0, dials: { enabled: true, defaultBehavior: 'recommend', categories: [] }, contextReads: [], canSeeContext: true },
});

let data: TrustData;
let canManage: boolean;
let needsYouHref: string | undefined;
let confirmAsked: string[];
let confirmAnswer: boolean;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.timeZone = 'UTC';
  h.pageRefreshes = 0;
  data = emptyData();
  canManage = true;
  needsYouHref = undefined;
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue({ ok: true });
  for (const action of Object.values(approvalActions)) action.mockReset().mockResolvedValue({ ok: true, data: { status: 'approved', summary: 'Approved — Bubaly is on it.', resumedRunId: null } });
  confirmAsked = [];
  confirmAnswer = true;
  // The policy delete asks through the browser's own confirm.
  vi.stubGlobal('window', { confirm: (message: string) => { confirmAsked.push(message); return confirmAnswer; } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// ── reading the screen ───────────────────────────────────────────────────────

const screen = () => render(h.hooks, createElement(TrustModule, { data, canManage, needsYouHref }));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const buttonsIn = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
const byTitle = (tree: ReactNode, title: string) => buttonsIn(tree).filter((node) => node.props.title === title);
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert');
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const lastCall = (action: { mock: { calls: unknown[][] } }) => action.mock.calls[action.mock.calls.length - 1][0] as Record<string, unknown>;

function only(found: Node[], what: string): Node {
  if (found.length !== 1) throw new Error(`expected one ${what}, found ${found.length}`);
  return found[0];
}

const tabOf = (tree: ReactNode, label: string) => only(
  buttonsIn(tree).filter((node) => String(node.props.className ?? '').includes('tab-item') && text(node).trim().startsWith(label)), `tab ${label}`);

async function openTab(label: string): Promise<ReactNode> {
  await click(tabOf(screen(), label));
  return screen();
}
const TAB = {
  approvals: t('trustModule.tab.approvals'), activity: t('trustActivity.activity'), policies: t('trustModule.tab.policies'),
  permissions: t('trustModule.tab.permissions'), delegations: t('trustModule.tab.delegations'),
  emergency: t('trustModule.tab.emergency'), audit: t('trustModule.tab.audit'),
};

/**
 * The control a Field wraps INSIDE the open form, found by the label the user
 * reads, and checked to carry the name the handler reads from the FormData.
 */
function formField(tree: ReactNode, label: string, name: string): Node {
  const wrapper = only(nodes(form(tree).props.children as ReactNode).filter((node) =>
    node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label), `field labelled ${label}`);
  const control = only(nodes(wrapper.props.children as ReactNode).filter((node) =>
    node.type === 'input' || node.type === 'select' || node.type === 'textarea'), `control in ${label}`);
  expect(control.props.name).toBe(name);
  return control;
}
/** Submit with this located field holding `value`: the key is the field's own name. */
const typed = (field: Node, value: string) => ({ [String(field.props.name)]: value });

/** The one button in the innermost block that reads `rowText` (a list row, a banner). */
function rowButton(tree: ReactNode, rowText: string): Node {
  const rows = nodes(tree).filter((node) => node.type === 'div' && text(node).includes(rowText)
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'button'));
  if (!rows.length) throw new Error(`no row reads ${rowText}`);
  return only(buttonsIn(rows[rows.length - 1].props.children as ReactNode), `button in the row ${rowText}`);
}

const CAPS = ['view', 'edit', 'approve', 'automate'];
/** A permission cell, by the row's domain word and the column's capability. */
function cell(tree: ReactNode, domain: string, capability: string): Node {
  const row = only(nodes(tree).filter((node) => node.type === 'tr'
    && nodes(node.props.children as ReactNode).filter((c) => c.type === 'td').slice(0, 1).some((td) => text(td) === t(`trustDomain.${domain}`))), `row ${domain}`);
  const cells = buttonsIn(row.props.children as ReactNode);
  expect(cells).toHaveLength(CAPS.length);
  return cells[CAPS.indexOf(capability)];
}

/** The delegation form's expiry box, by the name its handler reads. */
const expiryBox = (tree: ReactNode) => only(nodes(form(tree).props.children as ReactNode).filter((node) => node.props.name === 'expiresAt'), 'expiry box');

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

async function newPolicyDialog(): Promise<ReactNode> {
  await openTab(TAB.policies);
  await click(byName(screen(), t('trust.newPolicy'), 'button'));
  return screen();
}
async function newDelegationDialog(): Promise<ReactNode> {
  await openTab(TAB.delegations);
  await click(byName(screen(), t('trust.newDelegation'), 'button'));
  return screen();
}
const EXPIRY_BOX = '2027-01-05T09:30';

describe('the trust console', () => {
  // ── the page frame ─────────────────────────────────────────────────────────

  describe('the emergency banner', () => {
    it('CONTROL-4BC216F2E7A1 shows a manager one End button per open emergency, and a teen none', () => {
      data.emergencies = [MEDICAL, WEATHER];
      const tree = screen();
      expect(has(tree, `${t('trust.emergencyModeActive')} ${t('trustModule.emergencyKind.medical')}`)).toBe(true);
      expect(has(tree, `${t('trust.emergencyModeActive')} ${t('trustModule.emergencyKind.severeWeather')}`)).toBe(true);
      expect(has(tree, `${t('trustDomain.medical')}, ${t('trustDomain.phoneCalls')}`)).toBe(true);
      expect(rowButton(tree, t('trustModule.emergencyKind.medical')).props.onClick).toBeTypeOf('function');
      expect(rowButton(tree, t('trustModule.emergencyKind.severeWeather')).props.onClick).toBeTypeOf('function');

      canManage = false;
      const asTeen = screen();
      expect(has(asTeen, t('trustModule.emergencyKind.medical'))).toBe(true);
      expect(buttonsIn(asTeen).filter((node) => !String(node.props.className ?? '').includes('tab-item'))).toHaveLength(0);
    });

    it('CONTROL-6B036B86079D the banner End button ends that emergency, locks while it runs, and says so when it fails', async () => {
      data.emergencies = [MEDICAL, WEATHER];
      const running = deferred<Result>();
      actions.endEmergencyAction.mockReturnValueOnce(running.promise);

      const ending = click(rowButton(screen(), t('trustModule.emergencyKind.severeWeather')));
      await settle();
      expect(actions.endEmergencyAction.mock.calls).toEqual([[{ id: WEATHER.id }]]);
      expect(rowButton(screen(), t('trustModule.emergencyKind.severeWeather')).props.disabled).toBe(true);
      expect(rowButton(screen(), t('trustModule.emergencyKind.medical')).props.disabled).toBe(false);
      running.resolve({ ok: true });
      await ending;
      expect(rowButton(screen(), t('trustModule.emergencyKind.severeWeather')).props.disabled).toBe(false);
      expect(h.toasts.success).toEqual([t('trustModule.emergencyModeEnded')]);
      expect(h.pageRefreshes).toBe(1);

      actions.endEmergencyAction.mockResolvedValueOnce({ ok: false, error: 'Only a parent or adult can do that.' });
      await click(rowButton(screen(), t('trustModule.emergencyKind.medical')));
      expect(lastCall(actions.endEmergencyAction)).toEqual({ id: MEDICAL.id });
      actions.endEmergencyAction.mockResolvedValueOnce({ ok: false });
      await click(rowButton(screen(), t('trustModule.emergencyKind.medical')));
      expect(h.toasts.error).toEqual(['Only a parent or adult can do that.', t('trustModule.couldNot.end')]);
      expect(h.toasts.success).toHaveLength(1);
      expect(h.pageRefreshes).toBe(1);
    });
  });

  describe('the tabs', () => {
    it('CONTROL-3800BD4264D6 each tab button shows its own panel, and Approvals carries the count waiting', async () => {
      data.approvals = [CLEATS, TRIP, DECIDED];
      data.policies = [RIDES];
      data.delegations = [DELEGATION_SOON];
      data.audit = [{ id: 'au-1', actor_kind: 'member', actor_id: ADA.id, domain: 'medical', capability: 'view', decision: 'allow', reason: 'Parent default', confidence: null, created_at: NOW }];

      const first = screen();
      expect(buttonsIn(first).filter((node) => String(node.props.className ?? '').includes('tab-item')).map((node) => text(node).trim()))
        .toEqual([`${TAB.approvals}2`, TAB.activity, TAB.policies, TAB.permissions, TAB.delegations, TAB.emergency, TAB.audit]);
      expect(tabOf(first, TAB.approvals).props.className).toContain('tab-item-active');
      expect(has(first, CLEATS.title)).toBe(true);

      const shows: [string, string][] = [
        [TAB.activity, t('trustActivity.whatBubalyDid')],
        [TAB.policies, RIDES.name],
        [TAB.permissions, t('trust.plainRoleDefaultTintedExplicitOverride')],
        [TAB.delegations, 'Ada → Ben'],
        [TAB.emergency, t('trust.emergencyOperationsMode')],
        [TAB.audit, 'Parent default'],
        [TAB.approvals, t('trust.recentlyDecided')],
      ];
      expect(shows).toHaveLength(7);
      let previous = TAB.approvals;
      for (const [label, marker] of shows) {
        expect(has(screen(), marker), `${marker} before opening ${label}`).toBe(false);
        const tree = await openTab(label);
        expect(has(tree, marker), `${label} shows ${marker}`).toBe(true);
        expect(tabOf(tree, label).props.className).toContain('tab-item-active');
        expect(tabOf(tree, previous).props.className).toContain('tab-item-inactive');
        previous = label;
      }
    });
  });

  // ── approvals ──────────────────────────────────────────────────────────────

  describe('the approvals inbox', () => {
    it('CONTROL-6CD62A26773F lists what is waiting and what was recently decided, and says so when nothing waits', () => {
      data.approvals = [CLEATS, TRIP, DECIDED];
      const tree = screen();
      expect(nodes(tree).filter((node) => node.type === 'article').map((card) => text(only(nodes(card).filter((n) => n.type === 'h3'), 'card title'))))
        .toEqual([CLEATS.title, TRIP.title]);
      expect(has(tree, t('trust.noApprovalsWaiting'))).toBe(false);
      expect(has(tree, t('trust.recentlyDecided'))).toBe(true);
      expect(has(tree, `${DECIDED.title}${when(DECIDED.created_at)}`)).toBe(true);
      // Who asked, by name, and when — in the family's zone.
      expect(has(tree, `Kim· ${when(CLEATS.created_at)}`)).toBe(true);

      data.approvals = [DECIDED];
      const quiet = screen();
      expect(nodes(quiet).filter((node) => node.type === 'article')).toHaveLength(0);
      expect(has(quiet, t('trust.noApprovalsWaiting'))).toBe(true);
      expect(has(quiet, t('trustModule.approvalsEmptySub'))).toBe(true);
    });

    it('CONTROL-828181E1D651 the "everything that needs you" link goes where the page pointed it, and is absent without a target', () => {
      needsYouHref = '/home?needs=you';
      const link = only(nodes(screen()).filter((node) => node.type === 'a'), 'link');
      expect(link.props.href).toBe('/home?needs=you');
      expect(text(link).trim()).toBe(t('trustModule.seeEverythingThatNeedsYou'));
      expect(has(screen(), t('trustModule.approvalsAreOnePartOf'))).toBe(true);

      needsYouHref = undefined;
      expect(nodes(screen()).filter((node) => node.type === 'a')).toHaveLength(0);
      expect(has(screen(), t('trustModule.approvalsAreOnePartOf'))).toBe(false);
    });

    it('CONTROL-E84AA7086EBA a card approves or declines its own request and leaves the inbox only once the decision landed', async () => {
      data.approvals = [CLEATS, TRIP];
      const approveCleats = t('itemAction.approveTitled', { name: CLEATS.title });
      const approveTrip = t('itemAction.approveTitled', { name: TRIP.title });
      const declineTrip = t('itemAction.declineTitled', { name: TRIP.title });

      // A refusal keeps the card and shows the service's reason.
      approvalActions.decideApproval.mockResolvedValueOnce({ ok: false, error: 'That request has expired.' });
      await click(byName(screen(), approveCleats));
      expect(approvalActions.decideApproval.mock.calls).toEqual([[{ id: CLEATS.id, decision: 'approved' }]]);
      expect(h.toasts.error).toEqual(['That request has expired.']);
      expect(allByName(screen(), approveCleats)).toHaveLength(1);
      expect(h.pageRefreshes).toBe(0);

      // A first yes on a request that needs two keeps the card too.
      approvalActions.decideApproval.mockResolvedValueOnce({ ok: true, data: { status: 'pending', summary: 'Recorded — one more approval needed.', resumedRunId: null } });
      await click(byName(screen(), approveCleats));
      expect(h.toasts.success).toEqual(['Recorded — one more approval needed.']);
      expect(allByName(screen(), approveCleats)).toHaveLength(1);
      expect(h.pageRefreshes).toBeGreaterThan(0);

      // A landed approval removes that card and leaves the other.
      await click(byName(screen(), approveCleats));
      expect(h.toasts.success).toEqual(['Recorded — one more approval needed.', 'Approved — Bubaly is on it.']);
      expect(allByName(screen(), approveCleats)).toHaveLength(0);
      expect(allByName(screen(), approveTrip)).toHaveLength(1);

      // Decline sends the other decision for the other request, and empties the inbox.
      approvalActions.decideApproval.mockResolvedValueOnce({ ok: true, data: { status: 'rejected', summary: 'Declined.', resumedRunId: null } });
      await click(byName(screen(), declineTrip));
      expect(lastCall(approvalActions.decideApproval)).toEqual({ id: TRIP.id, decision: 'rejected' });
      expect(nodes(screen()).filter((node) => node.type === 'article')).toHaveLength(0);
      expect(has(screen(), t('trust.noApprovalsWaiting'))).toBe(true);

      // Someone who may not decide sees the request and no buttons.
      resetHookSlots(h.hooks);
      canManage = false;
      const asTeen = screen();
      expect(has(asTeen, CLEATS.title)).toBe(true);
      expect(allByName(asTeen, approveCleats)).toHaveLength(0);
      expect(has(asTeen, t('approval.waitingForAParentOrAdult'))).toBe(true);
    });
  });

  // ── activity ───────────────────────────────────────────────────────────────

  describe('the activity tab', () => {
    it('CONTROL-14CA85D17F2F shows the ledger, and a ledger that could not be read as an error with a retry', async () => {
      const loaded = await openTab(TAB.activity);
      expect(alerts(loaded)).toHaveLength(0);
      expect(has(loaded, t('trustActivity.whatBubalyDid'))).toBe(true);
      expect(has(loaded, t('trustActivity.nothingRecordedYet'))).toBe(true);

      data.activity = null;
      data.activityError = 'We could not read the activity ledger.';
      const failed = screen();
      expect(alerts(failed).map((node) => text(node))).toEqual(['We could not read the activity ledger.Try again']);
      expect(has(failed, t('trustActivity.nothingRecordedYet'))).toBe(false);

      data.activityError = null;
      const unread = screen();
      expect(text(only(alerts(unread), 'alert'))).toContain(t('trustActivity.couldNotLoadActivity'));
      await click(byName(unread, 'Try again'));
      expect(h.pageRefreshes).toBe(1);
    });
  });

  // ── policies ───────────────────────────────────────────────────────────────

  describe('the policies tab', () => {
    it('CONTROL-17BE4FEED361 lists each policy with its effect, scope, subject and conditions, and says so when there are none', async () => {
      const empty = await openTab(TAB.policies);
      expect(has(empty, t('trust.noPoliciesYet'))).toBe(true);

      data.policies = [RIDES, SITTER, policy({
        id: 'pol-3', name: 'Reminders run on their own', description: null, domain: 'tasks', capability: 'automate', subject_kind: 'member', subject_member_id: BEN.id,
        effect: 'auto_approve', conditions: { source: 'autopilot', tags: ['reminders.create'] },
      }), policy({ id: 'pol-4', name: 'Bubaly may not message', description: null, domain: 'all', capability: 'all', subject_kind: 'ai', effect: 'deny' })];
      const tree = screen();
      expect(has(tree, t('trust.noPoliciesYet'))).toBe(false);
      for (const p of data.policies) expect(has(tree, p.name)).toBe(true);
      expect(data.policies).toHaveLength(4);
      // Rides: require approval, everyone, one approval.
      expect(has(tree, `${RIDES.name}${t('trustModule.effect.requireApproval')}`)).toBe(true);
      expect(has(tree, 'Ask before booking a ride')).toBe(true);
      expect(has(tree, t('trustDomain.transportation'))).toBe(true);
      expect(has(tree, `· ${t('trust.everyone')}· ${plural('trustModule.approvalsNeeded', 1, { model: t('trustModule.approvalModel.single') })}${t('trust.priority')} 100`)).toBe(true);
      // Sitter: a role subject, a two-parent model, and its conditions.
      expect(has(tree, t('trustDomain.shopping'))).toBe(true);
      expect(has(tree, `· ${t('trustModule.subjectRole', { role: t('trustRole.caregiver') })}· ${plural('trustModule.approvalsNeeded', 2, { model: t('trustModule.approvalModel.twoParent') })}${t('trust.priority')} 250`)).toBe(true);
      expect(has(tree, '$26')).toBe(true);
      expect(has(tree, '90%')).toBe(true);
      expect(has(tree, '08:00–20:00')).toBe(true);
      // A member subject by name, the Autopilot badge and the one tool it covers.
      expect(has(tree, `· ${t('trustModule.subjectMember', { name: 'Ben' })}`)).toBe(true);
      expect(has(tree, t('trustModule.acceptedFromAnAutopilotSuggestion'))).toBe(true);
      expect(has(tree, t('trustModule.onlyTool', { tool: 'reminders.create' }))).toBe(true);
      // The AI subject, every domain, a deny.
      expect(has(tree, `Bubaly may not message${t('trustModule.effect.deny')}`)).toBe(true);
      expect(has(tree, t('trustModule.allDomains'))).toBe(true);
      expect(has(tree, `· ${t('trust.aiAgents')}${t('trust.priority')} 100`)).toBe(true);

      // Someone who may not manage reads the same list with nothing to press.
      canManage = false;
      const asTeen = screen();
      expect(has(asTeen, RIDES.name)).toBe(true);
      expect(buttonsIn(asTeen).filter((node) => !String(node.props.className ?? '').includes('tab-item'))).toHaveLength(0);
    });

    it('CONTROL-C0FA5413682A the New Policy button opens an empty policy form, for a manager only', async () => {
      await openTab(TAB.policies);
      expect(dialogs(screen())).toHaveLength(0);
      const opened = await newPolicyDialog();
      expect(dialogTitles(opened)).toEqual([t('trustModule.newPolicy')]);
      expect(formField(opened, t('trust.name'), 'name').props.defaultValue).toBe('');
      expect(actions.savePolicyAction).not.toHaveBeenCalled();

      resetHookSlots(h.hooks);
      canManage = false;
      expect(allByName(await openTab(TAB.policies), t('trust.newPolicy'), 'button')).toHaveLength(0);
    });

    it('CONTROL-286A651BF9DA the switch turns an enabled policy off and a disabled one on, and locks while it saves', async () => {
      data.policies = [RIDES, SITTER];
      const tree = await openTab(TAB.policies);
      const off = only(byTitle(tree, t('trustModule.disable')), 'disable switch');
      const on = only(byTitle(tree, t('trustModule.enable')), 'enable switch');

      const running = deferred<Result>();
      actions.togglePolicyAction.mockReturnValueOnce(running.promise);
      const toggling = click(off);
      await settle();
      expect(actions.togglePolicyAction.mock.calls).toEqual([[{ id: RIDES.id, enabled: false }]]);
      expect(only(byTitle(screen(), t('trustModule.disable')), 'disable switch').props.disabled).toBe(true);
      expect(only(byTitle(screen(), t('trustModule.enable')), 'enable switch').props.disabled).toBe(false);
      running.resolve({ ok: true });
      await toggling;
      expect(only(byTitle(screen(), t('trustModule.disable')), 'disable switch').props.disabled).toBe(false);
      expect(h.pageRefreshes).toBe(1);

      await click(on);
      expect(lastCall(actions.togglePolicyAction)).toEqual({ id: SITTER.id, enabled: true });
      expect(h.pageRefreshes).toBe(2);

      // What the refreshed page hands back is what the switch then offers.
      data.policies = [{ ...RIDES, enabled: false }, SITTER];
      expect(byTitle(screen(), t('trustModule.enable'))).toHaveLength(2);

      actions.togglePolicyAction.mockResolvedValueOnce({ ok: false, error: 'We could not update that policy.' });
      await click(on);
      actions.togglePolicyAction.mockResolvedValueOnce({ ok: false });
      await click(on);
      expect(h.toasts.error).toEqual(['We could not update that policy.', t('trustModule.couldNot.update')]);
      expect(h.pageRefreshes).toBe(2);
    });

    it('CONTROL-FA7659791F52 the edit button opens that policy in the form, with every stored value filled in', async () => {
      data.policies = [RIDES, SITTER];
      const tree = await openTab(TAB.policies);
      const edits = byTitle(tree, t('trust.edit'));
      expect(edits).toHaveLength(2);
      await click(edits[1]);

      const editing = screen();
      expect(dialogTitles(editing)).toEqual([t('trustModule.editPolicy')]);
      expect(formField(editing, t('trust.name'), 'name').props.defaultValue).toBe(SITTER.name);
      expect(formField(editing, t('trust.description'), 'description').props.defaultValue).toBe('');
      expect(formField(editing, t('trust.domain'), 'domain').props.defaultValue).toBe('shopping');
      expect(formField(editing, t('trust.capability'), 'capability').props.defaultValue).toBe('edit');
      expect(formField(editing, t('trust.appliesTo'), 'subjectKind').props.value).toBe('role');
      expect(formField(editing, t('trust.role'), 'subjectRole').props.defaultValue).toBe('caregiver');
      expect(formField(editing, t('trust.effect'), 'effect').props.value).toBe('require_approval');
      expect(formField(editing, t('trust.approvalModel'), 'approvalModel').props.defaultValue).toBe('two_parent');
      expect(formField(editing, t('trust.atLeastThisMany'), 'requiredApprovals').props.defaultValue).toBe(2);
      expect(formField(editing, t('trust.maxAmount'), 'maxAmount').props.defaultValue).toBe('25.5');
      expect(formField(editing, t('trust.minAiConfidence'), 'minConfidence').props.defaultValue).toBe('90');
      expect(formField(editing, t('trust.timeFrom'), 'timeStart').props.defaultValue).toBe('08:00');
      expect(formField(editing, t('trust.timeTo'), 'timeEnd').props.defaultValue).toBe('20:00');
      expect(formField(editing, t('trust.priorityHigherWins'), 'priority').props.defaultValue).toBe(250);

      // Saving it untouched writes the same policy back, under its own id.
      await submit(form(editing));
      expect(actions.savePolicyAction.mock.calls).toEqual([[{
        id: SITTER.id, name: SITTER.name, description: '', domain: 'shopping', capability: 'edit',
        subjectKind: 'role', subjectRole: 'caregiver', subjectMemberId: null, effect: 'require_approval',
        conditions: { maxAmountCents: 2550, minConfidence: 0.9, timeStart: '08:00', timeEnd: '20:00' },
        approvalModel: 'two_parent', requiredApprovals: 2, priority: 250,
      }]]);
    });

    it('saving an edited policy keeps the conditions the form has no field for', async () => {
      // The narrow rule Autopilot writes: auto-approve ONE tool. `tags` and
      // `source` have no input in the form; losing them widens it to the domain.
      const learned = policy({
        id: 'pol-7', name: 'Always add milk', domain: 'shopping', capability: 'automate', effect: 'auto_approve',
        conditions: { tags: ['add_grocery_item'], source: 'autopilot_suggestion', maxAmountCents: 2000 },
      });
      data.policies = [learned];
      await click(only(byTitle(await openTab(TAB.policies), t('trust.edit')), 'edit button'));

      await submit(form(screen()));
      expect(lastCall(actions.savePolicyAction).conditions).toEqual(
        { tags: ['add_grocery_item'], source: 'autopilot_suggestion', maxAmountCents: 2000 });

      // The keys the form does edit are still the form's to change or clear.
      data.policies = [learned];
      await click(only(byTitle(screen(), t('trust.edit')), 'edit button'));
      const editing = screen();
      const amount = formField(editing, t('trust.maxAmount'), 'maxAmount');
      const from = formField(editing, t('trust.timeFrom'), 'timeStart');
      const to = formField(editing, t('trust.timeTo'), 'timeEnd');
      await submit(form(editing), { ...typed(amount, ''), ...typed(from, '09:00'), ...typed(to, '17:00') });
      expect(lastCall(actions.savePolicyAction).conditions).toEqual(
        { tags: ['add_grocery_item'], source: 'autopilot_suggestion', timeStart: '09:00', timeEnd: '17:00' });
    });

    it('CONTROL-34E59B3C5B66 the delete button removes that policy after a confirm that names it, and leaves it on a decline', async () => {
      data.policies = [RIDES, SITTER];
      const tree = await openTab(TAB.policies);
      const deletes = byTitle(tree, t('trust.delete'));
      expect(deletes).toHaveLength(2);

      confirmAnswer = false;
      await click(deletes[1]);
      expect(confirmAsked).toEqual([t('confirmPrompt.deletePolicy', { name: SITTER.name })]);
      expect(actions.deletePolicyAction).not.toHaveBeenCalled();
      expect(h.pageRefreshes).toBe(0);

      confirmAnswer = true;
      await click(deletes[1]);
      expect(actions.deletePolicyAction.mock.calls).toEqual([[{ id: SITTER.id }]]);
      expect(h.toasts.success).toEqual([t('trustModule.policyDeleted')]);
      expect(h.pageRefreshes).toBe(1);
      // The page's next read no longer has it, and neither does the list.
      data.policies = [RIDES];
      expect(has(screen(), SITTER.name)).toBe(false);
      expect(has(screen(), RIDES.name)).toBe(true);

      actions.deletePolicyAction.mockResolvedValueOnce({ ok: false, error: 'We could not delete that policy.' });
      await click(only(byTitle(screen(), t('trust.delete')), 'delete'));
      expect(lastCall(actions.deletePolicyAction)).toEqual({ id: RIDES.id });
      actions.deletePolicyAction.mockResolvedValueOnce({ ok: false });
      await click(only(byTitle(screen(), t('trust.delete')), 'delete'));
      expect(h.toasts.error).toEqual(['We could not delete that policy.', t('trustModule.couldNot.delete')]);
      expect(h.toasts.success).toHaveLength(1);
      expect(h.pageRefreshes).toBe(1);
    });
  });

  describe('the policy form', () => {
    it('CONTROL-A8870E7D80BE a saved policy closes the form and re-reads the page', async () => {
      const opened = await newPolicyDialog();
      const name = formField(opened, t('trust.name'), 'name');
      await submit(form(opened), typed(name, 'Weekend rides'));
      expect(actions.savePolicyAction).toHaveBeenCalledTimes(1);
      expect(dialogs(screen())).toHaveLength(0);
      expect(h.pageRefreshes).toBe(1);
      // The policy the page then reads is on the list behind the closed form.
      data.policies = [policy({ id: 'pol-9', name: 'Weekend rides' })];
      expect(has(screen(), 'Weekend rides')).toBe(true);
    });

    it('CONTROL-1CB0FA9E9D31 the dialog is titled for a new policy and closes from its own close control without saving', async () => {
      const opened = await newPolicyDialog();
      const dialog = only(dialogs(opened), 'dialog');
      expect(dialog.props['aria-label']).toBe(t('trustModule.newPolicy'));
      (dialog.props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.savePolicyAction).not.toHaveBeenCalled();
      expect(h.pageRefreshes).toBe(0);
    });

    it('CONTROL-9DEE3E715FCC submitting creates the policy from what the form holds, and a refusal keeps the form open with its reason', async () => {
      const opened = await newPolicyDialog();
      const name = formField(opened, t('trust.name'), 'name');

      actions.savePolicyAction.mockResolvedValueOnce({ ok: false, error: 'Give the policy a name.' });
      await submit(form(opened));
      expect(lastCall(actions.savePolicyAction).name).toBe('');
      actions.savePolicyAction.mockResolvedValueOnce({ ok: false });
      await submit(form(screen()), typed(name, 'Weekend rides'));
      expect(h.toasts.error).toEqual(['Give the policy a name.', t('trustModule.couldNot.save')]);
      expect(dialogTitles(screen())).toEqual([t('trustModule.newPolicy')]);
      expect(h.pageRefreshes).toBe(0);

      await submit(form(screen()), typed(name, 'Weekend rides'));
      expect(lastCall(actions.savePolicyAction)).toEqual({
        id: undefined, name: 'Weekend rides', description: '', domain: 'all', capability: 'automate',
        subjectKind: 'everyone', subjectRole: null, subjectMemberId: null, effect: 'require_approval',
        conditions: {}, approvalModel: 'single', requiredApprovals: 1, priority: 100,
      });
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-002DAA28D845 the Name field names the policy, trimmed', async () => {
      const opened = await newPolicyDialog();
      const name = formField(opened, t('trust.name'), 'name');
      expect(name.type).toBe('input');
      await submit(form(opened), typed(name, '  Dentist under fifty  '));
      expect(lastCall(actions.savePolicyAction).name).toBe('Dentist under fifty');
    });

    it('CONTROL-FDDF9823F66C the Description field is saved with the policy, trimmed', async () => {
      const opened = await newPolicyDialog();
      const description = formField(opened, t('trust.description'), 'description');
      expect(description.type).toBe('input');
      expect(description.props.defaultValue).toBe('');
      await submit(form(opened), typed(description, '  So checkups book themselves '));
      expect(lastCall(actions.savePolicyAction).description).toBe('So checkups book themselves');
    });

    it('CONTROL-A39215E40A8B the Domain select offers every domain and "all", and the one picked is saved', async () => {
      const opened = await newPolicyDialog();
      const domain = formField(opened, t('trust.domain'), 'domain');
      expect(domain.type).toBe('select');
      expect(domain.props.defaultValue).toBe('all');
      expect(optionValues(domain)).toEqual(['all', ...TRUST_DOMAINS]);
      const dental = only(nodes(domain.props.children as ReactNode).filter((node) => node.props.value === 'dental'), 'dental option');
      expect(text(dental)).toBe(t('trustDomain.dental'));
      await submit(form(opened), typed(domain, 'dental'));
      expect(lastCall(actions.savePolicyAction).domain).toBe('dental');
    });

    it('CONTROL-756560B9ADAA the Capability select offers every action and "all", and the one picked is saved', async () => {
      const opened = await newPolicyDialog();
      const capability = formField(opened, t('trust.capability'), 'capability');
      expect(capability.type).toBe('select');
      expect(capability.props.defaultValue).toBe('automate');
      expect(optionValues(capability)).toEqual(['all', ...CAPABILITIES]);
      await submit(form(opened), typed(capability, 'export'));
      expect(lastCall(actions.savePolicyAction).capability).toBe('export');
    });

    it('CONTROL-39915E5B4D5D the Applies-to select picks who the policy is about and shows the matching role or member picker', async () => {
      const opened = await newPolicyDialog();
      const subject = formField(opened, t('trust.appliesTo'), 'subjectKind');
      expect(subject.props.value).toBe('everyone');
      expect(optionValues(subject)).toEqual(['everyone', 'ai', 'role', 'member']);
      const labels = (tree: ReactNode) => nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'label').map((node) => (node.props.children as unknown[])[0]);
      expect(labels(opened)).not.toContain(t('trust.role'));
      expect(labels(opened)).not.toContain(t('trust.member'));

      change(subject, 'role');
      const asRole = screen();
      expect(formField(asRole, t('trust.appliesTo'), 'subjectKind').props.value).toBe('role');
      expect(labels(asRole)).toContain(t('trust.role'));
      expect(labels(asRole)).not.toContain(t('trust.member'));

      change(formField(asRole, t('trust.appliesTo'), 'subjectKind'), 'ai');
      const asAi = screen();
      expect(labels(asAi)).not.toContain(t('trust.role'));
      await submit(form(asAi), { name: 'Bubaly asks first' });
      expect(lastCall(actions.savePolicyAction)).toMatchObject({ subjectKind: 'ai', subjectRole: null, subjectMemberId: null });
    });

    it('CONTROL-ABFA24F9F3D1 the Effect select sets what the policy does, and only "require approval" asks how many approvals', async () => {
      const opened = await newPolicyDialog();
      const effect = formField(opened, t('trust.effect'), 'effect');
      expect(effect.props.value).toBe('require_approval');
      expect(optionValues(effect)).toEqual(['allow', 'auto_approve', 'require_approval', 'deny']);
      const labels = (tree: ReactNode) => nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'label').map((node) => (node.props.children as unknown[])[0]);
      expect(labels(opened)).toContain(t('trust.approvalModel'));
      expect(labels(opened)).toContain(t('trust.atLeastThisMany'));

      change(effect, 'deny');
      const denying = screen();
      expect(formField(denying, t('trust.effect'), 'effect').props.value).toBe('deny');
      expect(labels(denying)).not.toContain(t('trust.approvalModel'));
      expect(labels(denying)).not.toContain(t('trust.atLeastThisMany'));
      await submit(form(denying), { name: 'No exports' });
      expect(lastCall(actions.savePolicyAction).effect).toBe('deny');
    });

    it('CONTROL-AAFB9174BB7D the Role select names the role a role policy covers', async () => {
      const opened = await newPolicyDialog();
      change(formField(opened, t('trust.appliesTo'), 'subjectKind'), 'role');
      const asRole = screen();
      const role = formField(asRole, t('trust.role'), 'subjectRole');
      expect(role.type).toBe('select');
      expect(role.props.defaultValue).toBe('teen');
      expect(optionValues(role)).toEqual(['parent', 'adult', 'teen', 'child', 'caregiver', 'guest']);
      await submit(form(asRole), { name: 'Guests look only', ...typed(role, 'guest') });
      expect(lastCall(actions.savePolicyAction)).toMatchObject({ subjectKind: 'role', subjectRole: 'guest', subjectMemberId: null });
    });

    it('CONTROL-5AEC66FAF285 the Member select names the one person a member policy covers', async () => {
      const opened = await newPolicyDialog();
      change(formField(opened, t('trust.appliesTo'), 'subjectKind'), 'member');
      const asMember = screen();
      const member = formField(asMember, t('trust.member'), 'subjectMemberId');
      expect(member.type).toBe('select');
      expect(member.props.defaultValue).toBe(ADA.id);
      expect(optionValues(member)).toEqual([ADA.id, BEN.id, KIM.id]);
      expect(nodes(member.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node))).toEqual(['Ada', 'Ben', 'Kim']);
      await submit(form(asMember), { name: 'Kim asks first', ...typed(member, KIM.id) });
      expect(lastCall(actions.savePolicyAction)).toMatchObject({ subjectKind: 'member', subjectMemberId: KIM.id, subjectRole: null });
    });

    it('CONTROL-B27EFC28CACC the Approval model select offers the three models the engine enforces, and the one picked is saved', async () => {
      const opened = await newPolicyDialog();
      const model = formField(opened, t('trust.approvalModel'), 'approvalModel');
      expect(model.type).toBe('select');
      expect(model.props.defaultValue).toBe('single');
      expect(optionValues(model)).toEqual(['single', 'two_parent', 'consensus']);
      await submit(form(opened), { name: 'Everyone agrees', ...typed(model, 'consensus') });
      expect(lastCall(actions.savePolicyAction).approvalModel).toBe('consensus');
    });

    it('CONTROL-EFADFCD77E1A the "at least this many" field sets how many approvals are needed, between 1 and 5', async () => {
      const opened = await newPolicyDialog();
      const count = formField(opened, t('trust.atLeastThisMany'), 'requiredApprovals');
      expect(count.props).toMatchObject({ type: 'number', min: '1', max: '5', defaultValue: 1 });
      await submit(form(opened), { name: 'Three yeses', ...typed(count, '3') });
      expect(lastCall(actions.savePolicyAction).requiredApprovals).toBe(3);
    });

    it('CONTROL-54DAEDEBBF1D the Max amount field becomes a ceiling in cents, and blank leaves no ceiling', async () => {
      const opened = await newPolicyDialog();
      const amount = formField(opened, t('trust.maxAmount'), 'maxAmount');
      expect(amount.props).toMatchObject({ type: 'number', min: '0', defaultValue: '' });
      await submit(form(opened), { name: 'Small buys', ...typed(amount, '19.99') });
      expect(lastCall(actions.savePolicyAction).conditions).toEqual({ maxAmountCents: 1999 });
    });

    it('CONTROL-A92D1411B4D6 the Min AI confidence field is saved as a share of one, capped at 100%', async () => {
      const opened = await newPolicyDialog();
      const confidence = formField(opened, t('trust.minAiConfidence'), 'minConfidence');
      expect(confidence.props).toMatchObject({ type: 'number', min: '0', max: '100', defaultValue: '' });
      actions.savePolicyAction.mockResolvedValueOnce({ ok: false, error: 'not yet' });
      await submit(form(opened), { name: 'Sure things', ...typed(confidence, '85') });
      expect(lastCall(actions.savePolicyAction).conditions).toEqual({ minConfidence: 0.85 });
      await submit(form(screen()), { name: 'Sure things', ...typed(confidence, '140') });
      expect(lastCall(actions.savePolicyAction).conditions).toEqual({ minConfidence: 1 });
    });

    it('CONTROL-A1F9517A114F the Time from field opens the window a policy applies in', async () => {
      const opened = await newPolicyDialog();
      const from = formField(opened, t('trust.timeFrom'), 'timeStart');
      const to = formField(opened, t('trust.timeTo'), 'timeEnd');
      expect(from.props).toMatchObject({ type: 'time', defaultValue: '' });
      await submit(form(opened), { name: 'School hours', ...typed(from, '07:45'), ...typed(to, '15:30') });
      expect(lastCall(actions.savePolicyAction).conditions).toMatchObject({ timeStart: '07:45' });
    });

    it('CONTROL-010FF78B3568 the Time to field closes the window a policy applies in', async () => {
      const opened = await newPolicyDialog();
      const from = formField(opened, t('trust.timeFrom'), 'timeStart');
      const to = formField(opened, t('trust.timeTo'), 'timeEnd');
      expect(to.props).toMatchObject({ type: 'time', defaultValue: '' });
      await submit(form(opened), { name: 'Overnight', ...typed(from, '22:00'), ...typed(to, '06:15') });
      expect(lastCall(actions.savePolicyAction).conditions).toEqual({ timeStart: '22:00', timeEnd: '06:15' });
    });

    it('a time window with only one end is refused, not saved without a window', async () => {
      const opened = await newPolicyDialog();
      const from = formField(opened, t('trust.timeFrom'), 'timeStart');
      const to = formField(opened, t('trust.timeTo'), 'timeEnd');

      await submit(form(opened), { name: 'School hours', ...typed(from, '07:45') });
      await submit(form(screen()), { name: 'School hours', ...typed(to, '15:30') });
      expect(actions.savePolicyAction).not.toHaveBeenCalled();
      expect(h.toasts.error).toEqual([t('trustModule.pickBothTimes'), t('trustModule.pickBothTimes')]);
      expect(t('trustModule.pickBothTimes')).not.toBe('trustModule.pickBothTimes');
      expect(dialogTitles(screen())).toEqual([t('trustModule.newPolicy')]);
      expect(h.pageRefreshes).toBe(0);

      await submit(form(screen()), { name: 'School hours', ...typed(from, '07:45'), ...typed(to, '15:30') });
      expect(lastCall(actions.savePolicyAction).conditions).toEqual({ timeStart: '07:45', timeEnd: '15:30' });
    });

    it('CONTROL-D8FD3FAB13B4 the Priority field sets which policy wins', async () => {
      const opened = await newPolicyDialog();
      const priority = formField(opened, t('trust.priorityHigherWins'), 'priority');
      expect(priority.props).toMatchObject({ type: 'number', min: '0', max: '1000', defaultValue: 100 });
      await submit(form(opened), { name: 'Top rule', ...typed(priority, '640') });
      expect(lastCall(actions.savePolicyAction).priority).toBe(640);
    });

    it('CONTROL-2F158E9CBEC8 Cancel closes the form without saving', async () => {
      const opened = await newPolicyDialog();
      const cancel = byName(only(dialogs(opened), 'dialog'), t('trust.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.savePolicyAction).not.toHaveBeenCalled();
      expect(h.pageRefreshes).toBe(0);
    });

    it('CONTROL-31B89A574783 the Create Policy button is the form\'s submit, and shows Saving and locks while the save runs', async () => {
      const opened = await newPolicyDialog();
      const create = byName(form(opened), t('trustModule.createPolicy'), 'button');
      expect(create.props.type).toBe('submit');
      expect(create.props.disabled).toBe(false);

      const running = deferred<Result>();
      actions.savePolicyAction.mockReturnValueOnce(running.promise);
      const saving = submit(form(opened), { name: 'Weekend rides' });
      await settle();
      const busy = byName(form(screen()), t('trustModule.saving'), 'button');
      expect(busy.props.type).toBe('submit');
      expect(busy.props.disabled).toBe(true);
      // A second submit while the first is in flight sends nothing.
      await submit(form(screen()), { name: 'Weekend rides' });
      expect(actions.savePolicyAction).toHaveBeenCalledTimes(1);
      running.resolve({ ok: true });
      await saving;
      expect(dialogs(screen())).toHaveLength(0);
    });
  });

  // ── permissions ────────────────────────────────────────────────────────────

  describe('the permissions tab', () => {
    it('CONTROL-3D6C317477D0 shows the first member\'s matrix: eight domains by four capabilities, read-only for a non-manager', async () => {
      const tree = await openTab(TAB.permissions);
      expect(nodes(tree).filter((node) => node.type === 'th').map((node) => text(node)))
        .toEqual([t('trust.domain'), ...CAPS.map((c) => t(`trustCapability.${c}`))]);
      expect(nodes(tree).filter((node) => node.type === 'tr')).toHaveLength(9);
      // Ada is a parent: every cell is an allowed role default, and pressable.
      const cells = buttonsIn(only(nodes(tree).filter((node) => node.type === 'tbody'), 'tbody'));
      expect(cells).toHaveLength(32);
      expect(new Set(cells.map((node) => node.props.title))).toEqual(new Set([t('trust.roleDefaultState', { state: t('trustState.allow') })]));
      expect(cells.filter((node) => node.props.disabled)).toHaveLength(0);

      canManage = false;
      const readOnly = buttonsIn(only(nodes(screen()).filter((node) => node.type === 'tbody'), 'tbody'));
      expect(readOnly).toHaveLength(32);
      expect(readOnly.filter((node) => !node.props.disabled)).toHaveLength(0);
      await click(readOnly[0]);
      expect(actions.setPermissionGrantAction).not.toHaveBeenCalled();
    });

    it('CONTROL-9497AD78C8B1 a member chip switches the matrix, and what is changed next, to that member', async () => {
      data.grants = [{ id: 'g-1', member_id: KIM.id, domain: 'chores', capability: 'approve', effect: 'allow' }];
      const tree = await openTab(TAB.permissions);
      const chips = [/Ada \(parent\)$/, /Ben \(adult\)$/, /Kim \(teen\)$/].map((name) => byName(tree, name, 'button'));
      expect(chips[0].props.className).toContain('border-brand/50');
      expect(chips[2].props.className).not.toContain('border-brand/50');
      // Ada's row: a parent may approve chores by default; Kim's grant is not hers.
      expect(cell(tree, 'chores', 'approve').props.title).toBe(t('trust.roleDefaultState', { state: t('trustState.allow') }));

      await click(chips[2]);
      const kims = screen();
      expect(byName(kims, /Kim \(teen\)$/, 'button').props.className).toContain('border-brand/50');
      expect(byName(kims, /Ada \(parent\)$/, 'button').props.className).not.toContain('border-brand/50');
      // Kim's row: her explicit grant, a teen's blocked default, and a sensitive domain needing approval.
      expect(cell(kims, 'chores', 'approve').props.title).toBe(t('trust.overrideState', { state: t('trustState.allow') }));
      expect(cell(kims, 'chores', 'automate').props.title).toBe(t('trust.roleDefaultState', { state: t('trustState.deny') }));
      expect(cell(kims, 'medical', 'edit').props.title).toBe(t('trust.roleDefaultState', { state: t('trustState.approval') }));
      expect(cell(kims, 'medical', 'view').props.title).toBe(t('trust.roleDefaultState', { state: t('trustState.allow') }));

      await click(cell(kims, 'shopping', 'edit'));
      expect(actions.setPermissionGrantAction.mock.calls).toEqual([[{ memberId: KIM.id, domain: 'shopping', capability: 'edit', effect: 'allow' }]]);
    });

    it('CONTROL-ADB2C03AB740 a cell steps that grant from role default to allow, to deny, and back to the default', async () => {
      await openTab(TAB.permissions);
      await click(byName(screen(), /Ben \(adult\)$/, 'button'));

      // No grant yet → allow, locked while it saves.
      const running = deferred<Result>();
      actions.setPermissionGrantAction.mockReturnValueOnce(running.promise);
      const stepping = click(cell(screen(), 'documents', 'automate'));
      await settle();
      expect(actions.setPermissionGrantAction.mock.calls).toEqual([[{ memberId: BEN.id, domain: 'documents', capability: 'automate', effect: 'allow' }]]);
      expect(cell(screen(), 'documents', 'automate').props.disabled).toBe(true);
      expect(cell(screen(), 'documents', 'approve').props.disabled).toBe(false);
      // A press on another cell while one is saving is ignored.
      await click(cell(screen(), 'documents', 'approve'));
      expect(actions.setPermissionGrantAction).toHaveBeenCalledTimes(1);
      running.resolve({ ok: true });
      await stepping;
      expect(cell(screen(), 'documents', 'automate').props.disabled).toBe(false);
      expect(h.pageRefreshes).toBe(1);

      // The page re-reads with the grant: the cell shows the override, and the next press denies.
      data.grants = [{ id: 'g-1', member_id: BEN.id, domain: 'documents', capability: 'automate', effect: 'allow' }];
      expect(cell(screen(), 'documents', 'automate').props.title).toBe(t('trust.overrideState', { state: t('trustState.allow') }));
      await click(cell(screen(), 'documents', 'automate'));
      expect(lastCall(actions.setPermissionGrantAction)).toEqual({ memberId: BEN.id, domain: 'documents', capability: 'automate', effect: 'deny' });

      // Denied → the press after that clears the override.
      data.grants = [{ id: 'g-1', member_id: BEN.id, domain: 'documents', capability: 'automate', effect: 'deny' }];
      expect(cell(screen(), 'documents', 'automate').props.title).toBe(t('trust.overrideState', { state: t('trustState.deny') }));
      await click(cell(screen(), 'documents', 'automate'));
      expect(lastCall(actions.setPermissionGrantAction)).toEqual({ memberId: BEN.id, domain: 'documents', capability: 'automate', effect: 'clear' });
      expect(h.pageRefreshes).toBe(3);

      actions.setPermissionGrantAction.mockResolvedValueOnce({ ok: false, error: 'Only a parent or adult can do that.' });
      await click(cell(screen(), 'documents', 'automate'));
      actions.setPermissionGrantAction.mockResolvedValueOnce({ ok: false });
      await click(cell(screen(), 'documents', 'automate'));
      expect(h.toasts.error).toEqual(['Only a parent or adult can do that.', t('trustModule.couldNot.update')]);
      expect(h.pageRefreshes).toBe(3);
    });
  });

  // ── delegations ────────────────────────────────────────────────────────────

  describe('the delegations tab', () => {
    it('CONTROL-8A11D9BF643D lists who handed what to whom and until when, and says so when there are none', async () => {
      const empty = await openTab(TAB.delegations);
      expect(has(empty, t('trust.noActiveDelegations'))).toBe(true);

      data.delegations = [DELEGATION_SOON, DELEGATION_LATER];
      const tree = screen();
      expect(has(tree, t('trust.noActiveDelegations'))).toBe(false);
      expect(has(tree, 'Ada → Ben')).toBe(true);
      expect(has(tree, `${t('trustDomain.medical')}, ${t('trustDomain.schoolForms')} · Business trip`)).toBe(true);
      expect(has(tree, `${t('trust.hoursLeft', { count: 5 })} ${t('trust.expires')} ${when(DELEGATION_SOON.expires_at)}`)).toBe(true);
      expect(has(tree, 'Ben → Kim')).toBe(true);
      expect(has(tree, t('trustModule.allDelegableDomains'))).toBe(true);
      expect(has(tree, `${t('trust.daysLeft', { count: 3 })} ${t('trust.expires')} ${when(DELEGATION_LATER.expires_at)}`)).toBe(true);

      // A non-manager reads the rows and can neither revoke nor add.
      canManage = false;
      const asTeen = screen();
      expect(has(asTeen, 'Ada → Ben')).toBe(true);
      expect(buttonsIn(asTeen).filter((node) => !String(node.props.className ?? '').includes('tab-item'))).toHaveLength(0);
    });

    it('CONTROL-B281B53F8CA5 the New Delegation button opens the delegation form, for a manager only', async () => {
      await openTab(TAB.delegations);
      expect(dialogs(screen())).toHaveLength(0);
      const opened = await newDelegationDialog();
      expect(dialogTitles(opened)).toEqual([t('trust.newDelegation')]);
      expect(actions.createDelegationAction).not.toHaveBeenCalled();

      resetHookSlots(h.hooks);
      canManage = false;
      expect(allByName(await openTab(TAB.delegations), t('trust.newDelegation'), 'button')).toHaveLength(0);
    });

    it('CONTROL-6AF2D3AB3042 the row button revokes that delegation, locks while it runs, and says so when it fails', async () => {
      data.delegations = [DELEGATION_SOON, DELEGATION_LATER];
      await openTab(TAB.delegations);

      const running = deferred<Result>();
      actions.revokeDelegationAction.mockReturnValueOnce(running.promise);
      const revoking = click(rowButton(screen(), 'Ben → Kim'));
      await settle();
      expect(actions.revokeDelegationAction.mock.calls).toEqual([[{ id: DELEGATION_LATER.id }]]);
      expect(rowButton(screen(), 'Ben → Kim').props.disabled).toBe(true);
      expect(rowButton(screen(), 'Ada → Ben').props.disabled).toBe(false);
      running.resolve({ ok: true });
      await revoking;
      expect(h.toasts.success).toEqual([t('trustModule.delegationRevoked')]);
      expect(h.pageRefreshes).toBe(1);
      // The page's next read drops the row.
      data.delegations = [DELEGATION_SOON];
      expect(has(screen(), 'Ben → Kim')).toBe(false);

      actions.revokeDelegationAction.mockResolvedValueOnce({ ok: false, error: 'We could not revoke that delegation.' });
      await click(rowButton(screen(), 'Ada → Ben'));
      expect(lastCall(actions.revokeDelegationAction)).toEqual({ id: DELEGATION_SOON.id });
      actions.revokeDelegationAction.mockResolvedValueOnce({ ok: false });
      await click(rowButton(screen(), 'Ada → Ben'));
      expect(h.toasts.error).toEqual(['We could not revoke that delegation.', t('trustModule.couldNot.revoke')]);
      expect(h.toasts.success).toHaveLength(1);
      expect(h.pageRefreshes).toBe(1);
      expect(has(screen(), 'Ada → Ben')).toBe(true);
    });
  });

  describe('the delegation form', () => {
    it('CONTROL-0C000EFE7843 a created delegation closes the form and re-reads the page', async () => {
      const opened = await newDelegationDialog();
      const expires = expiryBox(opened);
      await submit(form(opened), typed(expires, EXPIRY_BOX));
      expect(actions.createDelegationAction).toHaveBeenCalledTimes(1);
      expect(dialogs(screen())).toHaveLength(0);
      expect(h.pageRefreshes).toBe(1);
      data.delegations = [DELEGATION_SOON];
      expect(has(screen(), 'Ada → Ben')).toBe(true);
    });

    it('CONTROL-F93F767189B0 the dialog is titled New Delegation and closes from its own close control without creating', async () => {
      const opened = await newDelegationDialog();
      const dialog = only(dialogs(opened), 'dialog');
      expect(dialog.props['aria-label']).toBe(t('trust.newDelegation'));
      (dialog.props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.createDelegationAction).not.toHaveBeenCalled();
      expect(h.pageRefreshes).toBe(0);
    });

    it('CONTROL-E4B4CAE54736 submitting delegates from the first member to the second, and refuses without an expiry or with a refusal from the server', async () => {
      const opened = await newDelegationDialog();
      const expires = expiryBox(opened);

      await submit(form(opened));
      expect(h.toasts.error).toEqual([t('trustModule.pickAnExpiry')]);
      expect(actions.createDelegationAction).not.toHaveBeenCalled();
      expect(dialogs(screen())).toHaveLength(1);

      actions.createDelegationAction.mockResolvedValueOnce({ ok: false, error: 'Pick a future expiry.' });
      await submit(form(screen()), typed(expires, EXPIRY_BOX));
      actions.createDelegationAction.mockResolvedValueOnce({ ok: false });
      await submit(form(screen()), typed(expires, EXPIRY_BOX));
      expect(h.toasts.error).toEqual([t('trustModule.pickAnExpiry'), 'Pick a future expiry.', t('trustModule.couldNot.create')]);
      expect(dialogs(screen())).toHaveLength(1);
      expect(h.pageRefreshes).toBe(0);

      await submit(form(screen()), typed(expires, EXPIRY_BOX));
      expect(lastCall(actions.createDelegationAction)).toMatchObject({ fromMemberId: ADA.id, toMemberId: BEN.id, domains: [], reason: '' });
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-6A02272FB052 the From select names whose authority is handed over', async () => {
      const opened = await newDelegationDialog();
      const from = formField(opened, t('trust.from'), 'from');
      expect(from.type).toBe('select');
      expect(from.props.defaultValue).toBe(ADA.id);
      expect(optionValues(from)).toEqual([ADA.id, BEN.id, KIM.id]);
      await submit(form(opened), { ...typed(from, KIM.id), expiresAt: EXPIRY_BOX });
      expect(lastCall(actions.createDelegationAction)).toMatchObject({ fromMemberId: KIM.id, toMemberId: BEN.id });
    });

    it('CONTROL-62D6F20B9CA6 the second member select names who receives it', async () => {
      const opened = await newDelegationDialog();
      const selects = nodes(form(opened).props.children as ReactNode).filter((node) => node.type === 'select');
      expect(selects.map((node) => node.props.name)).toEqual(['from', 'to']);
      const to = selects[1];
      expect(to.props.defaultValue).toBe(BEN.id);
      expect(optionValues(to)).toEqual([ADA.id, BEN.id, KIM.id]);
      await submit(form(opened), { ...typed(to, KIM.id), expiresAt: EXPIRY_BOX });
      expect(lastCall(actions.createDelegationAction)).toMatchObject({ fromMemberId: ADA.id, toMemberId: KIM.id });
    });

    it('CONTROL-F270257ACFDD a domain chip adds that domain to the delegation and a second press takes it out', async () => {
      const opened = await newDelegationDialog();
      const chip = (tree: ReactNode, domain: string) => byName(form(tree), t(`trustDomain.${domain}`), 'button');
      const offered = ['transportation', 'medical', 'calendar', 'chores', 'shopping', 'mealPlanning', 'schoolForms', 'pets'];
      expect(offered.map((d) => chip(opened, d).props.type)).toEqual(offered.map(() => 'button'));
      expect(chip(opened, 'medical').props.className).not.toContain('border-brand/50');

      await click(chip(opened, 'medical'));
      await click(chip(screen(), 'pets'));
      await click(chip(screen(), 'mealPlanning'));
      expect(chip(screen(), 'medical').props.className).toContain('border-brand/50');
      expect(chip(screen(), 'chores').props.className).not.toContain('border-brand/50');
      await click(chip(screen(), 'medical'));
      expect(chip(screen(), 'medical').props.className).not.toContain('border-brand/50');

      await submit(form(screen()), { expiresAt: EXPIRY_BOX });
      expect(lastCall(actions.createDelegationAction).domains).toEqual(['pets', 'meal_planning']);
    });

    it('CONTROL-00BEEA16D76B the Reason field is saved with the delegation, trimmed', async () => {
      const opened = await newDelegationDialog();
      const reason = formField(opened, t('trust.reason'), 'reason');
      expect(reason.type).toBe('input');
      await submit(form(opened), { ...typed(reason, '  Hospital stay '), expiresAt: EXPIRY_BOX });
      expect(lastCall(actions.createDelegationAction).reason).toBe('Hospital stay');
    });

    it('CONTROL-5292FC7F33B4 the expiry box is a date-and-time input whose value is sent as an instant', async () => {
      const opened = await newDelegationDialog();
      const expires = expiryBox(opened);
      expect(expires.type).toBe('input');
      expect(expires.props.type).toBe('datetime-local');
      await submit(form(opened), typed(expires, EXPIRY_BOX));
      const sent = String(lastCall(actions.createDelegationAction).expiresAt);
      expect(sent).toMatch(/^2027-01-0[456]T\d{2}:30:00\.000Z$/);
      expect(new Date(sent).toISOString()).toBe(sent);
    });

    it('the expiry typed in the box is a time on the family\'s clock, the one the list shows it on', async () => {
      // 09:30 in the box is 09:30 where the family lives, whatever zone the device is in.
      for (const [zone, instant] of [
        ['America/New_York', '2027-01-05T14:30:00.000Z'],
        ['Asia/Tokyo', '2027-01-05T00:30:00.000Z'],
        ['UTC', '2027-01-05T09:30:00.000Z'],
      ] as const) {
        h.timeZone = zone;
        const opened = await newDelegationDialog();
        await submit(form(opened), typed(expiryBox(opened), EXPIRY_BOX));
        expect(lastCall(actions.createDelegationAction).expiresAt).toBe(instant);
        // Read back on the same clock, the row shows the hour that was typed.
        expect(createFormat('en-US', t, zone).fmtDate(instant, 'MMM d, h:mm a')).toBe('Jan 5, 9:30 AM');
      }
    });

    it('CONTROL-56FE64A4C4D9 Cancel closes the form without creating', async () => {
      const opened = await newDelegationDialog();
      const cancel = byName(only(dialogs(opened), 'dialog'), t('trust.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(actions.createDelegationAction).not.toHaveBeenCalled();
      expect(h.pageRefreshes).toBe(0);
    });

    it('CONTROL-0146238CDE24 the Delegate button is the form\'s submit, and shows Creating and locks while it runs', async () => {
      const opened = await newDelegationDialog();
      const create = byName(form(opened), t('trustCapability.delegate'), 'button');
      expect(create.props.type).toBe('submit');
      expect(create.props.disabled).toBe(false);

      const running = deferred<Result>();
      actions.createDelegationAction.mockReturnValueOnce(running.promise);
      const creating = submit(form(opened), { expiresAt: EXPIRY_BOX });
      await settle();
      const busy = byName(form(screen()), t('trustModule.creating'), 'button');
      expect(busy.props.type).toBe('submit');
      expect(busy.props.disabled).toBe(true);
      await submit(form(screen()), { expiresAt: EXPIRY_BOX });
      expect(actions.createDelegationAction).toHaveBeenCalledTimes(1);
      running.resolve({ ok: true });
      await creating;
      expect(dialogs(screen())).toHaveLength(0);
    });
  });

  // ── emergency ──────────────────────────────────────────────────────────────

  describe('the emergency tab', () => {
    const activate = (tree: ReactNode) => byName(tree, t('trust.activateEmergencyMode'), 'button');
    const chip = (tree: ReactNode, domain: string) => only(
      buttonsIn(tree).filter((node) => node.props.type === 'button' && text(node) === t(`trustDomain.${domain}`)), `chip ${domain}`);

    it('CONTROL-9F80664C2FC9 shows each open emergency instead of the form, the form to a manager when none is open, and a lock to anyone else', async () => {
      const idle = await openTab(TAB.emergency);
      expect(has(idle, t('trust.emergencyOperationsMode'))).toBe(true);
      expect(activate(idle).props.disabled).toBe(false);

      data.emergencies = [MEDICAL, WEATHER];
      const active = screen();
      expect(allByName(active, t('trust.activateEmergencyMode'), 'button')).toHaveLength(0);
      expect(has(active, t('trust.emergencyModeIsActive'))).toBe(true);
      expect(has(active, `${t('trustModule.emergencyKind.medical')} ${t('trust.since')} ${when(MEDICAL.activated_at)}`)).toBe(true);
      expect(has(active, `${t('trustModule.elevated')} ${t('trustDomain.medical')}, ${t('trustDomain.phoneCalls')}`)).toBe(true);
      expect(has(active, `${t('trust.endsOnItsOwn')} ${when(MEDICAL.expires_at)}`)).toBe(true);
      expect(has(active, `${t('trustModule.emergencyKind.severeWeather')} ${t('trust.since')} ${when(WEATHER.activated_at)}`)).toBe(true);
      expect(allByName(active, t('trust.endEmergencyMode'), 'button')).toHaveLength(2);

      canManage = false;
      expect(allByName(screen(), t('trust.endEmergencyMode'), 'button')).toHaveLength(0);
      data.emergencies = [];
      const locked = screen();
      expect(has(locked, t('trust.onlyAParentOrAdultCan'))).toBe(true);
      expect(allByName(locked, t('trust.activateEmergencyMode'), 'button')).toHaveLength(0);
      expect(nodes(locked).filter((node) => node.type === 'select')).toHaveLength(0);
    });

    it('CONTROL-097A34AE6321 End emergency mode ends that session, locks while it runs, and says so when it fails', async () => {
      data.emergencies = [MEDICAL, WEATHER];
      await openTab(TAB.emergency);
      const ends = (tree: ReactNode) => allByName(tree, t('trust.endEmergencyMode'), 'button');
      expect(ends(screen())).toHaveLength(2);

      const running = deferred<Result>();
      actions.endEmergencyAction.mockReturnValueOnce(running.promise);
      const ending = click(ends(screen())[1]);
      await settle();
      expect(actions.endEmergencyAction.mock.calls).toEqual([[{ id: WEATHER.id }]]);
      expect(ends(screen()).map((node) => node.props.disabled)).toEqual([true, true]);
      // A press while one is ending sends nothing.
      await click(ends(screen())[0]);
      expect(actions.endEmergencyAction).toHaveBeenCalledTimes(1);
      running.resolve({ ok: true });
      await ending;
      expect(ends(screen()).map((node) => node.props.disabled)).toEqual([false, false]);
      expect(h.toasts.success).toEqual([t('trustModule.emergencyModeEnded')]);
      expect(h.pageRefreshes).toBe(1);
      // The page's next read has one session left.
      data.emergencies = [MEDICAL];
      expect(ends(screen())).toHaveLength(1);

      actions.endEmergencyAction.mockResolvedValueOnce({ ok: false, error: 'We could not end that emergency.' });
      await click(ends(screen())[0]);
      expect(lastCall(actions.endEmergencyAction)).toEqual({ id: MEDICAL.id });
      actions.endEmergencyAction.mockResolvedValueOnce({ ok: false });
      await click(ends(screen())[0]);
      expect(h.toasts.error).toEqual(['We could not end that emergency.', t('trustModule.couldNot.end')]);
      expect(h.toasts.success).toHaveLength(1);
      expect(h.pageRefreshes).toBe(1);
    });

    it('CONTROL-31F96F362A68 the Type select picks the kind of emergency that is activated', async () => {
      const tree = await openTab(TAB.emergency);
      const kind = only(nodes(tree).filter((node) => node.type === 'select'), 'type select');
      expect(kind.props['aria-label']).toBe(t('fieldName.type'));
      expect(kind.props.value).toBe('medical');
      expect(optionValues(kind)).toEqual(['medical', 'missing_person', 'severe_weather', 'natural_disaster', 'vehicle_accident', 'general']);
      expect(nodes(kind.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node)).slice(0, 2))
        .toEqual([t('trustModule.emergencyKind.medical'), t('trustModule.emergencyKind.missingPerson')]);

      change(kind, 'vehicle_accident');
      const picked = screen();
      expect(only(nodes(picked).filter((node) => node.type === 'select'), 'type select').props.value).toBe('vehicle_accident');
      await click(activate(picked));
      expect(lastCall(actions.activateEmergencyAction).kind).toBe('vehicle_accident');
    });

    it('CONTROL-ADD56CC31171 a domain chip adds or removes a domain to elevate, and Activate waits for at least one', async () => {
      const tree = await openTab(TAB.emergency);
      const offered = ['medical', 'transportation', 'phoneCalls', 'documents', 'calendar', 'finances', 'emergency'];
      const lit = (t2: ReactNode) => offered.filter((d) => String(chip(t2, d).props.className).includes('border-rose-500/50'));
      expect(lit(tree)).toEqual(['medical', 'transportation', 'phoneCalls', 'documents']);

      await click(chip(tree, 'documents'));
      await click(chip(screen(), 'finances'));
      expect(lit(screen())).toEqual(['medical', 'transportation', 'phoneCalls', 'finances']);
      await click(activate(screen()));
      expect(lastCall(actions.activateEmergencyAction).elevatedDomains).toEqual(['medical', 'transportation', 'phone_calls', 'finances']);

      for (const d of lit(screen())) await click(chip(screen(), d));
      expect(lit(screen())).toEqual([]);
      expect(activate(screen()).props.disabled).toBe(true);
      await click(chip(screen(), 'emergency'));
      expect(activate(screen()).props.disabled).toBe(false);
    });

    it('CONTROL-7B6DD8B1378B Activate starts emergency mode with the kind and domains shown, locks while it runs, and says so when it fails', async () => {
      await openTab(TAB.emergency);

      const running = deferred<Result>();
      actions.activateEmergencyAction.mockReturnValueOnce(running.promise);
      const activating = click(activate(screen()));
      await settle();
      expect(actions.activateEmergencyAction.mock.calls).toEqual([[{ kind: 'medical', reason: undefined, elevatedDomains: ['medical', 'transportation', 'phone_calls', 'documents'] }]]);
      expect(activate(screen()).props.disabled).toBe(true);
      await click(activate(screen()));
      expect(actions.activateEmergencyAction).toHaveBeenCalledTimes(1);
      running.resolve({ ok: true });
      await activating;
      expect(activate(screen()).props.disabled).toBe(false);
      expect(h.toasts.success).toEqual([t('trustModule.emergencyModeActivated')]);
      expect(h.pageRefreshes).toBe(1);
      // The page's next read carries the session: the tab and the banner both show it.
      data.emergencies = [MEDICAL];
      const active = screen();
      expect(has(active, t('trust.emergencyModeIsActive'))).toBe(true);
      expect(has(active, `${t('trust.emergencyModeActive')} ${t('trustModule.emergencyKind.medical')}`)).toBe(true);

      data.emergencies = [];
      actions.activateEmergencyAction.mockResolvedValueOnce({ ok: false, error: 'An emergency is already active.' });
      await click(activate(screen()));
      actions.activateEmergencyAction.mockResolvedValueOnce({ ok: false });
      await click(activate(screen()));
      expect(h.toasts.error).toEqual(['An emergency is already active.', t('trustModule.couldNot.activate')]);
      expect(h.toasts.success).toHaveLength(1);
      expect(h.pageRefreshes).toBe(1);
    });
  });

  // ── audit ──────────────────────────────────────────────────────────────────

  describe('the audit tab', () => {
    it('CONTROL-DCF79C078B16 lists each decision with who, where and when; a ledger that could not be read is an error with a retry, not an empty one', async () => {
      const empty = await openTab(TAB.audit);
      expect(has(empty, t('trust.noActivityYet'))).toBe(true);

      data.policies = [RIDES];
      data.audit = [
        { id: 'au-1', actor_kind: 'member', actor_id: KIM.id, domain: 'transportation', capability: 'create', decision: 'require_approval', reason: 'Needs a parent', policy_id: null, confidence: null, created_at: '2026-12-18T08:15:00Z' },
        { id: 'au-2', actor_kind: 'ai_agent', actor_id: 'concierge', domain: 'phone_calls', capability: 'automate', decision: 'emergency_override', reason: 'Emergency mode was on', policy_id: null, confidence: 0.92, created_at: '2026-12-17T23:50:00Z' },
        { id: 'au-3', actor_kind: 'member', actor_id: 'm-gone', domain: null, capability: 'create', decision: 'allow', reason: 'ignored', policy_id: RIDES.id, confidence: null, created_at: '2026-12-16T12:00:00Z' },
      ];
      const tree = screen();
      expect(has(tree, t('trust.noActivityYet'))).toBe(false);
      expect(has(tree, `${t('trustModule.decision.requireApproval')}Needs a parentKim · ${t('trustDomain.transportation')} · ${when('2026-12-18T08:15:00Z')}`)).toBe(true);
      expect(has(tree, `${t('trustModule.decision.emergencyOverride')}Emergency mode was onAI · concierge · ${t('trustDomain.phoneCalls')} · 92% · ${when('2026-12-17T23:50:00Z')}`)).toBe(true);
      // A decision that cites a policy the family holds is explained by that policy, by name.
      expect(has(tree, `${t('trustModule.decision.allow')}Allowed by the household policy “${RIDES.name}”.${t('trust.member')} · ${when('2026-12-16T12:00:00Z')}`)).toBe(true);

      data.auditError = 'We could not read the trust ledger.';
      const failed = screen();
      expect(alerts(failed).map((node) => text(node))).toEqual(['We could not read the trust ledger.Try again']);
      expect(has(failed, 'Needs a parent')).toBe(false);
      expect(has(failed, t('trust.noActivityYet'))).toBe(false);
      await click(byName(failed, 'Try again'));
      expect(h.pageRefreshes).toBe(1);
    });
  });
});
