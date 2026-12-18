'use client';

import { useMemo, useRef, useState } from 'react';
import { Wallet, Receipt, AlertTriangle } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Input } from '@/components/ui/input';
import { ErrorState, LoadingBlock } from '@/components/ui/states';
import { TripCrudSection, StatPill, Progress, type FieldDef } from './shared';
import { BUDGET_CATEGORIES, dollars as dollarsIn, lookup } from '@/lib/vacations/meta';
import { summarizeBudget } from '@/lib/vacations/budget';
import { useFormat } from '@/components/i18n/use-format';
import type { Tables, VacBudgetCategory } from '@/lib/database.types';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';

type Budget = Tables<'vacation_budgets'>;
type Expense = Tables<'vacation_expenses'>;

const expenseFields: FieldDef[] = [
  { name: 'description', label: 'Description', type: 'text', required: true },
  { name: 'amount_cents', label: 'Amount ($)', type: 'money', required: true, half: true },
  { name: 'category', label: 'Category', type: 'select', required: true, half: true, options: BUDGET_CATEGORIES.map((c) => ({ value: c.value, label: c.label })) },
  { name: 'spent_on', label: 'Date', type: 'date', half: true },
  { name: 'paid_by_member_id', label: 'Paid by', type: 'member', half: true },
  { name: 'notes', label: 'Notes', type: 'textarea' },
];

