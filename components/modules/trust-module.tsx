'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ShieldCheck, Scale, Inbox, Users, Share2, Siren, ScrollText, Plus, Check, X,
  Trash2, Loader2, Lock, ChevronRight, Clock, Power, Activity,
} from 'lucide-react';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Avatar } from '@/components/ui/avatar';
import { PageHeader } from '@/components/app/page-header';
import { ErrorState } from '@/components/ui/states';
import { ApprovalCard } from '@/components/approvals/approval-card';
import { cn } from '@/lib/utils/cn';
import { toApprovalCardData, type TrustApproval } from '@/lib/approvals/card-data';
import { TrustActivityTab } from '@/components/modules/trust-activity-tab';
import type { BasedOn, TrustActivity } from '@/lib/trust/activity';
import {
  TRUST_DOMAINS, CAPABILITIES, DOMAIN_LABELS, CAPABILITY_LABELS,
  ROLE_DEFAULTS, type Capability, type TrustRole,
} from '@/lib/trust/engine';
import {
  savePolicyAction, togglePolicyAction, deletePolicyAction,
  setPermissionGrantAction, createDelegationAction, revokeDelegationAction,
  decideApprovalAction, activateEmergencyAction, endEmergencyAction,
} from '@/app/(app)/dashboard/trust/actions';
import { useLocale, usePlural, useTranslations } from '@/components/i18n/locale-provider';
import { explainTrustDecision, isAcceptedPolicy } from '@/lib/ai/explanation';
import { TrustSharingSection } from '@/components/modules/trust-sharing-section';
import type { LocaleCode } from '@/lib/i18n/locales';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { fromLocalInput } from '@/lib/time/local-input';
import type { Format } from '@/lib/utils/format';

// What a person reads for a grant's effect; the stored values stay identifiers.
const TRUST_STATE_KEYS: Record<string, string> = {
  allow: 'trustState.allow', approval: 'trustState.approval', require_approval: 'trustState.approval',
  deny: 'trustState.deny', auto_approve: 'trustState.autoApprove',
};

type Member = { id: string; name: string; role: string; color: string | null };
type Policy = {
  id: string; name: string; description: string | null; domain: string; capability: string;
  subject_kind: string; subject_role: string | null; subject_member_id: string | null;
  effect: string; conditions: Record<string, unknown>; approval_model: string;
  required_approvals: number; priority: number; enabled: boolean; is_system: boolean;
  created_at?: string | null;
};
type Grant = { id: string; member_id: string; domain: string; capability: string; effect: string };
type Delegation = { id: string; from_member_id: string; to_member_id: string; domains: string[]; reason: string | null; starts_at: string; expires_at: string };
type Approval = TrustApproval;
type Emergency = { id: string; kind: string; reason: string | null; elevated_domains: string[]; activated_at: string; expires_at?: string | null };
type Audit = { id: string; actor_kind: string; actor_id: string | null; domain: string | null; capability: string | null; decision: string; reason: string | null; policy_id?: string | null; confidence: number | null; created_at: string };

export type TrustData = {
  members: Member[]; policies: Policy[]; grants: Grant[]; delegations: Delegation[];
  approvals: Approval[]; emergencies: Emergency[]; audit: Audit[];
  /** M24 — the Activity tab's ledger, dials and read/withheld list; null when its read failed. */
  activity?: TrustActivity | null;
  /** Already-translated copy for that failure, so the tab fails closed instead of showing an empty ledger. */
  activityError?: string | null;
  /** Context slice names per APPROVAL id, for the card's "Based on" expander. */
  basedOn?: Record<string, BasedOn>;
  /** Already-translated copy when the trust ledger could not be read: the Audit tab says so rather than "No activity yet". */
  auditError?: string | null;
};

const EFFECT_STYLES: Record<string, string> = {
  allow: 'bg-green-500/15 text-green-400 border-green-500/30',
  auto_approve: 'bg-green-500/15 text-green-400 border-green-500/30',
  deny: 'bg-red-500/15 text-red-400 border-red-500/30',
  require_approval: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
};
// The engine's DOMAIN_LABELS / CAPABILITY_LABELS are English data; what a
// reader sees is the catalogue's word for the same value (audit C1-S9-114).
type Tr = (key: string, params?: Record<string, string | number>) => string;
const camel = (snake: string) => snake.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
function domainLabel(tr: Tr, domain: string): string {
  if (domain === 'all') return tr('trustModule.allDomains');
  return DOMAIN_LABELS[domain] ? tr(`trustDomain.${camel(domain)}`) : domain;
}
function capabilityLabel(tr: Tr, capability: string): string {
  return capability in CAPABILITY_LABELS ? tr(`trustCapability.${capability}`) : capability;
}
const EFFECTS = ['allow', 'auto_approve', 'deny', 'require_approval'];
const effectLabel = (tr: Tr, effect: string) => EFFECTS.includes(effect) ? tr(`trustModule.effect.${camel(effect)}`) : effect;
const DECISIONS = ['allow', 'auto_approve', 'approved', 'executed', 'deny', 'rejected', 'require_approval', 'emergency_override'];
const decisionLabel = (tr: Tr, decision: string) => DECISIONS.includes(decision) ? tr(`trustModule.decision.${camel(decision)}`) : decision.replace(/_/g, ' ');
const EMERGENCY_KINDS = ['medical', 'missing_person', 'severe_weather', 'natural_disaster', 'vehicle_accident', 'general'];
const emergencyKindLabel = (tr: Tr, kind: string) => EMERGENCY_KINDS.includes(kind) ? tr(`trustModule.emergencyKind.${camel(kind)}`) : kind.replace(/_/g, ' ');
const APPROVAL_MODELS = ['single', 'two_parent', 'first_available', 'consensus', 'sequential'];
const approvalModelLabel = (tr: Tr, model: string) => APPROVAL_MODELS.includes(model) ? tr(`trustModule.approvalModel.${camel(model)}`) : model.replace(/_/g, ' ');
const ROLES = ['parent', 'adult', 'teen', 'child', 'caregiver', 'guest'];
const roleLabel = (tr: Tr, role: string | null) => role && ROLES.includes(role) ? tr(`trustRole.${role}`) : (role ?? '—');

