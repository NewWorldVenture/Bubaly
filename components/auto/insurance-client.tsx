'use client';

import { useState, useTransition } from 'react';

import { ActionError, useActionError } from '@/components/ui/action-error';
import {
  ShieldCheck, Plus, Phone, Pencil, Trash2, ChevronDown, ChevronUp, AlertTriangle,
} from 'lucide-react';
import { savePolicyAction, deletePolicyAction } from '@/app/(app)/dashboard/auto/actions';
import { renewalStatus, vehicleLabel } from '@/lib/auto/renewals';
import type { Tables } from '@/lib/database.types';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Field } from '@/components/home/field';
import { EmptyState } from '@/components/ui/states';
import { useConfirm } from '@/components/ui/confirm';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock } from '@/components/i18n/use-format';
import { formatCents } from '@/lib/wallet/ledger';

type Policy = Tables<'auto_insurance_policies'>;
type Vehicle = Tables<'vehicles'>;

/** A premium's billing period (`0037_auto.sql`: monthly | 6_month | annual) → the sentence that carries the amount. */
const PREMIUM_PERIOD_KEYS: Record<string, string> = {
  monthly: 'insuranceClient.premiumMonthly',
  '6_month': 'insuranceClient.premiumSixMonth',
  annual: 'insuranceClient.premiumAnnual',
};

/**
 * A policy's full details — the list the card expands into.
 *
 * Its money is written in the READER's format (useLocale) and the words beside
 * it in their language: `$${Number(p.premium).toLocaleString()}` used to put the
 * symbol on the American side for everyone, with a raw `/6_month` after it.
 * `auto_insurance_policies` carries no currency column — the premium and the
 * deductibles are dollars (numeric, not cents) — so the currency is USD.
 */
export function PolicyDetails({ policy: p }: { policy: Policy }) {
  const t = useTranslations();
  const locale = useLocale();
  const money = (dollars: number) => formatCents(Math.round(dollars * 100), 'USD', locale.code);

  let premium: string | null = null;
  if (p.premium != null) {
    const amount = money(Number(p.premium));
    const periodKey = p.premium_period ? PREMIUM_PERIOD_KEYS[p.premium_period] : undefined;
    premium = !p.premium_period
      ? amount
      : periodKey
        ? t(periodKey, { amount })
        // A period the form never offers (the column is free text): keep what
        // was stored rather than dropping it, still with the amount localised.
        : t('insuranceClient.premiumPerPeriod', { amount, period: p.premium_period });
  }

  const rows: [string, string | null][] = [
    ['NAIC', p.naic],
    [t('insuranceClient.effective'), p.effective_on],
    [t('insuranceClient.expires'), p.expires_on],
    [t('insuranceClient.premium'), premium],
    [t('insuranceClient.collisionDeductible'), p.deductible_collision != null ? money(Number(p.deductible_collision)) : null],
    [t('insuranceClient.comprehensiveDeductible'), p.deductible_comprehensive != null ? money(Number(p.deductible_comprehensive)) : null],
  ];

  return (
    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl border border-border bg-elevated/40 p-3 text-xs sm:grid-cols-3">
      {rows.filter(([, v]) => v).map(([k, v]) => (
        <div key={k}><dt className="text-muted">{k}</dt><dd className="font-medium">{v}</dd></div>
      ))}
      {p.notes && <div className="col-span-full"><dt className="text-muted">{t('insuranceClient.notes')}</dt><dd>{p.notes}</dd></div>}
    </dl>
  );
}

