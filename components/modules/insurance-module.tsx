'use client';

import { useMemo, useState } from 'react';
import {
  ShieldCheck, Plus, Trash2, CalendarClock, AlertTriangle, Sparkles,
  X, ChevronRight, Phone, Wallet, ShieldAlert,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { isManager } from '@/lib/constants/roles';
import { readsEveryonesRecords, recordsInScope } from '@/lib/records/personal-scope';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { PageHeader } from '@/components/app/page-header';
import { AiInsight } from '@/components/ai/ai-insight';
import { mayAskInsight } from '@/lib/ai/insights';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select, Textarea } from '@/components/ui/input';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { cn } from '@/lib/utils/cn';
import type { Tables } from '@/lib/database.types';
import {
  POLICY_TYPES, PREMIUM_FREQUENCIES, policyTypeMeta,
  annualPremium, renewalUrgency, upcomingRenewals, premiumByType,
  insuranceSummary, fmtMoney as fmtPolicyMoney, type RenewalUrgency,
} from '@/lib/insurance/policies';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat, useFamilyCalendarToday } from '@/components/i18n/use-format';
import type { Format } from '@/lib/utils/format';

type Policy = Tables<'family_insurance_policies'>;

const URGENCY_STYLE: Record<RenewalUrgency, string> = {
  lapsed: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  due_soon: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  upcoming: 'border-border bg-surface/50 text-muted',
  none: 'border-border bg-surface/50 text-muted',
};

// A renewal date is midnight LOCAL on the stored day: reading the bare date as UTC
// shows the day before to anyone west of Greenwich, which is why the 'T00:00:00' is
// appended rather than parsed as-is. The locale is the reader's.
// lib/insurance/policies.ts holds English labels as data; the reader sees the
// catalogue's word for each type and frequency (audit C1-S9-124).
type Tr = (key: string, params?: Record<string, string | number>) => string;
const typeLabel = (tr: Tr, type: string) => tr(`insuranceModule.type.${type}`);
const perFrequency = (tr: Tr, amount: string, f: string) => tr(`insuranceModule.per.${f}`, { amount });

// A policy date is a DATE: rendered as written, never shifted (TIME-003).
function policyDate(d: string, fmtDate: Format['fmtDate']): string {
  return fmtDate(d.slice(0, 10), 'MMM d, yyyy');
}