export function TripBudget({ vacationId }: { vacationId: string }) {
  const { fmtDate } = useFormat();
  const t = useTranslations();
  const locale = useLocale();
  // Money follows the reader; the currency stays the money's own.
  const dollars = (cents: number | null | undefined) => dollarsIn(cents, locale.code);
  const { familyId, userId } = useApp();
  const { success, error: toastError } = useToast();

  const { data: budgets, loading: budgetsLoading, error: budgetsError, refresh: refreshBudgets } = useRealtimeQuery<Budget>({
    table: 'vacation_budgets', familyId, deps: [familyId, vacationId],
    fetcher: (sb) => sb.from('vacation_budgets').select('*').eq('family_id', familyId).eq('vacation_id', vacationId),
  });
  // One read of the expenses for the totals AND the list below (`source`).
  const expensesQuery = useRealtimeQuery<Expense>({
    table: 'vacation_expenses', familyId, deps: [familyId, vacationId],
    fetcher: (sb) => sb.from('vacation_expenses').select('*').eq('family_id', familyId).eq('vacation_id', vacationId),
  });
  const { data: expenses, loading: expensesLoading, error: expensesError, refresh: refreshExpenses } = expensesQuery;

  const summary = useMemo(() => summarizeBudget(budgets, expenses), [budgets, expenses]);
  const plannedByCat = useMemo(() => new Map(budgets.map((b) => [b.category, b])), [budgets]);
  const [editing, setEditing] = useState<VacBudgetCategory | null>(null);
  const [draft, setDraft] = useState('');
  // The category whose field is open and not yet saving. Enter and the blur
  // that follows (tabbing away before the reply) both reach savePlanned; only
  // the first may write, or a new plan is inserted twice.
  const openCategory = useRef<VacBudgetCategory | null>(null);
  const refreshAll = () => { void Promise.all([refreshBudgets(), refreshExpenses()]); };

  async function savePlanned(cat: VacBudgetCategory) {
    if (openCategory.current !== cat) return;
    openCategory.current = null;
    const cents = draft ? Math.round(parseFloat(draft) * 100) : 0;
    const existing = plannedByCat.get(cat);
    // Leaving the field unchanged is not an edit: no write, no "Budget updated".
    if (cents === (existing?.planned_cents ?? 0)) { setEditing(null); return; }
    // Under RLS a refused row comes back with no error and zero rows, which this used to report as "Budget updated". Audit C1-S9-84.
    const { data: saved, error } = existing
      ? await createClient().from('vacation_budgets').update({ planned_cents: cents }).eq('id', existing.id).select('id')
      : await createClient().from('vacation_budgets').insert({ family_id: familyId, vacation_id: vacationId, category: cat, planned_cents: cents, created_by: userId }).select('id');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(saved)) toastError(t('errors.thatChangeWasNotSaved'));
    else {
      success(t('tripBudget.budgetUpdated'));
      // `vacation_budgets` is not realtime-published; re-read what changed.
      void refreshBudgets();
    }
    setEditing(null);
  }

  if (budgetsLoading || expensesLoading) return <LoadingBlock />;
  if (budgetsError || expensesError) return <ErrorState message={t('tripBudget.couldNotLoadThisTrip')} onRetry={refreshAll} />;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatPill label={t('tripBudget.planned')} value={dollars(summary.planned_cents)} />
        <StatPill label={t('tripBudget.spent')} value={dollars(summary.spent_cents)} />
        <StatPill label={t('tripBudget.remaining')} value={dollars(summary.remaining_cents)} tone={summary.remaining_cents < 0 ? 'border-rose-500/40' : ''} />
        <StatPill label={t('tripBudget.used')} value={`${summary.pct === 999 ? '∞' : summary.pct}%`} tone={summary.over ? 'border-rose-500/40' : ''} />
      </div>

      {summary.over && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/5 p-3 text-sm text-rose-200">
          <AlertTriangle className="h-4 w-4" /> {t('tripBudget.youAreOverBudgetIn')} {summary.categories.filter((c) => c.over).map((c) => lookup(BUDGET_CATEGORIES, c.category).label).join(', ')}.
        </div>
      )}

      <div className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Wallet className="h-5 w-5 text-brand-text" /> {t('tripBudget.budgetByCategory')}</h2>
        <div className="space-y-2">
          {BUDGET_CATEGORIES.map((cat) => {
            const roll = summary.categories.find((c) => c.category === cat.value);
            const planned = plannedByCat.get(cat.value)?.planned_cents ?? 0;
            const spent = roll?.spent_cents ?? 0;
            const pct = planned > 0 ? Math.round((spent / planned) * 100) : (spent > 0 ? 100 : 0);
            return (
              <div key={cat.value} className="rounded-xl border border-border bg-surface/40 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{cat.emoji} {cat.label}</span>
                  {editing === cat.value ? (
                    <span className="flex items-center gap-1">
                      <Input type="number" inputMode="decimal" step="0.01" autoFocus aria-label={t('tripBudget.planned')} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => savePlanned(cat.value)} onKeyDown={(e) => e.key === 'Enter' && savePlanned(cat.value)} className="h-8 w-28" />
                    </span>
                  ) : (
                    <button onClick={() => { openCategory.current = cat.value; setEditing(cat.value); setDraft(planned ? String(planned / 100) : ''); }} className="text-sm text-muted hover:text-brand-text">
                      {dollars(spent)} / {dollars(planned)} ✎
                    </button>
                  )}
                </div>
                <div className="mt-2"><Progress pct={pct} tone={pct > 100 ? 'bg-rose-500' : pct > 85 ? 'bg-amber-500' : 'bg-brand'} /></div>
              </div>
            );
          })}
        </div>
      </div>

      <TripCrudSection<Expense>
        table="vacation_expenses" vacationId={vacationId} title={t('tripBudget.expenses')} icon={Receipt}
        fields={expenseFields} emptyText={t('tripBudget.noExpensesLogged')} addLabel="Log expense" source={expensesQuery}
        orderBy={(a, b) => b.spent_on.localeCompare(a.spent_on)}
        renderRow={(x, members) => {
          const who = x.paid_by_member_id ? members.get(x.paid_by_member_id)?.display_name : null;
          return (
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-semibold">{x.description}</p>
                <p className="mt-0.5 text-xs text-muted">{[lookup(BUDGET_CATEGORIES, x.category).label, fmtDate(x.spent_on), who].filter(Boolean).join(' · ')}</p>
              </div>
              <span className="shrink-0 font-semibold">{dollars(x.amount_cents)}</span>
            </div>
          );
        }}
      />
    </div>
  );
}