/** `ownOnly`: the viewer reads only the policies they added (the held 0514). */
export function InsuranceClient({ policies, vehicles, ownOnly = false }: { policies: Policy[]; vehicles: Vehicle[]; ownOnly?: boolean }) {
  const t = useTranslations();
  // The family's day: `expires_on` is a DATE (lib/auto/renewals.ts).
  const todayKey = useFamilyClock().todayKey();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Policy | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { message: actionError, run, clear } = useActionError();
  const confirm = useConfirm();
  // The dialog covers the page, so a complaint about a save is shown inside it
  // and one about a delete on the page: one message, in the place being looked
  // at. Opening or leaving the dialog starts clean, so neither is shown for the
  // other's action.
  const openDialog = (policy: Policy | null) => { clear(); setEditing(policy); setOpen(true); };
  const closeDialog = () => { clear(); setOpen(false); };
  // A delete blanks the policy's numbers and nothing restores it: ask first.
  const remove = async (p: Policy) => {
    const name = p.provider ?? p.policy_number ?? t('insuranceClient.autoInsurance');
    if (!(await confirm({ title: t('confirm.deleteNamed', { name }), body: t('confirm.cannotBeUndone'), confirmLabel: t('insuranceClient.delete') }))) return;
    start(async () => { await run(() => deletePolicyAction(p.id)); });
  };
  const vName = (id: string | null) => { const v = vehicles.find((x) => x.id === id); return v ? vehicleLabel(v) : null; };

  return (
    <div className="space-y-4">
      {!open && <ActionError message={actionError} />}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold">{t('insuranceClient.autoInsurance')}</h2>
          <p className="text-xs text-muted">{t('insuranceClient.fullPolicyDetailsPlusAOne')}</p>
          {ownOnly && <p className="text-xs text-muted">{t('householdMoney.onlyWhatYouAdded')}</p>}
        </div>
        <Button onClick={() => openDialog(null)}><Plus className="h-4 w-4" /> {t('insuranceClient.addPolicy')}</Button>
      </div>

      {policies.length === 0 ? (
        <EmptyState icon={ShieldCheck} title={t('insuranceClient.noPoliciesYet')} description={t('insuranceClient.addYourAutoPolicySo')} action={<Button onClick={() => openDialog(null)}><Plus className="h-4 w-4" /> {t('insuranceClient.addPolicy')}</Button>} />
      ) : (
        <div className="space-y-3">
          {policies.map((p) => {
            const s = renewalStatus(p.expires_on, todayKey);
            const isOpen = expanded === p.id;
            return (
              <Card key={p.id}>
                {/* Quick emergency card */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{p.provider ?? 'Insurer'} {!p.is_active && <Badge tone="neutral">inactive</Badge>}</p>
                    <p className="text-xs text-muted">{p.policy_number ? `Policy #${p.policy_number}` : '—'}{vName(p.vehicle_id) ? ` · ${vName(p.vehicle_id)}` : ''}</p>
                  </div>
                  <Badge tone={s.tone}>{s.label}</Badge>
                </div>
                {p.coverage_summary && <p className="mt-2 text-sm">{p.coverage_summary}</p>}
                {p.liability_limits && <p className="text-xs text-muted">Liability {p.liability_limits}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  {p.claims_phone && <a href={`tel:${p.claims_phone}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-danger px-3 text-xs font-medium text-danger-fg coarse:min-h-11"><Phone className="h-3.5 w-3.5" />{' '}{t('insuranceClient.fileAClaim')}</a>}
                  {p.roadside_phone && <a href={`tel:${p.roadside_phone}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium hover:bg-elevated coarse:min-h-11"><Phone className="h-3.5 w-3.5" />{t('insuranceClient.roadside')}</a>}
                  {p.agent_phone && <a href={`tel:${p.agent_phone}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium hover:bg-elevated coarse:min-h-11"><Phone className="h-3.5 w-3.5" /> {p.agent_name ?? 'Agent'}</a>}
                </div>

                {/* Full policy (expandable) */}
                <button onClick={() => setExpanded(isOpen ? null : p.id)} className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-brand-text">
                  {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />} {isOpen ? 'Hide' : 'Full policy details'}
                </button>
                {isOpen && <PolicyDetails policy={p} />}

                <div className="mt-3 flex items-center gap-3 border-t border-border/50 pt-2 text-xs">
                  <button onClick={() => openDialog(p)} className="inline-flex items-center gap-1 text-muted hover:text-fg"><Pencil className="h-3.5 w-3.5" />{' '}{t('insuranceClient.edit')}</button>
                  <button onClick={() => remove(p)} className="inline-flex items-center gap-1 text-muted hover:text-danger"><Trash2 className="h-3.5 w-3.5" />{' '}{t('insuranceClient.delete')}</button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <p className="inline-flex items-start gap-1 text-[11px] text-muted"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {t('insuranceClient.storedPrivatelyForYourFamilyOnly')}</p>

      <Modal open={open} onClose={closeDialog} title={editing ? t('dialogTitle.editPolicy') : t('dialogTitle.addPolicy')}>
        <form action={(fd) => start(async () => { if (await run(() => savePolicyAction(fd))) setOpen(false); })} className="space-y-3">
          {editing && <input type="hidden" name="id" value={editing.id} />}
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('insuranceClient.provider')}><Input name="provider" defaultValue={editing?.provider ?? ''} placeholder="GEICO" /></Field>
            <Field label={t('insuranceClient.policyNumber')}><Input name="policy_number" defaultValue={editing?.policy_number ?? ''} /></Field>
          </div>
          <Field label={t('insuranceClient.vehicle')}><Select name="vehicle_id" defaultValue={editing?.vehicle_id ?? ''}><option value="">{t('insuranceClient.allNone')}</option>{vehicles.map((v) => <option key={v.id} value={v.id}>{vehicleLabel(v)}</option>)}</Select></Field>
          <Field label={t('insuranceClient.coverageSummary')}><Textarea name="coverage_summary" rows={2} defaultValue={editing?.coverage_summary ?? ''} placeholder={t('insuranceClient.fullCoverage500Deductible')} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('insuranceClient.liabilityLimits')}><Input name="liability_limits" defaultValue={editing?.liability_limits ?? ''} placeholder="100/300/100" /></Field>
            <Field label="NAIC"><Input name="naic" defaultValue={editing?.naic ?? ''} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('insuranceClient.collisionDeductible')}><Input type="number" name="deductible_collision" defaultValue={editing?.deductible_collision ?? ''} /></Field>
            <Field label={t('insuranceClient.comprehensiveDeductible')}><Input type="number" name="deductible_comprehensive" defaultValue={editing?.deductible_comprehensive ?? ''} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label={t('insuranceClient.claimsPhone')}><Input name="claims_phone" defaultValue={editing?.claims_phone ?? ''} /></Field>
            <Field label={t('insuranceClient.roadsidePhone')}><Input name="roadside_phone" defaultValue={editing?.roadside_phone ?? ''} /></Field>
            <Field label={t('insuranceClient.agentPhone')}><Input name="agent_phone" defaultValue={editing?.agent_phone ?? ''} /></Field>
          </div>
          <Field label={t('insuranceClient.agentName')}><Input name="agent_name" defaultValue={editing?.agent_name ?? ''} /></Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label={t('insuranceClient.effective')}><Input type="date" name="effective_on" defaultValue={editing?.effective_on ?? ''} /></Field>
            <Field label={t('insuranceClient.expires')}><Input type="date" name="expires_on" defaultValue={editing?.expires_on ?? ''} /></Field>
            <Field label={t('insuranceClient.premium')}><Input type="number" name="premium" defaultValue={editing?.premium ?? ''} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('insuranceClient.billing')}><Select name="premium_period" defaultValue={editing?.premium_period ?? '6_month'}><option value="monthly">{t('insuranceClient.monthly')}</option><option value="6_month">6-month</option><option value="annual">{t('insuranceClient.annual')}</option></Select></Field>
            <label className="mt-6 flex items-center gap-2 text-sm"><input type="checkbox" name="is_active" defaultChecked={editing?.is_active ?? true} /> {t('insuranceClient.activePolicy')}</label>
          </div>
          <Field label={t('insuranceClient.notes')}><Textarea name="notes" rows={2} defaultValue={editing?.notes ?? ''} /></Field>
          <ActionError message={actionError} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={closeDialog}>{t('insuranceClient.cancel')}</Button><Button type="submit" loading={pending}>{editing ? 'Save' : 'Add policy'}</Button></div>
        </form>
      </Modal>
    </div>
  );
}