export function InsuranceModule() {
  const tr = useTranslations();
  const locale = useLocale();
  // Bound once per component so the twelve call sites below read unchanged. The
  // amounts are whole dollars, so they go through the policies module's formatter
  // rather than the cents one in lib/utils/format.ts.
  const fmtMoney = (n: number | null | undefined) => fmtPolicyMoney(n, locale.code);
  const format = useFormat();
  const fmtDate = (d: string) => policyDate(d, format.fmtDate);

  const { familyId, userId, members, role, selfMember } = useApp();
  // 0416 gives this table the manager-gated writes its twin `insurance_policies`
  // has always had. The controls follow, the way medications-module.tsx does —
  // a button that renders and then fails is worse than one never offered.
  const canEdit = isManager(role);
  // The summary is of every policy's premium and coverage, so the route keeps
  // it to the managers; offered to a child or teen, every tap was a 403.
  const canAskInsight = mayAskInsight('insurance', role);
  const { success, error: toastError } = useToast();

  const policies = useRealtimeQuery<Policy>({
    table: 'family_insurance_policies', familyId,
    fetcher: (s) => s.from('family_insurance_policies').select('*').eq('family_id', familyId).eq('is_active', true).order('policy_type'),
    deps: [familyId],
  });

  // The held 0517: a policy is a parent's, an adult's or its member's to read;
  // the page asks for exactly that, and the summaries are of what it shows.
  const visiblePolicies = useMemo(() => recordsInScope(policies.data, role, selfMember?.id), [policies.data, role, selfMember]);
  const [addOpen, setAddOpen] = useState(false);
  const [selected, setSelected] = useState<Policy | null>(null);

  // Renewals are date-only: count them from the family's calendar day (TIME-003).
  const clock = useFamilyClock();
  const today = useFamilyCalendarToday();
  const summary = useMemo(() => insuranceSummary(visiblePolicies, today), [visiblePolicies, today]);
  const renewals = useMemo(() => upcomingRenewals(visiblePolicies, today).filter((r) => r.urgency !== 'upcoming').slice(0, 6), [visiblePolicies, today]);
  const byType = useMemo(() => premiumByType(visiblePolicies).slice(0, 5), [visiblePolicies]);

  async function removePolicy(id: string) {
    if (!confirm(tr('insuranceModule.removeThisPolicy'))) return;
    // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-86.
    const { data: updated, error } = await createClient().from('family_insurance_policies').update({ is_active: false })
      .eq('id', id).eq('family_id', familyId).select('id');
    if (error) return toastError(describeDbError(error));
    if (wroteNoRows(updated)) return toastError(tr('errors.thatChangeWasNotSaved'));
    setSelected(null);
    success(tr('insuranceModule.policyRemoved'));
    // This table is not in the realtime publication, so no event re-reads the
    // list: without this the removed card and its premium stayed on the page.
    await policies.refresh();
  }

  const memberName = (id: string | null) => (id ? members.find((m) => m.id === id)?.display_name ?? null : null);

  if (policies.loading) return <SkeletonList />;
  if (policies.error) return <ErrorState message={tr('insuranceModule.couldNotLoadInsurancePolicies')} onRetry={policies.refresh} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title={tr('insurance.insuranceHub')}
        description={tr('insuranceModule.everyHouseholdPolicyInOne')}
        action={<div className="flex items-center gap-2">{canAskInsight && <AiInsight kind="insurance" iconOnly />}{canEdit && <Button onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" /> {tr('insurance.addPolicy')}</Button>}</div>}
      />
      {!readsEveryonesRecords(role) && <p className="text-xs text-muted">{tr('insuranceModule.onlyPoliciesThatNameYou')}</p>}

      {visiblePolicies.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-3">
          {/* Spend */}
          <div className="rounded-2xl border border-border bg-surface/40 p-5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Wallet className="h-4 w-4 text-brand-text" /> {tr('insurance.annualPremiums')}
            </div>
            <p className="mt-2 text-2xl font-bold">{fmtMoney(summary.annualPremium)}</p>
            <p className="mt-1 text-xs text-muted">≈ {fmtMoney(summary.monthlyPremium)}/mo across {summary.count} {summary.count === 1 ? 'policy' : 'policies'}</p>
            {byType.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {byType.map((b) => (
                  <li key={b.type} className="flex items-center justify-between text-xs">
                    <span className="text-muted">{policyTypeMeta(b.type).emoji} {typeLabel(tr, b.type)}</span>
                    <span className="font-medium">{perFrequency(tr, fmtMoney(b.annual), 'annual')}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* AI awareness */}
          <div className="rounded-2xl border border-brand/20 bg-brand/5 p-5 lg:col-span-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-brand-text">
              <Sparkles className="h-4 w-4" /> {tr('insurance.insuranceAwareness')}
            </div>
            <p className={cn('mt-2 text-lg font-bold', summary.lapsed > 0 ? 'text-rose-300' : summary.dueSoon > 0 || summary.gaps.length > 0 ? 'text-amber-300' : 'text-emerald-300')}>
              {summary.text}
            </p>

            {summary.gaps.length > 0 && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <div className="text-xs text-amber-200">
                  <span className="font-medium">{tr('insurance.possibleCoverageGaps')} </span>
                  {summary.gaps.map((g) => `${policyTypeMeta(g).emoji} ${typeLabel(tr, g)}`).join(', ')}.
                  <span className="text-amber-200/70"> {tr('insurance.noActivePolicyOnFileAdd')}</span>
                </div>
              </div>
            )}

            {renewals.length > 0 ? (
              <ul className="mt-3 space-y-2">
                {renewals.map((r) => (
                  <li key={r.id} className={cn('flex items-center gap-3 rounded-xl border px-3 py-2', URGENCY_STYLE[r.urgency])}>
                    <CalendarClock className="h-4 w-4 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-fg">{typeLabel(tr, r.policyType)} · {r.insurer}</p>
                      <p className="text-xs">
                        {r.urgency === 'lapsed'
                        ? (Math.abs(r.daysUntil) === 1 ? tr('insurance.lapsedDaysAgoOne') : tr('insurance.lapsedDaysAgoMany', { n: Math.abs(r.daysUntil) }))
                        : (r.daysUntil === 1 ? tr('insurance.renewsInDaysOne', { date: fmtDate(r.renewalDate) }) : tr('insurance.renewsInDaysMany', { n: r.daysUntil, date: fmtDate(r.renewalDate) }))}
                      </p>
                    </div>
                    {r.urgency === 'lapsed' && <AlertTriangle className="h-4 w-4 shrink-0" />}
                  </li>
                ))}
              </ul>
            ) : (
              summary.gaps.length === 0 && <p className="mt-2 text-sm text-muted">{tr('insurance.noRenewalsDueSoonUpcomingRenewals')}</p>
            )}
          </div>
        </div>
      )}

      {visiblePolicies.length === 0 ? (
        <EmptyState icon={ShieldCheck} title={tr('insurance.noPoliciesYet')} description={tr('insuranceModule.addYourHealthAutoHome')} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visiblePolicies.map((p) => {
            const meta = policyTypeMeta(p.policy_type);
            const u = renewalUrgency(p.renewal_date, today);
            const covers = memberName(p.member_id);
            return (
              <button
                key={p.id}
                onClick={() => setSelected(p)}
                className="flex items-center gap-4 rounded-2xl border border-border bg-surface/40 p-4 text-left transition hover:bg-elevated"
              >
                <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-brand/10 text-3xl">{meta.emoji}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{typeLabel(tr, p.policy_type)}</p>
                  <p className="truncate text-xs text-muted">{p.insurer}{covers ? ` · ${covers}` : ''}</p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {p.premium_amount != null && (
                      <span className="inline-flex rounded-full border border-border px-2 py-0.5 text-[10px] text-muted">
                        {perFrequency(tr, fmtMoney(p.premium_amount), p.premium_frequency)}
                      </span>
                    )}
                    {p.renewal_date && u !== 'upcoming' && (
                      <span className={cn('inline-flex rounded-full border px-2 py-0.5 text-[10px]', URGENCY_STYLE[u])}>
                        {u === 'lapsed' ? 'Lapsed' : `Renews ${fmtDate(p.renewal_date)}`}
                      </span>
                    )}
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
              </button>
            );
          })}
        </div>
      )}

      {addOpen && (
        <PolicyForm
          familyId={familyId} userId={userId} members={members}
          onClose={() => setAddOpen(false)}
          // Re-read: the table is unpublished, so the new policy reached the page only on a reload.
          onSaved={() => { setAddOpen(false); success(tr('insuranceModule.policyAdded')); void policies.refresh(); }}
        />
      )}

      {selected && (
        <PolicyDetail
          policy={selected}
          coversName={memberName(selected.member_id)}
          onClose={() => setSelected(null)}
          onRemove={canEdit ? () => removePolicy(selected.id) : null}
        />
      )}
    </div>
  );
}

function PolicyForm({ familyId, userId, members, onClose, onSaved }: {
  familyId: string; userId: string; members: { id: string; display_name: string }[];
  onClose: () => void; onSaved: () => void;
}) {
  const tr = useTranslations();
  const { error: toastError } = useToast();
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const insurer = String(f.get('insurer') ?? '').trim();
    if (!insurer) return toastError(tr('insuranceModule.insurerIsRequired'));
    setLoading(true);
    const { error } = await createClient().from('family_insurance_policies').insert({
      family_id: familyId,
      policy_type: String(f.get('policy_type') ?? 'other') as Policy['policy_type'],
      insurer,
      policy_number: String(f.get('policy_number') ?? '').trim() || null,
      member_id: String(f.get('member_id') ?? '') || null,
      premium_amount: f.get('premium_amount') ? Number(f.get('premium_amount')) : null,
      premium_frequency: String(f.get('premium_frequency') ?? 'monthly') as Policy['premium_frequency'],
      coverage_amount: f.get('coverage_amount') ? Number(f.get('coverage_amount')) : null,
      deductible: f.get('deductible') ? Number(f.get('deductible')) : null,
      effective_date: String(f.get('effective_date') ?? '') || null,
      renewal_date: String(f.get('renewal_date') ?? '') || null,
      agent_name: String(f.get('agent_name') ?? '').trim() || null,
      agent_phone: String(f.get('agent_phone') ?? '').trim() || null,
      claim_phone: String(f.get('claim_phone') ?? '').trim() || null,
      notes: String(f.get('notes') ?? '').trim() || null,
      created_by: userId,
    });
    setLoading(false);
    if (error) return toastError(describeDbError(error));
    onSaved();
  }

  return (
    <Modal open title={tr('insurance.addAPolicy')} onClose={onClose}>
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr('insurance.type')}>{(id) => <Select id={id} name="policy_type" defaultValue="auto">{POLICY_TYPES.map((t) => <option key={t.value} value={t.value}>{t.emoji} {typeLabel(tr, t.value)}</option>)}</Select>}</Field>
          <Field label={tr('insurance.insurer')} required>{(id) => <Input id={id} name="insurer" autoFocus placeholder={tr('insurance.stateFarm')} />}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr('insurance.policyNumber')}>{(id) => <Input id={id} name="policy_number" placeholder={tr('insurance.optional')} />}</Field>
          <Field label={tr('insurance.covers')}>{(id) => <Select id={id} name="member_id" defaultValue=""><option value="">{tr('insurance.wholeFamily')}</option>{members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</Select>}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr('insurance.premium')}>{(id) => <Input id={id} name="premium_amount" type="number" inputMode="decimal" step="0.01" min="0" placeholder="150" />}</Field>
          <Field label={tr('insurance.billed')}>{(id) => <Select id={id} name="premium_frequency" defaultValue="monthly">{PREMIUM_FREQUENCIES.map((f) => <option key={f.value} value={f.value}>{tr(`insuranceModule.frequency.${f.value}`)}</option>)}</Select>}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr('insurance.coverageAmount')}>{(id) => <Input id={id} name="coverage_amount" type="number" step="1" min="0" placeholder="250000" />}</Field>
          <Field label={tr('insurance.deductible')}>{(id) => <Input id={id} name="deductible" type="number" step="1" min="0" placeholder="1000" />}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr('insurance.effectiveDate')}>{(id) => <Input id={id} name="effective_date" type="date" />}</Field>
          <Field label={tr('insurance.renewalDate')} hint={tr('insuranceModule.powersRenewalReminders')}>{(id) => <Input id={id} name="renewal_date" type="date" />}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr('insurance.agentName')}>{(id) => <Input id={id} name="agent_name" placeholder={tr('insurance.optional')} />}</Field>
          <Field label={tr('insurance.agentPhone')}>{(id) => <Input id={id} name="agent_phone" type="tel" placeholder="(555) 000-0000" />}</Field>
        </div>
        <Field label={tr('insurance.claimsPhone')}>{(id) => <Input id={id} name="claim_phone" type="tel" placeholder={tr('insurance.optional')} />}</Field>
        <Field label={tr('insurance.notes')}>{(id) => <Textarea id={id} name="notes" placeholder={tr('insurance.coverageDetailsRiders')} />}</Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>{tr('insurance.cancel')}</Button>
          <Button type="submit" loading={loading}>{tr('insurance.addPolicy')}</Button>
        </div>
      </form>
    </Modal>
  );
}

