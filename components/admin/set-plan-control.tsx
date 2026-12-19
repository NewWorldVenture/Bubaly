'use client';

// Super-admin inline plan control for the Admin → Users (families) table.
// Lets an admin comp a family or downgrade to Free without SQL. Calls the
// guarded, audited adminSetFamilyPlanAction and refreshes.

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { adminSetFamilyPlanAction } from '@/app/(app)/admin/actions';
import { useToast } from '@/components/ui/toast';
import { useTranslations } from '@/components/i18n/locale-provider';

const PLAN_OPTIONS: { id: string; label: string }[] = [
  { id: 'free', label: 'Free' },
  { id: 'basic', label: 'Family Basic' },
  { id: 'basic_annual', label: 'Family Basic (Annual)' },
  { id: 'plus', label: 'Family+' },
  { id: 'plus_annual', label: 'Family+ (Annual)' },
];

// The two slugs older subscriptions still carry are today's Family Basic
// (lib/constants/plans.ts: planLevel, PLAN_NAMES).
const LEGACY_PLAN: Record<string, string> = { family: 'basic', family_annual: 'basic_annual' };

/** The plan the server reports, as a value of this select. No plan at all is Free. */
const asOption = (plan: string | null) => (plan ? LEGACY_PLAN[plan] ?? plan : 'free');

export function SetPlanControl({ familyId, familyName, currentPlan }: {
  familyId: string; familyName: string; currentPlan: string | null;
}) {
  const t = useTranslations();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  // `subscriptions.plan` is free text, so the family can be on a plan this list
  // does not carry. It used to be shown as Free, and Free could then not be
  // picked for it; it is shown as what it is (see the extra option below).
  const onServer = asOption(currentPlan);
  const listed = PLAN_OPTIONS.some((p) => p.id === onServer);
  // A pick being saved, or saved and not yet back from the server. It stands
  // only while the server still reports the plan it was made over: once a
  // refresh brings another plan (this pick saved, another admin, a Stripe
  // event) the select shows that plan, not what it showed first.
  const [pick, setPick] = useState<{ plan: string; over: string | null } | null>(null);
  const superseded = pick !== null && pick.over !== currentPlan;
  if (superseded) setPick(null);
  const standing = superseded ? null : pick;
  const value = standing?.plan ?? onServer;
  const [pending, start] = useTransition();

  function change(plan: string) {
    if (plan === value || pending) return;
    const label = PLAN_OPTIONS.find((p) => p.id === plan)?.label ?? plan;
    if (!window.confirm(t('confirmPrompt.setPlan', { family: familyName, plan: label }))) return;
    const prev = standing;
    setPick({ plan, over: currentPlan }); // optimistic
    start(async () => {
      let res: Awaited<ReturnType<typeof adminSetFamilyPlanAction>>;
      try {
        res = await adminSetFamilyPlanAction({ familyId, plan });
      } catch (error) {
        // The request itself failed (offline, a deploy mid-flight). Uncaught,
        // it went to the error boundary and took the whole Users page with it:
        // the pick was never put back and nothing said the plan was not saved.
        console.error('[set-plan] request failed', error);
        setPick(prev);
        toastError(t('changePlan.couldNotChangeThePlan'));
        return;
      }
      if (!res.ok) {
        setPick(prev);
        toastError(res.error ?? 'Could not update the plan.');
        return;
      }
      success(`${familyName} → ${label}`);
      router.refresh();
    });
  }

  return (
    <select
      aria-label={t('setPlanControl.planFor', { name: familyName })}
      value={value}
      onChange={(e) => change(e.target.value)}
      disabled={pending}
      className="rounded-lg border border-border bg-surface/60 px-2 py-1 text-xs focus:border-brand focus:outline-none disabled:opacity-50"
    >
      {!listed && <option value={onServer} disabled>{onServer}</option>}
      {PLAN_OPTIONS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
    </select>
  );
}