const DECISION_STYLES: Record<string, string> = {
  allow: 'text-green-400', auto_approve: 'text-green-400', approved: 'text-green-400', executed: 'text-green-400',
  deny: 'text-red-400', rejected: 'text-red-400',
  require_approval: 'text-amber-400', emergency_override: 'text-rose-400',
};

type Tab = 'approvals' | 'activity' | 'policies' | 'permissions' | 'delegations' | 'emergency' | 'audit';

function amountIn(locale: LocaleCode, cents: number | null) {
  if (cents == null) return null;
  return new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(cents / 100);
}
// In the family's zone (TIME-003), through the shared formatter.
const fmtWhenWith = (fmtDate: Format['fmtDate']) => (iso: string) => fmtDate(iso, 'MMM d, h:mm a');
/**
 * How long a delegation has left. FORWARD-facing, so it is not `fmtTimeAgo` —
 * and every rung was an English literal, which the hardcoded-locale scan cannot
 * see. The words come from the catalogue now; the caller supplies the translator.
 */
function timeLeftIn(t: (key: string, params?: Record<string, string | number>) => string) {
  return (iso: string) => {
    const ms = new Date(iso).getTime() - Date.now();
    if (ms <= 0) return t('trust.expired');
    const h = Math.floor(ms / 3_600_000);
    if (h < 1) return t('trust.minutesLeft', { count: Math.max(1, Math.round(ms / 60_000)) });
    if (h < 48) return t('trust.hoursLeft', { count: h });
    return t('trust.daysLeft', { count: Math.round(h / 24) });
  };
}

export function TrustModule({ data, canManage, needsYouHref }: { data: TrustData; canManage: boolean; needsYouHref?: string }) {
  const tr = useTranslations();
  const [tab, setTab] = useState<Tab>('approvals');
  const pendingApprovals = data.approvals.filter(a => a.status === 'pending');
  // Every open, unexpired session (the page reads only those), newest first.
  // Two managers can each have one open; the engine applies the union, so the
  // banner names each rather than the first row's domains.
  const openEmergencies = data.emergencies;

  const TABS: { key: Tab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }[] = [
    { key: 'approvals', label: tr('trustModule.tab.approvals'), icon: Inbox, badge: pendingApprovals.length || undefined },
    { key: 'activity', label: tr('trustActivity.activity'), icon: Activity },
    { key: 'policies', label: tr('trustModule.tab.policies'), icon: Scale },
    { key: 'permissions', label: tr('trustModule.tab.permissions'), icon: Users },
    { key: 'delegations', label: tr('trustModule.tab.delegations'), icon: Share2 },
    { key: 'emergency', label: tr('trustModule.tab.emergency'), icon: Siren },
    { key: 'audit', label: tr('trustModule.tab.audit'), icon: ScrollText },
  ];

  return (
    <div className="module-page">
      <PageHeader
        title={tr('trust.trustPermissions')}
        description={tr('trustModule.theHouseholdPolicyEngineThat')}
        action={<div className="hidden sm:flex items-center gap-1.5 rounded-full bg-brand/10 px-3 py-1.5 text-xs font-semibold text-brand-text"><ShieldCheck className="h-3.5 w-3.5" /> {tr('trust.trustEngine')}</div>}
      />

      {/* Emergency banner, one per open session */}
      {openEmergencies.map((emergency) => (
        <div key={emergency.id} className="mb-4 flex items-center gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4">
          <Siren className="h-5 w-5 flex-shrink-0 text-rose-400 animate-pulse" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-rose-300">{tr('trust.emergencyModeActive')} {emergencyKindLabel(tr, emergency.kind)}</p>
            <p className="text-xs text-muted">{tr('trust.permissionsAreTemporarilyElevatedFor')} {emergency.elevated_domains.map(d => domainLabel(tr, d)).join(', ')}{tr('trust.everyActionIsLogged')}</p>
          </div>
          {canManage && <EndEmergencyButton id={emergency.id} />}
        </div>
      ))}

      {/* Stat row */}
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: tr('trustModule.stat.pendingApprovals'), value: String(pendingApprovals.length), icon: Inbox, color: pendingApprovals.length ? 'text-amber-400' : 'text-muted' },
          { label: tr('trustModule.stat.activePolicies'), value: String(data.policies.filter(p => p.enabled).length), icon: Scale, color: 'text-brand-text' },
          { label: tr('trustModule.stat.activeDelegations'), value: String(data.delegations.length), icon: Share2, color: 'text-blue-400' },
          { label: tr('trustModule.stat.membersGoverned'), value: String(data.members.length), icon: Users, color: 'text-violet-400' },
        ].map(s => (
          <div key={s.label} className="rounded-2xl border border-border bg-surface/40 p-4">
            <s.icon className={cn('h-5 w-5', s.color)} />
            <div className="mt-2 text-2xl font-bold">{s.value}</div>
            <div className="text-[11px] text-muted">{s.label}</div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="tab-bar mb-5 overflow-x-auto no-scrollbar">
        {TABS.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={cn('tab-item whitespace-nowrap flex items-center gap-1.5', tab === t.key ? 'tab-item-active' : 'tab-item-inactive')}>
            <t.icon className="h-3.5 w-3.5" /> {t.label}
            {t.badge ? <span className="ml-0.5 rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white">{t.badge}</span> : null}
          </button>
        ))}
      </div>

      {tab === 'approvals' && <ApprovalsTab approvals={data.approvals} members={data.members} canManage={canManage} needsYouHref={needsYouHref} basedOn={data.basedOn} />}
      {tab === 'activity' && <TrustActivityTab activity={data.activity ?? null} error={data.activityError ?? null} policies={data.policies} />}
      {tab === 'policies' && <PoliciesTab policies={data.policies} members={data.members} canManage={canManage} />}
      {tab === 'permissions' && <PermissionsTab members={data.members} grants={data.grants} canManage={canManage} />}
      {tab === 'delegations' && <TrustSharingSection members={data.members} grants={data.grants} delegations={data.delegations} canManage={canManage} />}
      {tab === 'delegations' && <DelegationsTab delegations={data.delegations} members={data.members} canManage={canManage} />}
      {tab === 'emergency' && <EmergencyTab open={openEmergencies} canManage={canManage} />}
      {tab === 'audit' && <AuditTab audit={data.audit} error={data.auditError ?? null} members={data.members} policies={data.policies} />}
    </div>
  );
}