function PolicyDetail({ policy, coversName, onClose, onRemove }: {
  policy: Policy; coversName: string | null; onClose: () => void; onRemove: (() => void) | null;
}) {
  const tr = useTranslations();
  const locale = useLocale();
  // Bound once per component so the twelve call sites below read unchanged. The
  // amounts are whole dollars, so they go through the policies module's formatter
  // rather than the cents one in lib/utils/format.ts.
  const fmtMoney = (n: number | null | undefined) => fmtPolicyMoney(n, locale.code);
  const format = useFormat();
  const fmtDate = (d: string) => policyDate(d, format.fmtDate);

  const meta = policyTypeMeta(policy.policy_type);
  const annual = annualPremium(policy.premium_amount, policy.premium_frequency);
  const clock = useFamilyClock();
  const today = useFamilyCalendarToday();
  const u = renewalUrgency(policy.renewal_date, today);

  const rows: { label: string; value: string | null }[] = [
    { label: tr('insuranceModule.row.insurer'), value: policy.insurer },
    { label: tr('insuranceModule.row.policyNumber'), value: policy.policy_number },
    { label: tr('insuranceModule.row.covers'), value: coversName ?? tr('insuranceModule.wholeFamily') },
    { label: tr('insuranceModule.row.premium'), value: policy.premium_amount != null ? `${perFrequency(tr, fmtMoney(policy.premium_amount), policy.premium_frequency)} (${perFrequency(tr, fmtMoney(annual), 'annual')})` : null },
    { label: tr('insuranceModule.row.coverage'), value: policy.coverage_amount != null ? fmtMoney(policy.coverage_amount) : null },
    { label: tr('insuranceModule.row.deductible'), value: policy.deductible != null ? fmtMoney(policy.deductible) : null },
    { label: tr('insuranceModule.row.effective'), value: policy.effective_date ? fmtDate(policy.effective_date) : null },
    { label: tr('insuranceModule.row.renews'), value: policy.renewal_date ? fmtDate(policy.renewal_date) : null },
  ];

  return (
    <Modal open title={tr('insuranceModule.detailTitle', { type: typeLabel(tr, policy.policy_type) })} onClose={onClose}>
      <div className="space-y-5">
        <div className="flex items-center gap-4">
          <span className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-brand/10 text-4xl">{meta.emoji}</span>
          <div className="min-w-0">
            <p className="font-semibold">{policy.insurer}</p>
            {policy.renewal_date && u !== 'upcoming' && (
              <span className={cn('mt-1 inline-flex rounded-full border px-2 py-0.5 text-xs', URGENCY_STYLE[u])}>
                {u === 'lapsed' ? 'Lapsed' : 'Renewing soon'} · {fmtDate(policy.renewal_date)}
              </span>
            )}
          </div>
        </div>

        <dl className="divide-y divide-border rounded-xl border border-border">
          {rows.filter((r) => r.value).map((r) => (
            <div key={r.label} className="flex items-center justify-between px-3 py-2 text-sm">
              <dt className="text-muted">{r.label}</dt>
              <dd className="text-right font-medium">{r.value}</dd>
            </div>
          ))}
        </dl>

        {(policy.agent_name || policy.agent_phone || policy.claim_phone) && (
          <div className="space-y-2">
            {(policy.agent_name || policy.agent_phone) && (
              <div className="flex items-center gap-2 rounded-xl border border-border bg-surface/40 px-3 py-2 text-sm">
                <ShieldCheck className="h-4 w-4 text-brand-text" />
                <span>{policy.agent_name || 'Agent'}</span>
                {policy.agent_phone && <a href={`tel:${policy.agent_phone}`} className="ml-auto inline-flex items-center gap-1 text-brand-text"><Phone className="h-3.5 w-3.5" /> {policy.agent_phone}</a>}
              </div>
            )}
            {policy.claim_phone && (
              <div className="flex items-center gap-2 rounded-xl border border-border bg-surface/40 px-3 py-2 text-sm">
                <AlertTriangle className="h-4 w-4 text-amber-300" />
                <span>{tr('insurance.claims')}</span>
                <a href={`tel:${policy.claim_phone}`} className="ml-auto inline-flex items-center gap-1 text-brand-text"><Phone className="h-3.5 w-3.5" /> {policy.claim_phone}</a>
              </div>
            )}
          </div>
        )}

        {policy.notes && <p className="rounded-xl border border-border bg-surface/40 px-3 py-2 text-sm text-muted">{policy.notes}</p>}

        <div className="flex justify-between border-t border-border pt-3">
          {onRemove && <Button variant="ghost" onClick={onRemove} className="text-rose-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /> {tr('insurance.remove')}</Button>}
          <Button variant="ghost" onClick={onClose}><X className="h-4 w-4" /> {tr('insurance.close')}</Button>
        </div>
      </div>
    </Modal>
  );
}
