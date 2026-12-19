'use client';

// Super-admin inline plan control for the Admin → Users (families) table.
// Lets an admin comp a family onto the one plan ("Bubaly", monthly or yearly)
// or downgrade to Free without SQL. Calls the guarded, audited
// adminSetFamilyPlanAction and refreshes. There is one plan, so Family Basic is
// no longer offered; a family still on an old basic/family slug shows it as
// its current value (not selectable again) so the control never misreports it.

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { adminSetFamilyPlanAction } from '@/app/(app)/admin/actions';
import { useToast } from '@/components/ui/toast';
import { useTranslations } from '@/components/i18n/locale-provider';

const PLAN_OPTIONS: { id: string; label: string }[] = [
  { id: 'free', label: 'Free' },
  { id: 'plus', label: 'Bubaly' },
  { id: 'plus_annual', label: 'Bubaly (Annual)' },
];

/** Old slugs a family may still carry; shown as the current value only. */
const LEGACY_OPTIONS: { id: string; label: string }[] = [
  { id: 'basic', label: 'Bubaly (old basic slug)' },
  { id: 'basic_annual', label: 'Bubaly (Annual, old basic slug)' },
  { id: 'family', label: 'Bubaly (old family slug)' },
  { id: 'family_annual', label: 'Bubaly (Annual, old family slug)' },
];

export function SetPlanControl({ familyId, familyName, currentPlan }: {
  familyId: string; familyName: string; currentPlan: string | null;
}) {
  const t = useTranslations();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const legacy = LEGACY_OPTIONS.find((p) => p.id === currentPlan) ?? null;
  const initial = currentPlan && (PLAN_OPTIONS.some((p) => p.id === currentPlan) || legacy) ? currentPlan : 'free';
  const [value, setValue] = useState(initial);
  const [pending, start] = useTransition();

  function change(plan: string) {
    if (plan === value || pending) return;
    const label = PLAN_OPTIONS.find((p) => p.id === plan)?.label ?? plan;
    if (!window.confirm(t('confirmPrompt.setPlan', { family: familyName, plan: label }))) return;
    const prev = value;
    setValue(plan); // optimistic
    start(async () => {
      const res = await adminSetFamilyPlanAction({ familyId, plan });
      if (!res.ok) {
        setValue(prev);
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
      {legacy && value === legacy.id && <option value={legacy.id} disabled>{legacy.label}</option>}
      {PLAN_OPTIONS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
    </select>
  );
}