// ─── Approvals inbox ──────────────────────────────────────────────────────────
function ApprovalsTab({ approvals, members, canManage, needsYouHref, basedOn }: {
  approvals: Approval[];
  members: Member[];
  canManage: boolean;
  needsYouHref?: string;
  /** Context slice names per approval id (M24); absent for a viewer who may not see them. */
  basedOn?: Record<string, BasedOn>;
}) {
  const fmtWhen = fmtWhenWith(useFormat().fmtDate);
  const tr = useTranslations();
  const router = useRouter();
  // Optimistic: a decided card leaves the inbox at once; router.refresh()
  // re-syncs the counts and the "Recently decided" list from the server.
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const nameById = useMemo(() => new Map(members.map((m) => [m.id, m.name])), [members]);
  // A consensus rule means "every parent and adult", so the card needs to know
  // how many that is before it can say what it is waiting for.
  const managerCount = useMemo(() => members.filter(m => m.role === 'parent' || m.role === 'adult').length, [members]);
  const pending = approvals.filter(a => a.status === 'pending' && !gone.has(a.id));
  const decided = approvals.filter(a => a.status !== 'pending').slice(0, 12);

  return (
    <div className="space-y-4">
      {needsYouHref && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-surface/20 px-4 py-2.5">
          <p className="text-xs text-muted">{tr('trustModule.approvalsAreOnePartOf')}</p>
          <Link href={needsYouHref} className="inline-flex items-center gap-0.5 text-xs font-semibold text-brand-text hover:underline focus-ring">
            {tr('trustModule.seeEverythingThatNeedsYou')} <ChevronRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </div>
      )}
      {pending.length === 0 ? (
        <EmptyCard icon={Check} title={tr('trust.noApprovalsWaiting')} sub={tr('trustModule.approvalsEmptySub')} />
      ) : (
        <div className="space-y-2.5">
          {pending.map(a => (
            <ApprovalCard
              key={a.id}
              approval={toApprovalCardData(a, { requestedBy: nameById.get(a.requested_by_member_id ?? '') ?? null, canEdit: canManage, managerCount, basedOn: basedOn?.[a.id] })}
              canDecide={canManage}
              onResult={(result) => {
                if (result.decision !== 'pending') setGone((g) => new Set(g).add(a.id));
                router.refresh();
              }}
            />
          ))}
        </div>
      )}

      {decided.length > 0 && (
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{tr('trust.recentlyDecided')}</h3>
          <div className="space-y-1.5">
            {decided.map(a => (
              <div key={a.id} className="flex items-center gap-3 rounded-xl border border-border/60 bg-surface/20 px-4 py-2.5">
                <span className={cn('text-[11px] font-bold capitalize', DECISION_STYLES[a.status] ?? 'text-muted')}>{a.status}</span>
                <span className="flex-1 truncate text-sm">{a.title}</span>
                <span className="text-[10px] text-muted">{fmtWhen(a.created_at)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Policies ────────────────────────────────────────────────────────────────
function PoliciesTab({ policies, members, canManage }: { policies: Policy[]; members: Member[]; canManage: boolean }) {
  const tr = useTranslations();
  const plural = usePlural();
  const locale = useLocale();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [editing, setEditing] = useState<Policy | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const nameById = useMemo(() => new Map(members.map(m => [m.id, m.name])), [members]);

  async function toggle(p: Policy) {
    setBusy(p.id);
    const res = await togglePolicyAction({ id: p.id, enabled: !p.enabled });
    setBusy(null);
    if (!res.ok) return toastError(res.error ?? tr('trustModule.couldNot.update'));
    router.refresh();
  }
  async function remove(p: Policy) {
    if (typeof window !== 'undefined' && !window.confirm(tr('confirmPrompt.deletePolicy', { name: p.name }))) return;
    setBusy(p.id);
    const res = await deletePolicyAction({ id: p.id });
    setBusy(null);
    if (!res.ok) return toastError(res.error ?? tr('trustModule.couldNot.delete'));
    success(tr('trustModule.policyDeleted')); router.refresh();
  }

  function subjectLabel(p: Policy) {
    if (p.subject_kind === 'everyone') return tr('trust.everyone');
    if (p.subject_kind === 'ai') return tr('trust.aiAgents');
    if (p.subject_kind === 'role') return tr('trustModule.subjectRole', { role: roleLabel(tr, p.subject_role) });
    return tr('trustModule.subjectMember', { name: nameById.get(p.subject_member_id ?? '') ?? '—' });
  }

  return (
    <div className="space-y-4">
      {canManage && (
        <div className="flex justify-end">
          <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> {tr('trust.newPolicy')}</Button>
        </div>
      )}
      {policies.length === 0 ? (
        <EmptyCard icon={Scale} title={tr('trust.noPoliciesYet')}
          sub={tr('trustModule.policiesEmptySub')} />
      ) : (
        <div className="space-y-2">
          {policies.map(p => (
            <div key={p.id} className={cn('rounded-2xl border bg-surface/40 p-4', p.enabled ? 'border-border' : 'border-dashed border-border')}>
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-semibold">{p.name}</p>
                    <span className={cn('rounded-md border px-1.5 py-0.5 text-[10px] font-semibold', EFFECT_STYLES[p.effect])}>{effectLabel(tr, p.effect)}</span>
                    {isAcceptedPolicy(p.conditions) && (
                      <span className="rounded-md border border-brand/30 bg-brand/10 px-1.5 py-0.5 text-[10px] font-semibold text-brand-text">{tr('trustModule.acceptedFromAnAutopilotSuggestion')}</span>
                    )}
                  </div>
                  {p.description && <p className="mt-0.5 text-xs text-muted">{p.description}</p>}
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted">
                    <span className="rounded bg-surface px-1.5 py-0.5 border border-border/60">{domainLabel(tr, p.domain)}</span>
                    <span className="rounded bg-surface px-1.5 py-0.5 border border-border/60 capitalize">{p.capability}</span>
                    <span>· {subjectLabel(p)}</span>
                    {p.effect === 'require_approval' && <span>· {plural('trustModule.approvalsNeeded', p.required_approvals, { model: approvalModelLabel(tr, p.approval_model) })}</span>}
                    <span>{tr('trust.priority')} {p.priority}</span>
                  </div>
                  {Object.keys(p.conditions ?? {}).length > 0 && (
                    <div className="mt-1 text-[10px] text-muted">when {conditionSummary(p.conditions, tr, locale.code)}</div>
                  )}
                </div>
                {canManage && (
                  <div className="flex flex-shrink-0 items-center gap-1">
                    <button onClick={() => toggle(p)} disabled={busy === p.id} title={p.enabled ? tr('trustModule.disable') : tr('trustModule.enable')}
                      className={cn('relative h-5 w-9 rounded-full transition coarse:min-h-11 coarse:min-w-11', p.enabled ? 'bg-brand' : 'bg-elevated')}>
                      <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all', p.enabled ? 'left-[18px]' : 'left-0.5')} />
                    </button>
                    <button onClick={() => setEditing(p)} className="rounded p-1 text-muted hover:text-fg" title={tr('trust.edit')}><ChevronRight className="h-4 w-4" /></button>
                    <button onClick={() => remove(p)} className="rounded p-1 text-muted hover:text-red-400" title={tr('trust.delete')}><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {(adding || editing) && (
        <PolicyModal policy={editing} members={members}
          onClose={() => { setAdding(false); setEditing(null); }}
          onSaved={() => { setAdding(false); setEditing(null); router.refresh(); }} />
      )}
    </div>
  );
}

function conditionSummary(c: Record<string, unknown>, tr: (key: string, params?: Record<string, string | number>) => string, locale: LocaleCode): string {
  const parts: string[] = [];
  if (typeof c.maxAmountCents === 'number') parts.push(`under ${amountIn(locale, c.maxAmountCents)}`);
  if (typeof c.minConfidence === 'number') parts.push(`AI ≥ ${Math.round((c.minConfidence as number) * 100)}% sure`);
  if (typeof c.timeStart === 'string' && typeof c.timeEnd === 'string') parts.push(`between ${c.timeStart}–${c.timeEnd}`);
  // A tag-scoped policy — the narrow kind Autopilot learns — names the one tool it covers.
  const tags = Array.isArray(c.tags) ? (c.tags as unknown[]).filter((t): t is string => typeof t === 'string') : [];
  if (tags.length > 0) parts.push(tr('trustModule.onlyTool', { tool: tags.join(', ') }));
  return parts.join(', ') || 'always';
}

/** The condition keys the policy form has a field for. Every other key is kept as stored. */
const FORM_CONDITION_KEYS = ['maxAmountCents', 'minConfidence', 'timeStart', 'timeEnd'] as const;

function PolicyModal({ policy, members, onClose, onSaved }: {
  policy: Policy | null; members: Member[]; onClose: () => void; onSaved: () => void;
}) {
  const tr = useTranslations();
  const { error: toastError } = useToast();
  const [loading, setLoading] = useState(false);
  const [subjectKind, setSubjectKind] = useState(policy?.subject_kind ?? 'everyone');
  const [effect, setEffect] = useState(policy?.effect ?? 'require_approval');
  const c = policy?.conditions ?? {};

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading) return;
    const form = new FormData(e.currentTarget);
    const maxAmount = String(form.get('maxAmount') ?? '').trim();
    const minConf = String(form.get('minConfidence') ?? '').trim();
    const timeStart = String(form.get('timeStart') ?? '').trim();
    const timeEnd = String(form.get('timeEnd') ?? '').trim();
    // A window needs both ends. One alone used to be dropped without a word,
    // and the policy saved as if it applied around the clock.
    if (Boolean(timeStart) !== Boolean(timeEnd)) return toastError(tr('trustModule.pickBothTimes'));
    // Start from what the policy already holds: conditions this form has no
    // field for (`tags` and `source` on an Autopilot-accepted policy) must
    // survive an edit, or a rule for one tool widens to its whole domain. Only
    // the four keys the form edits are the form's to replace or clear.
    const conditions: Record<string, unknown> = { ...c };
    for (const key of FORM_CONDITION_KEYS) delete conditions[key];
    if (maxAmount) conditions.maxAmountCents = Math.round(parseFloat(maxAmount) * 100);
    if (minConf) conditions.minConfidence = Math.min(1, Math.max(0, parseFloat(minConf) / 100));
    if (timeStart && timeEnd) { conditions.timeStart = timeStart; conditions.timeEnd = timeEnd; }

    setLoading(true);
    const res = await savePolicyAction({
      id: policy?.id,
      name: String(form.get('name') ?? '').trim(),
      description: String(form.get('description') ?? '').trim(),
      domain: String(form.get('domain') ?? 'all'),
      capability: String(form.get('capability') ?? 'automate'),
      subjectKind,
      subjectRole: subjectKind === 'role' ? String(form.get('subjectRole') ?? 'teen') : null,
      subjectMemberId: subjectKind === 'member' ? String(form.get('subjectMemberId') ?? '') : null,
      effect,
      conditions,
      approvalModel: String(form.get('approvalModel') ?? 'single'),
      requiredApprovals: Number(form.get('requiredApprovals') ?? 1),
      priority: Number(form.get('priority') ?? 100),
    });
    setLoading(false);
    if (!res.ok) return toastError(res.error ?? tr('trustModule.couldNot.save'));
    onSaved();
  }

  return (
    <Modal open title={policy ? tr('trustModule.editPolicy') : tr('trustModule.newPolicy')} onClose={onClose}>
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label={tr('trust.name')} required>{id => <Input id={id} name="name" autoFocus defaultValue={policy?.name ?? ''} placeholder={tr('trust.autoApproveAppointmentsUnder50')} />}</Field>
        <Field label={tr('trust.description')}>{id => <Input id={id} name="description" defaultValue={policy?.description ?? ''} placeholder={tr('trust.optionalExplainTheIntent')} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr('trust.domain')}>{id => (
            <Select id={id} name="domain" defaultValue={policy?.domain ?? 'all'}>
              <option value="all">{tr('trust.allDomains')}</option>
              {TRUST_DOMAINS.map(d => <option key={d} value={d}>{domainLabel(tr, d)}</option>)}
            </Select>
          )}</Field>
          <Field label={tr('trust.capability')}>{id => (
            <Select id={id} name="capability" defaultValue={policy?.capability ?? 'automate'}>
              <option value="all">{tr('trust.allActions')}</option>
              {CAPABILITIES.map(cap => <option key={cap} value={cap}>{capabilityLabel(tr, cap)}</option>)}
            </Select>
          )}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr('trust.appliesTo')}>{id => (
            <Select id={id} name="subjectKind" value={subjectKind} onChange={e => setSubjectKind(e.target.value)}>
              <option value="everyone">{tr('trust.everyone')}</option>
              <option value="ai">{tr('trust.aiAgents')}</option>
              <option value="role">{tr('trust.aRole')}</option>
              <option value="member">{tr('trust.aSpecificMember')}</option>
            </Select>
          )}</Field>
          <Field label={tr('trust.effect')}>{id => (
            <Select id={id} name="effect" value={effect} onChange={e => setEffect(e.target.value)}>
              <option value="allow">{tr('trust.allow')}</option>
              <option value="auto_approve">{tr('trustModule.effect.autoApprove')}</option>
              <option value="require_approval">{tr('trust.requireApproval')}</option>
              <option value="deny">{tr('trust.deny')}</option>
            </Select>
          )}</Field>
        </div>
        {subjectKind === 'role' && (
          <Field label={tr('trust.role')}>{id => (
            <Select id={id} name="subjectRole" defaultValue={policy?.subject_role ?? 'teen'}>
              {(['parent', 'adult', 'teen', 'child', 'caregiver', 'guest'] as TrustRole[]).map(r => <option key={r} value={r}>{roleLabel(tr, r)}</option>)}
            </Select>
          )}</Field>
        )}
        {subjectKind === 'member' && (
          <Field label={tr('trust.member')}>{id => (
            <Select id={id} name="subjectMemberId" defaultValue={policy?.subject_member_id ?? members[0]?.id}>
              {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          )}</Field>
        )}
        {effect === 'require_approval' && (
          <div className="grid grid-cols-2 gap-3">
            {/* Only models the engine actually enforces are offered.
                "First available" was the same rule as Single, and nothing has
                ever ordered approvers, so Sequential was a label on a count. */}
            <Field label={tr('trust.approvalModel')}>{id => (
              <Select id={id} name="approvalModel" defaultValue={policy?.approval_model ?? 'single'}>
                <option value="single">{tr('trust.singleApprover')}</option>
                <option value="two_parent">{tr('trust.twoParents')}</option>
                <option value="consensus">{tr('trust.everyParentAndAdult')}</option>
              </Select>
            )}</Field>
            {/* The model sets the floor; this can only raise it. */}
            <Field label={tr('trust.atLeastThisMany')}>{id => <Input id={id} name="requiredApprovals" type="number" min="1" max="5" defaultValue={policy?.required_approvals ?? 1} />}</Field>
          </div>
        )}
        <div className="rounded-xl border border-border bg-surface/40 p-3">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">{tr('trust.conditionsOptional')}</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr('trust.maxAmount')}>{id => <Input id={id} name="maxAmount" type="number" min="0" step="0.01" inputMode="decimal" defaultValue={typeof c.maxAmountCents === 'number' ? (c.maxAmountCents / 100).toString() : ''} placeholder="50" />}</Field>
            <Field label={tr('trust.minAiConfidence')}>{id => <Input id={id} name="minConfidence" type="number" min="0" max="100" defaultValue={typeof c.minConfidence === 'number' ? Math.round((c.minConfidence as number) * 100).toString() : ''} placeholder="95" />}</Field>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-3">
            <Field label={tr('trust.timeFrom')}>{id => <Input id={id} name="timeStart" type="time" defaultValue={typeof c.timeStart === 'string' ? c.timeStart : ''} />}</Field>
            <Field label={tr('trust.timeTo')}>{id => <Input id={id} name="timeEnd" type="time" defaultValue={typeof c.timeEnd === 'string' ? c.timeEnd : ''} />}</Field>
          </div>
        </div>
        <Field label={tr('trust.priorityHigherWins')}>{id => <Input id={id} name="priority" type="number" min="0" max="1000" defaultValue={policy?.priority ?? 100} />}</Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>{tr('trust.cancel')}</Button>
          <Button type="submit" loading={loading}>{loading ? tr('trustModule.saving') : policy ? tr('trustModule.savePolicy') : tr('trustModule.createPolicy')}</Button>
        </div>
      </form>
    </Modal>
  );
}

// ─── Permissions matrix ───────────────────────────────────────────────────────
const KEY_DOMAINS = ['medical', 'finances', 'calendar', 'transportation', 'documents', 'messaging', 'chores', 'shopping'];
const KEY_CAPS: Capability[] = ['view', 'edit', 'approve', 'automate'];

function PermissionsTab({ members, grants, canManage }: { members: Member[]; grants: Grant[]; canManage: boolean }) {
  const tr = useTranslations();
  const router = useRouter();
  const { error: toastError } = useToast();
  const [selected, setSelected] = useState<string>(members[0]?.id ?? '');
  const [busy, setBusy] = useState<string | null>(null);
  const member = members.find(m => m.id === selected);

  const grantMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of grants) if (g.member_id === selected) m.set(`${g.domain}__${g.capability}`, g.effect);
    return m;
  }, [grants, selected]);

  // Effective default from the role matrix (what they get with no explicit grant).
  function roleDefault(role: string, domain: string, cap: Capability): 'allow' | 'approval' | 'deny' {
    const def = ROLE_DEFAULTS[role as TrustRole];
    if (!def) return 'deny';
    if (!def.capabilities.includes(cap)) return 'deny';
    const sensitive = def.sensitiveDomains.includes(domain);
    if (cap !== 'view' && sensitive) return 'approval';
    return 'allow';
  }

  async function cycle(domain: string, cap: Capability) {
    if (!canManage || busy) return;
    const cur = grantMap.get(`${domain}__${cap}`);
    const next: 'allow' | 'deny' | 'clear' = cur === undefined ? 'allow' : cur === 'allow' ? 'deny' : 'clear';
    setBusy(`${domain}__${cap}`);
    const res = await setPermissionGrantAction({ memberId: selected, domain, capability: cap, effect: next });
    setBusy(null);
    if (!res.ok) return toastError(res.error ?? tr('trustModule.couldNot.update'));
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex max-h-28 flex-wrap gap-2 overflow-y-auto">
        {members.map(m => (
          <button key={m.id} onClick={() => setSelected(m.id)}
            className={cn('flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition',
              selected === m.id ? 'border-brand/50 bg-brand/15 text-brand-text' : 'border-border bg-surface/40 text-muted hover:text-fg')}>
            <Avatar name={m.name} color={m.color ?? undefined} size={18} /> {m.name} <span className="text-[10px] font-normal capitalize">({m.role})</span>
          </button>
        ))}
      </div>

      {member && (
        <div className="overflow-x-auto rounded-2xl border border-border bg-surface/30">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border text-muted">
                <th className="px-3 py-2.5 text-left font-semibold">{tr('trust.domain')}</th>
                {KEY_CAPS.map(c => <th key={c} className="px-2 py-2.5 text-center font-semibold">{capabilityLabel(tr, c)}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {KEY_DOMAINS.map(domain => (
                <tr key={domain}>
                  <td className="px-3 py-2.5 font-medium">{domainLabel(tr, domain)}</td>
                  {KEY_CAPS.map(cap => {
                    const explicit = grantMap.get(`${domain}__${cap}`);
                    const def = roleDefault(member.role, domain, cap);
                    const state = explicit ?? (def === 'allow' ? 'default-allow' : def === 'approval' ? 'default-approval' : 'default-deny');
                    return (
                      <td key={cap} className="px-2 py-2 text-center">
                        <button onClick={() => cycle(domain, cap)} disabled={!canManage || busy === `${domain}__${cap}`}
                          title={explicit ? tr('trust.overrideState', { state: tr(TRUST_STATE_KEYS[explicit] ?? explicit) }) : tr('trust.roleDefaultState', { state: tr(TRUST_STATE_KEYS[def]) })}
                          className={cn('inline-flex h-7 w-7 items-center justify-center rounded-lg border text-[10px] font-bold transition coarse:min-h-11 coarse:min-w-11',
                            state === 'allow' && 'border-green-500/40 bg-green-500/15 text-green-400',
                            state === 'deny' && 'border-red-500/40 bg-red-500/15 text-red-400',
                            state === 'default-allow' && 'border-border bg-surface text-green-400',
                            state === 'default-approval' && 'border-border bg-surface text-amber-400',
                            state === 'default-deny' && 'border-border bg-surface text-muted',
                            canManage && 'hover:shadow-md cursor-pointer')}>
                          {busy === `${domain}__${cap}` ? <Loader2 className="h-3 w-3 animate-spin" />
                            : state === 'allow' || state === 'default-allow' ? <Check className="h-3.5 w-3.5" />
                            : state === 'deny' || state === 'default-deny' ? <X className="h-3.5 w-3.5" />
                            : '~'}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 text-[10px] text-muted">
        <span className="flex items-center gap-1"><span className="inline-flex h-4 w-4 items-center justify-center rounded border border-green-500/40 bg-green-500/15 text-green-400"><Check className="h-3 w-3" /></span> allowed</span>
        <span className="flex items-center gap-1"><span className="inline-flex h-4 w-4 items-center justify-center rounded border border-red-500/40 bg-red-500/15 text-red-400"><X className="h-3 w-3" /></span> blocked</span>
        <span className="flex items-center gap-1"><span className="font-bold text-amber-400">~</span> {tr('trust.needsApprovalRoleDefault')}</span>
        <span>{tr('trust.plainRoleDefaultTintedExplicitOverride')}{canManage ? ' (tap to change)' : ''}</span>
      </div>
    </div>
  );
}

// ─── Delegations ─────────────────────────────────────────────────────────────
function DelegationsTab({ delegations, members, canManage }: { delegations: Delegation[]; members: Member[]; canManage: boolean }) {
  const fmtWhen = fmtWhenWith(useFormat().fmtDate);
  const tr = useTranslations();
  const timeLeft = timeLeftIn(tr);
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const nameById = useMemo(() => new Map(members.map(m => [m.id, m.name])), [members]);

  async function revoke(id: string) {
    setBusy(id);
    const res = await revokeDelegationAction({ id });
    setBusy(null);
    if (!res.ok) return toastError(res.error ?? tr('trustModule.couldNot.revoke'));
    success(tr('trustModule.delegationRevoked')); router.refresh();
  }

  return (
    <div className="space-y-4">
      {canManage && <div className="flex justify-end"><Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> {tr('trust.newDelegation')}</Button></div>}
      {delegations.length === 0 ? (
        <EmptyCard icon={Share2} title={tr('trust.noActiveDelegations')}
          sub={tr('trustModule.delegationsEmptySub')} />
      ) : (
        <div className="space-y-2">
          {delegations.map(d => (
            <div key={d.id} className="flex items-center gap-3 rounded-2xl border border-border bg-surface/40 p-4">
              <div className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-xl bg-blue-500/15"><Share2 className="h-4 w-4 text-blue-400" /></div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{nameById.get(d.from_member_id) ?? '—'} → {nameById.get(d.to_member_id) ?? '—'}</p>
                <p className="text-[11px] text-muted">
                  {d.domains.length ? d.domains.map(x => domainLabel(tr, x)).join(', ') : tr('trustModule.allDelegableDomains')}
                  {d.reason ? ` · ${d.reason}` : ''}
                </p>
                <p className="mt-0.5 flex items-center gap-1 text-[10px] text-amber-400"><Clock className="h-3 w-3" /> {timeLeft(d.expires_at)} {tr('trust.expires')} {fmtWhen(d.expires_at)}</p>
              </div>
              {canManage && (
                <button onClick={() => revoke(d.id)} disabled={busy === d.id} className="rounded-lg border border-border px-2.5 py-1.5 text-xs text-muted hover:text-red-400 hover:border-red-400/40 transition">
                  {busy === d.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Revoke'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {adding && <DelegationModal members={members} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); router.refresh(); }} />}
    </div>
  );
}

function DelegationModal({ members, onClose, onSaved }: { members: Member[]; onClose: () => void; onSaved: () => void }) {
  const tr = useTranslations();
  const { error: toastError } = useToast();
  const [loading, setLoading] = useState(false);
  const [domains, setDomains] = useState<string[]>([]);
  // The box is read on the family's wall clock, the one the list shows the expiry on (TIME-003).
  const clock = useFamilyClock();

  function toggleDomain(d: string) {
    setDomains(prev => prev.includes(d) ? prev.filter(x => x !== d) : [...prev, d]);
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading) return;
    const form = new FormData(e.currentTarget);
    const fromMemberId = String(form.get('from') ?? '');
    const toMemberId = String(form.get('to') ?? '');
    const reason = String(form.get('reason') ?? '').trim();
    const expiresAt = String(form.get('expiresAt') ?? '');
    if (!fromMemberId || !toMemberId) return toastError(tr('trustModule.pickBothMembers'));
    if (!expiresAt) return toastError(tr('trustModule.pickAnExpiry'));
    setLoading(true);
    const res = await createDelegationAction({ fromMemberId, toMemberId, domains, reason, expiresAt: fromLocalInput(expiresAt, clock.timeZone) ?? new Date(expiresAt).toISOString() });
    setLoading(false);
    if (!res.ok) return toastError(res.error ?? tr('trustModule.couldNot.create'));
    onSaved();
  }

  return (
    <Modal open title={tr('trust.newDelegation')} onClose={onClose}>
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr('trust.from')}>{id => <Select id={id} name="from" defaultValue={members[0]?.id}>{members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>}</Field>
          <Field label="To">{id => <Select id={id} name="to" defaultValue={members[1]?.id ?? members[0]?.id}>{members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>}</Field>
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium">{tr('trust.domains')} <span className="text-xs text-muted">{tr('trust.noneAllDelegable')}</span></p>
          <div className="flex flex-wrap gap-1.5">
            {['transportation', 'medical', 'calendar', 'chores', 'shopping', 'meal_planning', 'school_forms', 'pets'].map(d => (
              <button key={d} type="button" onClick={() => toggleDomain(d)}
                className={cn('rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                  domains.includes(d) ? 'border-brand/50 bg-brand/15 text-brand-text' : 'border-border bg-surface/40 text-muted hover:text-fg')}>
                {domainLabel(tr, d)}
              </button>
            ))}
          </div>
        </div>
        <Field label={tr('trust.reason')}>{id => <Input id={id} name="reason" placeholder={tr('trust.businessTripHospitalStay')} />}</Field>
        <Field label={tr('trust.expires')} required>{id => <Input id={id} name="expiresAt" type="datetime-local" />}</Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>{tr('trust.cancel')}</Button>
          <Button type="submit" loading={loading}>{loading ? tr('trustModule.creating') : tr('trustCapability.delegate')}</Button>
        </div>
      </form>
    </Modal>
  );
}

// ─── Emergency ────────────────────────────────────────────────────────────────
function EmergencyTab({ open, canManage }: { open: Emergency[]; canManage: boolean }) {
  const fmtWhen = fmtWhenWith(useFormat().fmtDate);
  const tr = useTranslations();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [loading, setLoading] = useState(false);
  const [kind, setKind] = useState('medical');
  const [domains, setDomains] = useState<string[]>(['medical', 'transportation', 'phone_calls', 'documents']);

  function toggleDomain(d: string) { setDomains(prev => prev.includes(d) ? prev.filter(x => x !== d) : [...prev, d]); }

  async function activate() {
    if (loading) return;
    setLoading(true);
    const res = await activateEmergencyAction({ kind, reason: undefined, elevatedDomains: domains });
    setLoading(false);
    if (!res.ok) return toastError(res.error ?? tr('trustModule.couldNot.activate'));
    success(tr('trustModule.emergencyModeActivated')); router.refresh();
  }
  async function end(id: string) {
    if (loading) return;
    setLoading(true);
    const res = await endEmergencyAction({ id });
    setLoading(false);
    if (!res.ok) return toastError(res.error ?? tr('trustModule.couldNot.end'));
    success(tr('trustModule.emergencyModeEnded')); router.refresh();
  }

  if (open.length > 0) {
    return (
      <div className="space-y-3">
        {open.map((active) => (
          <div key={active.id} className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-6 text-center">
            <Siren className="mx-auto mb-3 h-10 w-10 text-rose-400 animate-pulse" />
            <p className="text-lg font-bold text-rose-300">{tr('trust.emergencyModeIsActive')}</p>
            <p className="mt-1 text-sm text-muted capitalize">{emergencyKindLabel(tr, active.kind)} {tr('trust.since')} {fmtWhen(active.activated_at)}</p>
            <p className="mt-2 text-xs text-muted">{tr('trustModule.elevated')} {active.elevated_domains.map(d => domainLabel(tr, d)).join(', ')}</p>
            {/* Elevation outranks every other rule, so when it stops is part of what
                is active — not a detail to discover later. */}
            {active.expires_at && <p className="mt-1 text-xs text-muted">{tr('trust.endsOnItsOwn')} {fmtWhen(active.expires_at)}</p>}
            {canManage && <button onClick={() => end(active.id)} disabled={loading} className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-rose-500/20 px-4 py-2 text-sm font-semibold text-rose-300 hover:bg-rose-500/30 transition">{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Power className="h-4 w-4" />} {tr('trust.endEmergencyMode')}</button>}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border bg-surface/40 p-5">
        <div className="flex items-center gap-2 mb-1">
          <Siren className="h-5 w-5 text-rose-400" />
          <p className="text-sm font-bold">{tr('trust.emergencyOperationsMode')}</p>
        </div>
        <p className="text-xs text-muted">{tr('trustModule.temporarilyElevatePermissionsSoThe')}</p>
        {!canManage ? (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-muted"><Lock className="h-3.5 w-3.5" /> {tr('trust.onlyAParentOrAdultCan')}</p>
        ) : (
          <>
            <div className="mt-4">
              <p className="mb-1.5 text-xs font-semibold">{tr('trust.type')}</p>
              <Select aria-label={tr('fieldName.type')} value={kind} onChange={e => setKind(e.target.value)}>
                {EMERGENCY_KINDS.map(v => <option key={v} value={v}>{emergencyKindLabel(tr, v)}</option>)}
              </Select>
            </div>
            <div className="mt-3">
              <p className="mb-1.5 text-xs font-semibold">{tr('trust.elevateTheseDomains')}</p>
              <div className="flex flex-wrap gap-1.5">
                {['medical', 'transportation', 'phone_calls', 'documents', 'calendar', 'finances', 'emergency'].map(d => (
                  <button key={d} type="button" onClick={() => toggleDomain(d)}
                    className={cn('rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                      domains.includes(d) ? 'border-rose-500/50 bg-rose-500/15 text-rose-300' : 'border-border bg-surface/40 text-muted hover:text-fg')}>
                    {domainLabel(tr, d)}
                  </button>
                ))}
              </div>
            </div>
            <button onClick={activate} disabled={loading || domains.length === 0}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-600 transition disabled:opacity-50">
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Siren className="h-4 w-4" />} {tr('trust.activateEmergencyMode')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ─── Audit ────────────────────────────────────────────────────────────────────
function AuditTab({ audit, error, members, policies }: { audit: Audit[]; error: string | null; members: Member[]; policies: Policy[] }) {
  const fmtWhen = fmtWhenWith(useFormat().fmtDate);
  const tr = useTranslations();
  const router = useRouter();
  const nameById = useMemo(() => new Map(members.map(m => [m.id, m.name])), [members]);
  const policyById = useMemo(() => new Map(policies.map(p => [p.id, p])), [policies]);
  // A ledger nobody could read is not an empty one: "No activity yet" here
  // would claim no trust decision — no emergency override — was ever made.
  if (error) return <ErrorState message={error} onRetry={() => router.refresh()} />;
  if (audit.length === 0) return <EmptyCard icon={ScrollText} title={tr('trust.noActivityYet')} sub={tr('trustModule.auditEmptySub')} />;
  // A decision that cites a policy the family still holds is explained by that
  // policy — for one accepted out of an Autopilot suggestion, by the day the
  // family said yes — rather than by the engine's generic "allowed by a
  // household policy" line.
  const reasonFor = (a: Audit): string => {
    const policy = a.policy_id ? policyById.get(a.policy_id) ?? null : null;
    if (!policy) return a.reason ?? `${a.capability} · ${a.domain}`;
    return explainTrustDecision({
      decision: a.decision, reason: a.reason, domain: a.domain, capability: a.capability, confidence: a.confidence,
      policy: { name: policy.name, created_at: policy.created_at ?? null, conditions: policy.conditions, effect: policy.effect },
    }).reason;
  };
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-surface/30 divide-y divide-border/50">
      {audit.map(a => (
        <div key={a.id} className="flex items-start gap-3 px-4 py-3">
          <span className={cn('mt-0.5 text-[11px] font-bold capitalize flex-shrink-0', DECISION_STYLES[a.decision] ?? 'text-muted')}>{decisionLabel(tr, a.decision)}</span>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-fg/90">{reasonFor(a)}</p>
            <p className="mt-0.5 text-[10px] text-muted">
              {a.actor_kind === 'ai_agent' ? `AI · ${a.actor_id}` : (nameById.get(a.actor_id ?? '') ?? tr('trust.member'))}
              {a.domain ? ` · ${domainLabel(tr, a.domain)}` : ''}
              {a.confidence != null ? ` · ${Math.round(a.confidence * 100)}%` : ''}
              {` · ${fmtWhen(a.created_at)}`}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Shared ───────────────────────────────────────────────────────────────────
function EmptyCard({ icon: Icon, title, sub }: { icon: React.ComponentType<{ className?: string }>; title: string; sub: string }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-border bg-surface/40 py-12 text-center">
      <div className="mb-3 grid h-14 w-14 place-items-center rounded-full bg-brand/10"><Icon className="h-6 w-6 text-brand-text opacity-60" /></div>
      <p className="text-sm font-semibold">{title}</p>
      <p className="mt-1 max-w-sm text-xs text-muted">{sub}</p>
    </div>
  );
}

function EndEmergencyButton({ id }: { id: string }) {
  const tr = useTranslations();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [loading, setLoading] = useState(false);
  async function end() {
    setLoading(true);
    const res = await endEmergencyAction({ id });
    setLoading(false);
    if (!res.ok) return toastError(res.error ?? tr('trustModule.couldNot.end'));
    success(tr('trustModule.emergencyModeEnded')); router.refresh();
  }
  return (
    <button onClick={end} disabled={loading} className="flex-shrink-0 rounded-lg bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/30 transition">
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'End'}
    </button>
  );
}
