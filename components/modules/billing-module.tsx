'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  DollarSign,
  Filter,
  Landmark,
  Lightbulb,
  Link2,
  PiggyBank,
  Plus,
  Receipt,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { FamilyValueComparison } from '@/components/billing/family-value-comparison';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import {
  createSavingsGoalAction, createTransactionAction, deleteBudgetAction,
  deleteSavingsGoalAction, deleteTransactionAction, setBudgetAction,
} from '@/app/(app)/dashboard/billing/actions';
import { reportRefusal } from '@/lib/auth/step-up-client';
import { useBillingSubscription } from '@/lib/hooks/use-billing-subscription';
import { SelectedPlanReview } from '@/components/billing/selected-plan-review';
import { isReviewPlan, parseReviewSelection, type ReviewPlan } from '@/lib/billing/review-selection';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { settleAction } from '@/lib/ui/settle-action';
import { useToast } from '@/components/ui/toast';
import { SkeletonList, EmptyState, ErrorState } from '@/components/ui/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select } from '@/components/ui/input';
import { PageHeader } from '@/components/app/page-header';
import { Avatar } from '@/components/ui/avatar';
import { AiInsight } from '@/components/ai/ai-insight';
import { useFamilyClock, useFormat, useFamilyCalendarToday } from '@/components/i18n/use-format';
import { isInMonth, parseCalendarDate, startOfLocalDay } from '@/lib/utils/calendar-date';
import { isAdmin, isManager } from '@/lib/constants/roles';
import { readsHouseholdMoney } from '@/lib/finance/household-money';
import { BASIC_MONTHLY_CENTS, BASIC_ANNUAL_CENTS, PLUS_MONTHLY_CENTS, PLUS_ANNUAL_CENTS, planLevel } from '@/lib/constants/plans';
import { PLAN_CURRENCY } from '@/lib/marketing/value';
import { formatCents } from '@/lib/wallet/ledger';
import {
  classifyChange, slugToStripePlan, stripePlanFor, annualSavingsPct, canChangeSubscriptionInPlace,
  CHANGE_LABELS, type StripePlan, type BillingInterval, type PlanChange,
} from '@/lib/billing/plans';
import { cn } from '@/lib/utils/cn';
import type { Tables, SubscriptionStatus, AccountType, TransactionType, BudgetPeriod, BillStatus } from '@/lib/database.types';
import { categoryLabel } from '@/lib/finance/category-label';
import { billPaidPatch, billDateForAnchorDay, budgetSpent, newBillDueDay, pct as pctOf, periodWindow, type Period } from '@/lib/finance/hub';
import { budgetByCategory, monthlyBudgetShare } from '@/lib/finance/budget-periods';
import { readAllByIdAsQuery } from '@/lib/supabase/read-all';
import { BILL_READ_CONTRACT, readCompleteBills, isMissingBillDueDay, saveBillPayment, saveBillPaymentBefore0488 } from '@/lib/finance/bills';
import { BillScheduleModal } from '@/components/finance/bill-schedule-modal';
import { dueDayNotKeptQuestion, isDueDayNotKept, writeBillPatch, type DueDayNotKept } from '@/lib/finance/recurring';
import { BillPaymentModal } from '@/components/finance/bill-payment-modal';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { FamilyDeliveredValue } from '@/components/billing/family-delivered-value';
import { isSinglePlanMode, SINGLE_PLAN, singlePlanFeatureKeys } from '@/lib/constants/single-plan';
import { WithdrawalConsent, WITHDRAWAL_CONSENT_CODE } from '@/components/billing/withdrawal-consent';

// One-plan mode (lib/constants/single-plan.ts): the plan picker offers the one plan.
const SINGLE_PLAN_MODE = isSinglePlanMode();
import type { LocaleCode } from '@/lib/i18n/locales';
import { useConfirm } from '@/components/ui/confirm';
import { ageOn } from '@/lib/utils/birthday';

type FinancialAccount = Tables<'financial_accounts'>;
type Transaction = Tables<'transactions'>;
/** The columns every figure below is summed from. */
type PeriodTxn = Pick<Transaction, 'id' | 'type' | 'category' | 'amount' | 'date' | 'created_by'>;
/** A real ceiling: a year of spending past it is a failed read, never a smaller total. */
const PERIOD_TXN_MAX = 50_000;
type Budget = Tables<'budgets'>;
type Bill = Tables<'bills'>;
type SavingsGoal = Tables<'savings_goals'>;

// ── Stripe helpers ──────────────────────────────────────────────────────────
const STATUS_CONFIG: Record<SubscriptionStatus, { labelKey: string; tone: 'success' | 'warning' | 'danger' | 'neutral'; icon: React.ReactNode }> = {
  trialing: { labelKey: 'billingModule.status.trialing', tone: 'neutral', icon: <Clock className="h-4 w-4" /> },
  active: { labelKey: 'billingModule.status.active', tone: 'success', icon: <CheckCircle2 className="h-4 w-4" /> },
  past_due: { labelKey: 'billingModule.status.pastDue', tone: 'warning', icon: <AlertCircle className="h-4 w-4" /> },
  canceled: { labelKey: 'billingModule.status.canceled', tone: 'neutral', icon: <AlertCircle className="h-4 w-4" /> },
  incomplete: { labelKey: 'billingModule.status.incomplete', tone: 'warning', icon: <AlertCircle className="h-4 w-4" /> },
  incomplete_expired: { labelKey: 'billingModule.status.incompleteExpired', tone: 'danger', icon: <AlertCircle className="h-4 w-4" /> },
  unpaid: { labelKey: 'billingModule.status.unpaid', tone: 'danger', icon: <AlertCircle className="h-4 w-4" /> },
};
// No price field. There used to be one, a hand-written `$${…toFixed(2)}/mo` per
// slug, and nothing ever rendered it: the current-plan card shows name and
// description only, and every price a family actually sees comes from
// PlanManager below, formatted for the reader. A dead string that no reader
// sees has no locale to be given, so it is removed rather than "converted".
const PLAN_LABELS: Record<string, { nameKey: string; descriptionKey: string }> = {
  free: { nameKey: 'billingModule.plan.free.name', descriptionKey: 'billingModule.plan.free.description' },
  basic: { nameKey: 'billingModule.plan.basic.name', descriptionKey: 'billingModule.plan.basic.description' },
  basic_annual: { nameKey: 'billingModule.plan.basicAnnual.name', descriptionKey: 'billingModule.plan.basicAnnual.description' },
  plus: { nameKey: 'billingModule.plan.plus.name', descriptionKey: 'billingModule.plan.plus.description' },
  plus_annual: { nameKey: 'billingModule.plan.plusAnnual.name', descriptionKey: 'billingModule.plan.plusAnnual.description' },
  // Legacy slugs map to Basic.
  family: { nameKey: 'billingModule.plan.family.name', descriptionKey: 'billingModule.plan.family.description' },
  family_annual: { nameKey: 'billingModule.plan.familyAnnual.name', descriptionKey: 'billingModule.plan.familyAnnual.description' },
};

/**
 * Opens the Stripe portal, or says why it cannot. The route words each refusal
 * (not a parent, no billing account, billing unavailable); this used to read
 * the body, find no url, and do nothing at all, so "Payment & invoices" looked
 * like a dead button whenever it failed. Audit C1-S9-109.
 */
async function openPortal(): Promise<{ ok: true } | { ok: false; error: string | null }> {
  try {
    const res = await fetch('/api/billing/portal', { method: 'POST' });
    const json = (await res.json().catch(() => ({}))) as { url?: string; error?: string; stepUp?: string };
    if (res.ok && json.url) { window.location.href = json.url; return { ok: true }; }
    // The route asks for the two-step code on an aal1 session: go enter it.
    if (json.stepUp) { reportRefusal({ error: json.error ?? '', stepUp: json.stepUp }, () => {}); return { ok: true }; }
    return { ok: false, error: json.error ?? null };
  } catch {
    return { ok: false, error: null };
  }
}

type TierDef = { level: 1 | 2; nameKey: string; name?: string; featured: boolean; monthlyCents: number; annualCents: number; features: string[] };

const TIER_DEFS: TierDef[] = SINGLE_PLAN_MODE ? [
  {
    level: 2, nameKey: 'billingModule.plan.plus.name', name: SINGLE_PLAN.name, featured: true,
    monthlyCents: PLUS_MONTHLY_CENTS, annualCents: PLUS_ANNUAL_CENTS,
    features: singlePlanFeatureKeys(),
  },
] : [
  {
    level: 1 as const, nameKey: 'billingModule.plan.basic.name', featured: false,
    monthlyCents: BASIC_MONTHLY_CENTS, annualCents: BASIC_ANNUAL_CENTS,
    features: ['billingModule.tier.unlimitedMembers', 'billingModule.tier.choresMealsGrocery', 'billingModule.tier.schoolSportsHubs', 'billingModule.tier.unlimitedAi', 'billingModule.tier.importsKitchenDisplay'],
  },
  {
    level: 2 as const, nameKey: 'billingModule.plan.plus.name', featured: true,
    monthlyCents: PLUS_MONTHLY_CENTS, annualCents: PLUS_ANNUAL_CENTS,
    features: ['billingModule.tier.everythingInBasic', 'billingModule.tier.conciergeBriefings', 'billingModule.tier.schoolSportsAi', 'billingModule.tier.commandCenter', 'billingModule.tier.prioritySupport'],
  },
];

/**
 * World-class plan manager: a monthly/annual toggle + a card per tier whose
 * action button is computed from the family's current plan (Choose / Current /
 * Upgrade / Downgrade / Switch billing). One tap calls the in-place change-plan
 * flow (prorated) or Checkout when on Free.
 */
export function PlanManager({
  currentSlug, highlight, pending, onChoose,
}: {
  currentSlug: string | null;
  highlight?: number;
  pending: boolean;
  onChoose: (plan: StripePlan) => void;
}) {
  const tr = useTranslations();
  // Plan prices in the reader's money format; the currency stays the plan's own.
  const locale = useLocale();
  const price = (cents: number) => formatCents(cents, PLAN_CURRENCY, locale.code);
  const [interval, setInterval] = useState<BillingInterval>('annual');
  const annual = interval === 'annual';
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (highlight) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [highlight]);

  return (
    <div ref={ref} className="space-y-3 scroll-mt-20">
      {highlight ? (
        <div className="rounded-xl border border-brand/30 bg-brand/5 px-3 py-2 text-sm">
          <span className="font-semibold">{SINGLE_PLAN_MODE ? SINGLE_PLAN.name : highlight === 2 ? 'Family+' : 'Family Basic'}</span> {tr('billing.unlocksTheFeatureYouTappedPick')}
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <div className="inline-flex items-center gap-1 rounded-full border border-border bg-surface/60 p-1 text-xs">
          <button onClick={() => setInterval('monthly')} className={cn('rounded-full px-3 py-1 font-semibold transition', !annual ? 'bg-brand text-white' : 'text-muted')}>{tr('billing.monthly')}</button>
          <button onClick={() => setInterval('annual')} className={cn('rounded-full px-3 py-1 font-semibold transition', annual ? 'bg-brand text-white' : 'text-muted')}>{tr('billing.yearly')}</button>
        </div>
        {annual && <Badge tone="success">{tr('billing.saveUpTo')} {SINGLE_PLAN_MODE ? annualSavingsPct(2) : Math.max(annualSavingsPct(1), annualSavingsPct(2))}%</Badge>}
      </div>
      {/* The one plan's yearly price is non-refundable (lib/constants/single-plan.ts). */}
      {SINGLE_PLAN_MODE && annual && <p className="text-xs text-muted">{tr('pricingSinglePlan.annualNoRefund')}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {TIER_DEFS.map((t) => {
          const plan = stripePlanFor(t.level, interval);
          const change: PlanChange = classifyChange(currentSlug, plan);
          const perMonth = annual ? Math.round(t.annualCents / 12) : t.monthlyCents;
          const sub = annual
            ? tr('billing.pricePerYearSave', { amount: price(t.annualCents), percent: annualSavingsPct(t.level) })
            : tr('billing.billedMonthly');
          const isCurrent = change === 'current';
          return (
            <div key={t.nameKey} className={cn('rounded-xl border p-4', t.featured ? 'border-brand/40 bg-brand/5' : 'border-border bg-surface/40', highlight === t.level && 'ring-2 ring-brand ring-offset-2 ring-offset-bg')}>
              <div className="flex items-center justify-between">
                <p className="font-semibold">{t.name ?? tr(t.nameKey)}</p>
                {isCurrent ? <Badge tone="success">{tr('billing.current')}</Badge> : t.featured && <Badge tone="brand">{tr('billing.mostPopular')}</Badge>}
              </div>
              <p className="mt-1 text-2xl font-bold">{price(perMonth)}<span className="text-sm font-normal text-muted">{tr('pricingValue.perMonthSuffix')}</span></p>
              <p className="text-xs text-muted">{sub}</p>
              <Button
                className="mt-3 w-full"
                variant={change === 'downgrade' ? 'secondary' : 'primary'}
                loading={pending}
                disabled={isCurrent}
                onClick={() => onChoose(plan)}
              >
                {/* Every word on this button was English. Audit C1-S9-109. */}
                {isCurrent ? tr('billingModule.change.current')
                  : change === 'new' ? tr('billingModule.change.choose', { plan: t.name ?? tr(t.nameKey) })
                  : change === 'switch_interval' ? tr(annual ? 'billingModule.change.switchToAnnual' : 'billingModule.change.switchToMonthly')
                  : tr(`billingModule.change.${change}`)}
              </Button>
              <ul className="mt-3 space-y-1.5">
                {t.features.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-xs text-muted">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />{tr(f)}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Tabs ────────────────────────────────────────────────────────────────────
// Ids, not labels: the label is the reader's, from the catalogue. Audit C1-S9-109.
const TABS = ['overview', 'transactions', 'budgets', 'bills', 'savingsGoals', 'reports'] as const;
type Tab = (typeof TABS)[number];

// ── Helpers ─────────────────────────────────────────────────────────────────
// Takes the locale rather than pinning en-US. Each component that renders money
// shadows this with a binding of the same name, so the call sites read unchanged.
function currencyIn(locale: LocaleCode, n: number, showSign = false): string {
  const sign = showSign && n > 0 ? '+' : '';
  return sign + new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }).format(Math.abs(n));
}

const ACCOUNT_TYPE_COLORS: Record<string, string> = {
  checking: 'bg-blue-500',
  savings: 'bg-emerald-500',
  credit: 'bg-rose-500',
  investment: 'bg-violet-500',
  retirement: 'bg-orange-500',
};

const CATEGORY_COLORS: Record<string, string> = {
  Housing: '#7c5dff',
  Groceries: '#34d399',
  Dining: '#fbbf24',
  Transport: '#60a5fa',
  Utilities: '#f87171',
  Entertainment: '#a78bfa',
  Health: '#fb923c',
  Shopping: '#f472b6',
  Subscriptions: '#38bdf8',
  Other: '#94a3b8',
};

function categoryColor(cat: string): string {
  return CATEGORY_COLORS[cat] ?? CATEGORY_COLORS.Other;
}

/** Age in whole years from an ISO birthday, or null if unknown/invalid. */
function memberAge(birthday: string | null, today: Date): number | null {
  const age = ageOn(birthday, today);
  return age !== null && age >= 0 && age < 130 ? age : null;
}

const EXPENSE_CATEGORIES = [
  'Housing', 'Groceries', 'Dining', 'Transport', 'Utilities',
  'Entertainment', 'Health', 'Shopping', 'Subscriptions', 'Insurance',
  'Education', 'Auto & Gas', 'Personal Care', 'Gifts', 'Other',
];

// ── CRUD Modals ─────────────────────────────────────────────────────────────

function AddAccountModal({ open, onClose, familyId, userId, onDone, isCurrent }: {
  open: boolean; onClose: () => void; familyId: string; userId: string; onDone: () => void; isCurrent: () => boolean;
}) {
  const tr = useTranslations();
  const { success, error: toastError } = useToast();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('checking');
  const [institution, setInstitution] = useState('');
  const [lastFour, setLastFour] = useState('');
  const [balance, setBalance] = useState('');
  const alive = useRef(true), inFlight = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  function reset() { setName(''); setType('checking'); setInstitution(''); setLastFour(''); setBalance(''); }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!alive.current || !isCurrent() || inFlight.current || !name.trim()) return;
    inFlight.current = true; setSaving(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('financial_accounts').insert({
        family_id: familyId, created_by: userId,
        name: name.trim(), type, institution: institution.trim() || null,
        last_four: lastFour.trim() || null, balance: parseFloat(balance) || 0, currency: 'USD',
      });
      if (!alive.current || !isCurrent()) return;
      if (error) return toastError(describeDbError(error));
      success(tr('billingModule.accountAdded'));
      reset(); onDone(); onClose();
    } catch { if (alive.current && isCurrent()) toastError(tr('errors.thatChangeWasNotSaved')); }
    finally { inFlight.current = false; if (alive.current && isCurrent()) setSaving(false); }
  }

  return (
    <Modal open={open} onClose={onClose} title={tr('billing.addAccount')}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={tr('billing.accountName')} required>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('billing.eGChaseChecking')} required />}</Field>
        <Field label={tr('billing.type')}>{(id) => (
          <Select id={id} value={type} onChange={(e) => setType(e.target.value as AccountType)}>
            <option value="checking">{tr('billing.checking')}</option>
            <option value="savings">{tr('billing.savings')}</option>
            <option value="credit">{tr('billing.creditCard')}</option>
            <option value="investment">{tr('billing.investment')}</option>
            <option value="retirement">{tr('billing.retirement')}</option>
          </Select>
        )}</Field>
        <Field label={tr('billing.institution')}>{(id) => <Input id={id} value={institution} onChange={(e) => setInstitution(e.target.value)} placeholder={tr('billing.eGChaseAllyFidelity')} />}</Field>
        <Field label={tr('billing.last4Digits')}>{(id) => <Input id={id} value={lastFour} onChange={(e) => setLastFour(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="4823" maxLength={4} />}</Field>
        <Field label={tr('billing.currentBalance')} required>{(id) => <Input id={id} type="number" inputMode="decimal" step="0.01" value={balance} onChange={(e) => setBalance(e.target.value)} placeholder="0.00" required />}</Field>
        <Button type="submit" className="w-full" loading={saving}>{tr('billing.addAccount')}</Button>
      </form>
    </Modal>
  );
}

function AddTransactionModal({ open, onClose, familyId, userId, accounts, onDone }: {
  open: boolean; onClose: () => void; familyId: string; userId: string; accounts: FinancialAccount[]; onDone: () => void;
}) {
  const tr = useTranslations();
  const { success, error: toastError } = useToast();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Other');
  // The FAMILY's today (TIME-003); Greenwich's was a day off every evening west of it.
  const clock = useFamilyClock();
  const [date, setDate] = useState(() => clock.todayKey());
  const [type, setType] = useState<'expense' | 'income' | 'transfer'>('expense');
  const [accountId, setAccountId] = useState('');

  function reset() { setName(''); setAmount(''); setCategory('Other'); setDate(clock.todayKey()); setType('expense'); setAccountId(''); }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !amount) return;
    setSaving(true);
    const parsedAmount = parseFloat(amount);
    // Amount goes UNSIGNED; the direction lives in `type`. That is what
    // `createTransaction` enforces (it refuses anything <= 0 outright), what the
    // wallet action writes, and what this module's own reads already assume —
    // every rollup below sums `Math.abs(tx.amount)` and prints the sign from
    // `tx.type`. Negating an expense here refused every expense the form sent.
    const finalAmount = Math.abs(parsedAmount);
    const supabase = createClient();
    const res = await createTransactionAction({
      name: name.trim(), amount: finalAmount, category, date, type,
      accountId: accountId || null, notes: null,
    });
    setSaving(false);
    if (!res.ok) return reportRefusal(res, toastError);
    success(tr('billingModule.transactionAdded'));
    reset(); onClose(); onDone();
  }

  return (
    <Modal open={open} onClose={onClose} title={tr('billing.addTransaction')}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={tr('billing.name')} required>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('billing.eGWholeFoodsMarket')} required />}</Field>
        <Field label={tr('billing.amount')} required>{(id) => <Input id={id} type="number" inputMode="decimal" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" required />}</Field>
        <Field label={tr('billing.type')}>{(id) => (
          <Select id={id} value={type} onChange={(e) => setType(e.target.value as 'expense' | 'income' | 'transfer')}>
            <option value="expense">{tr('billing.expense')}</option>
            <option value="income">{tr('billing.income')}</option>
            <option value="transfer">{tr('billing.transfer')}</option>
          </Select>
        )}</Field>
        <Field label={tr('billing.category')}>{(id) => (
          <Select id={id} value={category} onChange={(e) => setCategory(e.target.value)}>
            {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(tr, c)}</option>)}
          </Select>
        )}</Field>
        <Field label={tr('billing.date')} required>{(id) => <Input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} required />}</Field>
        {accounts.length > 0 && (
          <Field label={tr('billing.account')}>{(id) => (
            <Select id={id} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">{tr('billing.none')}</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          )}</Field>
        )}
        <Button type="submit" className="w-full" loading={saving}>{tr('billing.addTransaction')}</Button>
      </form>
    </Modal>
  );
}

function AddBudgetModal({ open, onClose, familyId, userId, onDone }: {
  open: boolean; onClose: () => void; familyId: string; userId: string; onDone: () => void;
}) {
  const tr = useTranslations();
  const { success, error: toastError } = useToast();
  const [saving, setSaving] = useState(false);
  const [category, setCategory] = useState('Groceries');
  const [amount, setAmount] = useState('');
  const [period, setPeriod] = useState<BudgetPeriod>('monthly');

  function reset() { setCategory('Groceries'); setAmount(''); setPeriod('monthly'); }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!amount) return;
    setSaving(true);
    const supabase = createClient();
    const res = await setBudgetAction(category, parseFloat(amount), period);
    setSaving(false);
    if (!res.ok) return reportRefusal(res, toastError);
    success(tr('billingModule.budgetAdded'));
    reset(); onClose(); onDone();
  }

  return (
    <Modal open={open} onClose={onClose} title={tr('billing.addBudget')}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={tr('billing.category')} required>{(id) => (
          <Select id={id} value={category} onChange={(e) => setCategory(e.target.value)}>
            {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(tr, c)}</option>)}
          </Select>
        )}</Field>
        <Field label={tr('billing.budgetAmount')} required>{(id) => <Input id={id} type="number" inputMode="decimal" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="500.00" required />}</Field>
        <Field label={tr('billing.period')}>{(id) => (
          <Select id={id} value={period} onChange={(e) => setPeriod(e.target.value as BudgetPeriod)}>
            <option value="weekly">{tr('billing.weekly')}</option>
            <option value="monthly">{tr('billing.monthly')}</option>
            <option value="yearly">{tr('billing.yearly')}</option>
          </Select>
        )}</Field>
        <Button type="submit" className="w-full" loading={saving}>{tr('billing.addBudget')}</Button>
      </form>
    </Modal>
  );
}

function AddBillModal({ open, onClose, familyId, userId, onDone, isCurrent }: {
  open: boolean; onClose: () => void; familyId: string; userId: string; onDone: () => void; isCurrent: () => boolean;
}) {
  const tr = useTranslations();
  const { fmtDate } = useFormat();
  const locale = useLocale();
  const askConfirm = useConfirm();
  const { success, error: toastError } = useToast();
  const alive = useRef(true);
  const inFlight = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [isRecurring, setIsRecurring] = useState(false);
  const [recurrence, setRecurrence] = useState('monthly');
  const [anchorDay, setAnchorDay] = useState('');
  const [category, setCategory] = useState('Other');

  const needsDay = isRecurring && ['monthly', 'quarterly', 'yearly'].includes(recurrence);
  function reset() { setName(''); setAmount(''); setDueDate(''); setIsRecurring(false); setRecurrence('monthly'); setAnchorDay(''); setCategory('Other'); }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!alive.current || !isCurrent() || inFlight.current) return;
    if (!name.trim() || !amount || !dueDate) return;
    inFlight.current = true; setSaving(true);
    try {
      const supabase = createClient();
      const dueDay = needsDay ? Number(anchorDay) : null;
      const { error } = await writeBillPatch({
        family_id: familyId, created_by: userId,
        name: name.trim(), amount: parseFloat(amount), due_date: dueDate,
        is_recurring: isRecurring, recurrence: isRecurring ? recurrence : null,
        ...(dueDay !== null ? { due_day: dueDay } : {}),
        status: 'upcoming' as const, category,
      }, p => alive.current && isCurrent() ? supabase.from('bills').insert(p) : Promise.resolve({ data: null, error: new Error('Bill view changed') }), {
        // Without bills.due_day (0488) a day the first month lacks is added on its last day only if the person says yes.
        confirmClampedDay: (refusal) => askConfirm(dueDayNotKeptQuestion(refusal, tr, fmtDate, locale.code, 'add')),
      });
      if (!alive.current || !isCurrent()) return;
      if (isDueDayNotKept(error)) return;
      if (error) return toastError(isMissingBillDueDay(error) ? tr('bills.scheduleUnavailable') : describeDbError(error));
      success(tr('billingModule.billAdded'));
      reset(); onDone(); onClose();
    } catch {
      if (alive.current && isCurrent()) toastError(tr('errors.thatChangeWasNotSaved'));
    } finally {
      inFlight.current = false; if (alive.current && isCurrent()) setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={tr('billing.addBill')}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={tr('billing.billName')} required>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('billing.eGMortgage')} required />}</Field>
        <Field label={tr('billing.amount')} required>{(id) => <Input id={id} type="number" inputMode="decimal" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" required />}</Field>
        <Field label={tr('billing.dueDate')} required>{(id) => <Input id={id} type="date" value={dueDate} onChange={(e) => { setDueDate(e.target.value); setAnchorDay(String(newBillDueDay(e.target.value, true, 'monthly') ?? '')); }} required />}</Field>
        <Field label={tr('billing.category')}>{(id) => (
          <Select id={id} value={category} onChange={(e) => setCategory(e.target.value)}>
            {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(tr, c)}</option>)}
          </Select>
        )}</Field>
        <div className="flex items-center gap-3">
          <input type="checkbox" id="recurring" checked={isRecurring} onChange={(e) => setIsRecurring(e.target.checked)} className="h-4 w-4 rounded border-border" />
          <label htmlFor="recurring" className="text-sm font-medium">{tr('billing.recurring')}</label>
        </div>
        {isRecurring && (
          <Field label={tr('billing.recurrence')}>{(id) => (
            <Select id={id} value={recurrence} onChange={(e) => setRecurrence(e.target.value)}>
              <option value="weekly">{tr('billing.weekly')}</option>
              <option value="biweekly">{tr('billing.biweekly')}</option>
              <option value="monthly">{tr('billing.monthly')}</option>
              <option value="quarterly">{tr('billing.quarterly')}</option>
              <option value="yearly">{tr('billing.yearly')}</option>
            </Select>
          )}</Field>
        )}
        {needsDay && <Field label={tr('bills.dayOfMonth')} required>{(id) => (
          <Select id={id} value={anchorDay} onChange={(e) => { setAnchorDay(e.target.value); setDueDate(billDateForAnchorDay(dueDate, Number(e.target.value)) ?? dueDate); }} required>
            <option value="" disabled>{tr('bills.chooseDay')}</option>
            {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => <option key={day} value={day}>{day}</option>)}
          </Select>
        )}</Field>}
        <Button type="submit" className="w-full" loading={saving}>{tr('billing.addBill')}</Button>
      </form>
    </Modal>
  );
}

function AddSavingsGoalModal({ open, onClose, familyId, userId, onDone }: {
  open: boolean; onClose: () => void; familyId: string; userId: string; onDone: () => void;
}) {
  const tr = useTranslations();
  const { success, error: toastError } = useToast();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [targetAmount, setTargetAmount] = useState('');
  const [currentAmount, setCurrentAmount] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [emoji, setEmoji] = useState('🎯');

  function reset() { setName(''); setTargetAmount(''); setCurrentAmount(''); setTargetDate(''); setEmoji('🎯'); }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !targetAmount) return;
    setSaving(true);
    const supabase = createClient();
    const res = await createSavingsGoalAction({
      name: name.trim(), targetAmount: parseFloat(targetAmount),
      currentAmount: parseFloat(currentAmount) || 0,
      targetDate: targetDate || null, emoji,
    });
    setSaving(false);
    if (!res.ok) return reportRefusal(res, toastError);
    success(tr('billingModule.savingsGoalAdded'));
    reset(); onClose(); onDone();
  }

  return (
    <Modal open={open} onClose={onClose} title={tr('billing.addSavingsGoal')}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={tr('billing.goalName')} required>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('billing.eGFamilyVacation')} required />}</Field>
        <Field label={tr('billing.emoji')}>{(id) => <Input id={id} value={emoji} onChange={(e) => setEmoji(e.target.value)} placeholder="🎯" />}</Field>
        <Field label={tr('billing.targetAmount')} required>{(id) => <Input id={id} type="number" inputMode="decimal" step="0.01" min="0.01" value={targetAmount} onChange={(e) => setTargetAmount(e.target.value)} placeholder="5000.00" required />}</Field>
        <Field label={tr('billing.savedSoFar')}>{(id) => <Input id={id} type="number" inputMode="decimal" step="0.01" min="0" value={currentAmount} onChange={(e) => setCurrentAmount(e.target.value)} placeholder="0.00" />}</Field>
        <Field label={tr('billing.targetDate')}>{(id) => <Input id={id} type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />}</Field>
        <Button type="submit" className="w-full" loading={saving}>{tr('billing.addGoal')}</Button>
      </form>
    </Modal>
  );
}

// ── Main Module ─────────────────────────────────────────────────────────────

export function BillingModule({ serviceFeeNotice = null }: { serviceFeeNotice?: string | null } = {}) {
  const { fmtDate } = useFormat();
  const clock = useFamilyClock();
  const tr = useTranslations();
  const askConfirm = useConfirm();
  // Money follows the reader's locale; the currency does not.
  const locale = useLocale();
  const fmtCurrency = (n: number, showSign = false) => currencyIn(locale.code, n, showSign);
  const { familyId, family, userId, role, members } = useApp();
  const paymentOwner = useMemo(() => ({ familyId, userId, role }), [familyId, userId, role]);
  const [paymentSelection, setPaymentSelection] = useState<{ bill: Bill; owner: typeof paymentOwner; ticket: number } | null>(null);
  const paymentTicket = useRef(0);
  const currentPayment = useRef(paymentSelection);
  currentPayment.current = paymentSelection?.owner === paymentOwner ? paymentSelection : null;
  const paymentBill = paymentSelection?.owner === paymentOwner ? paymentSelection.bill : null;
  const scheduleOwner = paymentOwner;
  const [scheduleSelection, setScheduleSelection] = useState<{ bill: Bill; owner: typeof scheduleOwner; ticket: number } | null>(null);
  const scheduleTicket = useRef(0);
  const currentBillOwner = useRef(scheduleOwner);
  currentBillOwner.current = scheduleOwner;
  const currentSchedule = useRef(scheduleSelection);
  currentSchedule.current = scheduleSelection?.owner === scheduleOwner ? scheduleSelection : null;
  const scheduleBill = scheduleSelection?.owner === scheduleOwner ? scheduleSelection.bill : null;
  const canManage = isManager(role);
  const canWrite = () => canManage && currentBillOwner.current === scheduleOwner;
  function openSchedule(bill: Bill) {
    if (!canWrite() || bill.family_id !== familyId) return;
    const selection = { bill, owner: scheduleOwner, ticket: ++scheduleTicket.current };
    currentSchedule.current = selection;
    setScheduleSelection(selection);
  }
  const admin = isAdmin(role);
  const { success, error: toastError } = useToast();
  const search = useSearchParams();
  // Even a malformed or competing review hint disables legacy auto-checkout.
  const hasReviewHint = search.has('reviewPlan') || search.has('plan') || search.has('billing');
  const reviewPlan = hasReviewHint ? parseReviewSelection(search) : null;
  const reviewQuery = search.toString();
  const reviewAccount = useMemo(() => ({ familyId, userId }), [familyId, userId]);
  const renderedReviewAccount = useRef<typeof reviewAccount | null>(reviewAccount);
  renderedReviewAccount.current = reviewAccount;
  const reviewOwner = useMemo(() => ({ familyId, userId, role, reviewQuery }), [familyId, userId, role, reviewQuery]);
  const renderedReviewOwner = useRef<typeof reviewOwner | null>(reviewOwner);
  renderedReviewOwner.current = reviewOwner;
  const reviewInFlight = useRef<typeof reviewAccount | null>(null);
  const [payingReview, setPayingReview] = useState<typeof reviewAccount | null>(null);
  type PendingReadback = { account: typeof reviewAccount; plan: ReviewPlan; providerRef: string | null };
  const waitingReadback = useRef<PendingReadback | null>(null);
  const [readback, setReadback] = useState<PendingReadback | null>(null);
  const [confirmedReview, setConfirmedReview] = useState<{ owner: typeof reviewOwner; plan: ReviewPlan } | null>(null);
  useEffect(() => {
    renderedReviewAccount.current = reviewAccount;
    return () => {
      if (renderedReviewAccount.current === reviewAccount) renderedReviewAccount.current = null;
    };
  }, [reviewAccount]);
  useEffect(() => {
    // React may replay mount effects; restore the same committed owner after
    // that cleanup while still invalidating retained callbacks on disposal.
    renderedReviewOwner.current = reviewOwner;
    return () => {
      if (renderedReviewOwner.current === reviewOwner) renderedReviewOwner.current = null;
    };
  }, [reviewOwner]);
  const wantsUpgrade = search.get('upgrade') === '1';
  // `?checkout=basic|plus` (from the demo upgrade flow) pre-selects a tier and
  // opens Stripe Checkout automatically once the family + subscription load, so a
  // visitor who already chose a plan in the demo doesn't have to pick it again.
  const checkoutTier = search.get('checkout');
  const checkoutLevel: 1 | 2 | undefined = checkoutTier === 'plus' ? 2 : checkoutTier === 'basic' ? 1 : undefined;
  const needLevel = checkoutLevel ?? (search.get('need') === '2' ? 2 : wantsUpgrade ? 1 : undefined);
  const [tab, setTab] = useState<Tab>('overview');
  const { subscription, status: subReadStatus, reload: loadSub, isCurrentReady } = useBillingSubscription(familyId, userId);
  // Back from Stripe Checkout (?success=1). The webhook that records the new
  // subscription can trail the redirect by a few seconds, so say the payment
  // went through once, then re-read the plan until the subscription shows up.
  const paidReturn = search.get('success') === '1';
  const paidNoticeShown = useRef(false);
  useEffect(() => {
    if (!paidReturn || paidNoticeShown.current) return;
    paidNoticeShown.current = true;
    success(tr('billingModule.paymentReceivedSwitchingOn'));
  }, [paidReturn, success, tr]);
  const paidAndLive = paidReturn && canChangeSubscriptionInPlace(subscription);
  useEffect(() => {
    if (!paidReturn || paidAndLive) return;
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      void loadSub();
      if (tries >= 10) clearInterval(timer);
    }, 3000);
    return () => clearInterval(timer);
  }, [paidReturn, paidAndLive, loadSub]);
  const [pending, startTransition] = useTransition();
  /** The purchase to send again once an EU/UK buyer asks to start now (lib/billing/withdrawal-consent.ts). */
  const [consentRetry, setConsentRetry] = useState<(() => void) | null>(null);
  const reviewNeedsReadback = readback?.account === reviewAccount;
  const effectiveReviewPlan = reviewNeedsReadback && readback ? readback.plan
    : confirmedReview?.owner === reviewOwner ? confirmedReview.plan : reviewPlan;
  const reviewBusy = payingReview === reviewAccount;
  useEffect(() => {
    if (!reviewNeedsReadback || !readback || !isCurrentReady() || !canChangeSubscriptionInPlace(subscription)) return;
    if (subscription.provider_ref !== readback.providerRef || slugToStripePlan(subscription.plan) !== readback.plan || subscription.cancel_at_period_end) return;
    if (waitingReadback.current === readback) waitingReadback.current = null;
    setReadback(null);
  }, [reviewNeedsReadback, readback, isCurrentReady, subscription]);

  // Modal state
  type WriteSelection = { owner: typeof paymentOwner; ticket: number };
  const writeTicket = useRef(0);
  const [showAddAccount, setShowAddAccount] = useState<WriteSelection | null>(null);
  const currentAccount = useRef(showAddAccount);
  currentAccount.current = showAddAccount?.owner === paymentOwner ? showAddAccount : null;
  const [showAddTransaction, setShowAddTransaction] = useState(false);
  const [showAddBudget, setShowAddBudget] = useState(false);
  const [showAddBill, setShowAddBill] = useState<WriteSelection | null>(null);
  const currentBillForm = useRef(showAddBill);
  currentBillForm.current = showAddBill?.owner === paymentOwner ? showAddBill : null;
  function openAccount() {
    if (!canWrite()) return;
    const selection = { owner: paymentOwner, ticket: ++writeTicket.current };
    currentAccount.current = selection; setShowAddAccount(selection);
  }
  function openBillForm() {
    if (!canWrite()) return;
    const selection = { owner: paymentOwner, ticket: ++writeTicket.current };
    currentBillForm.current = selection; setShowAddBill(selection);
  }
  const [showAddGoal, setShowAddGoal] = useState(false);

  // ── Data queries ────────────────────────────────────────────────────────
  // The household's accounts and spending are a parent's or adult's (the held
  // 0514). Anyone else reaches this module only from the plan gate, sees the
  // plan, and does not ask for the household's money.
  const seesHouseholdMoney = readsHouseholdMoney(role);
  const { data: accounts, loading: accLoading, error: accError, refresh: refreshAccounts } = useRealtimeQuery<FinancialAccount>({
    table: 'financial_accounts',
    familyId,
    deps: [familyId, seesHouseholdMoney],
    fetcher: (supabase) => seesHouseholdMoney
      ? supabase.from('financial_accounts').select('*').eq('family_id', familyId).order('name')
      : Promise.resolve({ data: [] as FinancialAccount[], error: null }),
  });

  // The LIST: the newest transactions, as the Recent and All transactions
  // panels show them. Nothing is summed from it.
  const { data: transactions, loading: txLoading, error: txError, refresh: refreshTransactionList } = useRealtimeQuery<Transaction>({
    table: 'transactions',
    familyId,
    deps: [familyId, seesHouseholdMoney],
    fetcher: (supabase) => seesHouseholdMoney
      ? supabase.from('transactions').select('*').eq('family_id', familyId).order('date', { ascending: false })
      : Promise.resolve({ data: [] as Transaction[], error: null }),
  });

  // The FIGURES: every transaction of every period this screen sums, read
  // whole. The list above is one capped request (PostgREST's db-max-rows, the
  // newest 1,000 by date), so past 1,000 rows this month's income, expenses and
  // each budget's spend were summed from part of the month. Here: last month
  // (the month-on-month tip), this week (which can begin in last year's
  // December) and this whole year, both ends bounded, paged on the id so a row
  // written between pages is not counted twice (readAllById). Past the ceiling
  // the read fails and the screen shows its error, not a smaller total.
  const todayKey = clock.todayKey();
  const thisWeek = periodWindow('weekly', todayKey), thisYear = periodWindow('yearly', todayKey);
  const [todayYear, todayMonth] = todayKey.split('-').map(Number);
  const lastMonthFrom = todayMonth === 1
    ? `${String(todayYear - 1).padStart(4, '0')}-12-01`
    : `${todayKey.slice(0, 4)}-${String(todayMonth - 1).padStart(2, '0')}-01`;
  const periodFrom = [thisWeek.from, thisYear.from, lastMonthFrom].reduce((min, d) => (d < min ? d : min));
  const periodTo = thisWeek.to > thisYear.to ? thisWeek.to : thisYear.to;
  const { data: periodTxns, loading: periodLoading, error: periodError, refresh: refreshPeriodTxns } = useRealtimeQuery<PeriodTxn>({
    table: 'transactions',
    familyId,
    deps: [familyId, seesHouseholdMoney, periodFrom, periodTo],
    fetcher: (supabase) => seesHouseholdMoney
      ? readAllByIdAsQuery<PeriodTxn>((after, limit) => {
        let query = supabase.from('transactions').select('id, type, category, amount, date, created_by')
          .eq('family_id', familyId).gte('date', periodFrom).lte('date', periodTo);
        if (after) query = query.gt('id', after);
        return query.order('id').limit(limit);
      }, { max: PERIOD_TXN_MAX })
      : Promise.resolve({ data: [] as PeriodTxn[], error: null }),
  });
  // A change to a transaction re-reads both: the list and the figures.
  const refreshTransactions = useCallback(() => {
    void refreshTransactionList();
    void refreshPeriodTxns();
  }, [refreshTransactionList, refreshPeriodTxns]);

  const { data: budgets, loading: budLoading, error: budError, refresh: refreshBudgets } = useRealtimeQuery<Budget>({
    table: 'budgets',
    familyId,
    deps: [familyId],
    fetcher: (supabase) =>
      supabase.from('budgets').select('*').eq('family_id', familyId).order('category'),
  });

  const { data: billRows, loading: billLoading, error: billError, stale: billStale, refresh: refreshBills } = useRealtimeQuery<Bill>({
    table: 'bills',
    familyId,
    deps: [familyId, userId, BILL_READ_CONTRACT],
    fetcher: (supabase) => readCompleteBills(supabase, familyId),
  });
  const bills = useMemo(() => billLoading || billStale || billError ? [] : billRows, [billRows, billLoading, billStale, billError]);

  const { data: savingsGoals, loading: goalLoading, error: goalError, refresh: refreshGoals } = useRealtimeQuery<SavingsGoal>({
    table: 'savings_goals',
    familyId,
    deps: [familyId],
    fetcher: (supabase) =>
      supabase.from('savings_goals').select('*').eq('family_id', familyId).order('name'),
  });

  // Self-serve plan change (upgrade / downgrade / switch interval). Updates the
  // live Stripe subscription in place, or redirects to Checkout when on Free.
  const changePlan = useCallback((plan: StripePlan, startNow = false) => {
    if (!admin || !isCurrentReady()) return;
    if (reviewInFlight.current === reviewAccount || waitingReadback.current?.account === reviewAccount) return;
    startTransition(async () => {
      try {
        const res = await fetch('/api/billing/change-plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(startNow ? { plan, startNow: true } : { plan }) });
        const json = await res.json();
        // A buyer in the EU/UK asks to start inside the 14-day cancellation period first.
        if (json.code === WITHDRAWAL_CONSENT_CODE) { setConsentRetry(() => () => changePlan(plan, true)); return; }
        if (!res.ok) { reportRefusal({ error: json.error ?? tr('billingModule.couldNotChangeThePlan'), stepUp: json.stepUp }, toastError); return; }
        if (json.url) { window.location.href = json.url; return; }       // Free → Checkout
        if (json.changed) { success(tr('billingModule.planUpdatedYourNextInvoice')); }
        else if (json.message) { success(json.message); }
        await loadSub();
      } catch { toastError(tr('billingModule.couldNotChangeThePlan')); }
    });
  }, [admin, reviewAccount, isCurrentReady, loadSub, success, toastError, tr]);

  // Assertions are checked again against fresh server context. An old tab or
  // retained callback must never apply a review to a newly active household.
  const confirmReview = useCallback(async (plan: ReviewPlan, startNow = false) => {
    const currentAccount = () => renderedReviewAccount.current === reviewAccount;
    const current = () => currentAccount() && renderedReviewOwner.current === reviewOwner && isCurrentReady();
    if (!reviewPlan || !isReviewPlan(plan) || !admin || !current() || reviewInFlight.current === reviewAccount) return;
    if (waitingReadback.current?.account === reviewAccount) return;
    if (canChangeSubscriptionInPlace(subscription) && !subscription.cancel_at_period_end && slugToStripePlan(subscription.plan) === plan) return;
    reviewInFlight.current = reviewAccount;
    setPayingReview(reviewAccount);
    try {
      const res = await fetch('/api/billing/change-plan', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(startNow ? { plan, expectedUserId: userId, expectedFamilyId: familyId, startNow: true } : { plan, expectedUserId: userId, expectedFamilyId: familyId }),
      });
      const json = await res.json();
      if (!currentAccount()) return;
      if (json.code === WITHDRAWAL_CONSENT_CODE) { setConsentRetry(() => () => { void confirmReview(plan, true); }); return; }
      if (json.providerUpdated === true || (res.ok && json.changed === true)) {
        // Keep this account blocked across query changes until a real read
        // confirms the paid result. Status retries must never repeat payment.
        const awaiting: PendingReadback = { account: reviewAccount, plan, providerRef: json.providerRef ?? subscription?.provider_ref ?? null };
        waitingReadback.current = awaiting;
        setReadback(awaiting);
        setConfirmedReview({ owner: reviewOwner, plan });
        if (renderedReviewOwner.current === reviewOwner) {
          if (res.ok) success(tr('billingReview.changeConfirmed'));
          else toastError(json.error ?? tr('changePlan.stripeChangedThePlanBut'));
        }
        await loadSub();
        return;
      }
      if (!current()) return;
      if (!res.ok) { reportRefusal({ error: json.error ?? tr('billingModule.couldNotChangeThePlan'), stepUp: json.stepUp }, toastError); return; }
      if (json.url) { window.location.href = json.url; return; }
      success(tr('billingReview.alreadyCurrent'));
      await loadSub();
    } catch {
      if (current()) toastError(tr('billingModule.couldNotChangeThePlan'));
    } finally {
      if (reviewInFlight.current === reviewAccount) reviewInFlight.current = null;
      if (currentAccount()) setPayingReview(null);
    }
  }, [reviewPlan, admin, reviewAccount, reviewOwner, isCurrentReady, subscription, userId, familyId, loadSub, success, toastError, tr]);

  const refreshReviewStatus = useCallback(async () => {
    if (renderedReviewOwner.current !== reviewOwner || waitingReadback.current?.account !== reviewAccount) return;
    await loadSub();
  }, [reviewOwner, reviewAccount, loadSub]);

  // One-tap checkout from the demo upgrade flow: if `?checkout=basic|plus` is
  // present and the family is still on Free, open Stripe Checkout for that tier
  // automatically (monthly to start; they can switch to annual later). Fires once,
  // only for admins (non-admins can't purchase), only after the subscription loads.
  const autoCheckoutFired = useRef(false);
  useEffect(() => {
    if (autoCheckoutFired.current) return;
    if (hasReviewHint) return;
    if (!checkoutLevel || subReadStatus !== 'ready' || !isCurrentReady()) return;
    if (!admin) return;
    // Only when there's no paid plan yet — never re-charge an already-subscribed family.
    if (slugToStripePlan(subscription?.plan) !== null) return;
    autoCheckoutFired.current = true;
    changePlan(stripePlanFor(checkoutLevel, 'monthly'));
  }, [hasReviewHint, checkoutLevel, subReadStatus, isCurrentReady, admin, subscription, changePlan]);

  // Schedule a downgrade to Free at period end, or undo it.
  const setCancel = useCallback((resume: boolean) => {
    if (!admin || !isCurrentReady()) return;
    if (reviewInFlight.current === reviewAccount || waitingReadback.current?.account === reviewAccount) return;
    startTransition(async () => {
      try {
        const res = await fetch('/api/billing/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resume }) });
        const json = await res.json();
        if (!res.ok) { reportRefusal({ error: json.error ?? tr('billingModule.couldNotUpdateTheSubscription'), stepUp: json.stepUp }, toastError); return; }
        success(resume ? 'Your plan will continue.' : 'Your plan will end at the period’s end.');
        await loadSub();
      } catch { toastError(tr('billingModule.couldNotUpdateTheSubscription')); }
    });
  }, [admin, reviewAccount, isCurrentReady, loadSub, success, toastError, tr]);

  // ── Computed values ─────────────────────────────────────────────────────
  // A credit account's balance is money OWED: it lowers the total, as on the
  // default Finances view, the wallet and Family CFO. Added as cash, a $1,500
  // card balance beside $2,000 checking read $3,500 here and $500 there.
  const totalBalance = useMemo(
    () => accounts.reduce((s, a) => s + (a.type === 'credit' ? -(a.balance ?? 0) : (a.balance ?? 0)), 0),
    [accounts],
  );

  // The FAMILY's day (TIME-003) as a local calendar date, the convention every
  // bill due date below is parsed in (local midnight), so the month, the ringed
  // day and the due-date comparisons are all the family's. A date, not a time:
  // never stored, never turned into an instant.
  const familyDay = useFamilyCalendarToday();
  const currentMonth = familyDay.getMonth();
  const currentYear = familyDay.getFullYear();

  const currentMonthTransactions = useMemo(() =>
    periodTxns.filter((tx) => isInMonth(tx.date, currentYear, currentMonth)),
    [periodTxns, currentMonth, currentYear],
  );

  const income = useMemo(() =>
    currentMonthTransactions.filter((tx) => tx.type === 'income').reduce((s, tx) => s + Math.abs(tx.amount), 0),
    [currentMonthTransactions],
  );

  const expenses = useMemo(() =>
    currentMonthTransactions.filter((tx) => tx.type === 'expense').reduce((s, tx) => s + Math.abs(tx.amount), 0),
    [currentMonthTransactions],
  );

  const netSavings = income - expenses;

  const spendBreakdown = useMemo(() => {
    const byCategory: Record<string, number> = {};
    currentMonthTransactions
      .filter((tx) => tx.type === 'expense')
      .forEach((tx) => {
        const cat = tx.category || 'Other';
        byCategory[cat] = (byCategory[cat] ?? 0) + Math.abs(tx.amount);
      });
    const total = Object.values(byCategory).reduce((s, v) => s + v, 0);
    if (total === 0) return [];
    return Object.entries(byCategory)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 6)
      .map(([label, amt]) => ({ label, pct: Math.round((amt / total) * 100), color: categoryColor(label) }));
  }, [currentMonthTransactions]);

  // Each budget against what was spent in ITS OWN period on the family's day
  // (this week, this month or this year, both ends), as the Budget Planner
  // does: a calendar month of spend set against every budget's raw amount read
  // a $150 weekly Groceries budget as "$400 / $150" after an ordinary month,
  // and a yearly one barely moved. One budget per category, the one the
  // finance service edits and reports (budgetByCategory: the oldest row), with
  // a transaction's category matched case-insensitively, so an AI-recorded
  // "groceries" counts against "Groceries" and a legacy duplicate is not a
  // second line summing the same spend.
  const budgetProgress = useMemo(() =>
    [...budgetByCategory(budgets.map((b) => ({ ...b, amount: Number(b.amount) }))).values()].map((b) => ({
      ...b,
      spent: budgetSpent(periodTxns, b.category, b.period as Period, familyDay),
    })),
    [budgets, periodTxns, familyDay],
  );

  // Upcoming bills
  const upcomingBills = useMemo(() =>
    bills.filter((b) => {
      if (b.status === 'upcoming') return true;
      const due = parseCalendarDate(b.due_date);
      return due !== null && due >= startOfLocalDay(familyDay);  // due today is still upcoming
    }).slice(0, 5),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bills],
  );

  const circ = 251.2;

  // Full category breakdown WITH dollar amounts (Budget & Spending panel).
  const spendByCategory = useMemo(() => {
    const byCategory: Record<string, number> = {};
    currentMonthTransactions
      .filter((tx) => tx.type === 'expense')
      .forEach((tx) => {
        const cat = tx.category || 'Other';
        byCategory[cat] = (byCategory[cat] ?? 0) + Math.abs(tx.amount);
      });
    const total = Object.values(byCategory).reduce((s, v) => s + v, 0);
    if (total === 0) return [];
    return Object.entries(byCategory)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 8)
      .map(([label, amount]) => ({ label, amount, pct: Math.round((amount / total) * 100), color: categoryColor(label) }));
  }, [currentMonthTransactions]);

  // Big donut arcs (Budget & Spending) from the amount-bearing breakdown.
  const bigArcs = useMemo(() => {
    let offset = 0;
    return spendByCategory.map((s) => {
      const dash = (s.pct / 100) * circ;
      const arc = { dash, offset: circ - offset, color: s.color, key: s.label };
      offset += dash;
      return arc;
    });
  }, [spendByCategory]);

  // Budget Progress: this month's budget (each budget's limit as its monthly
  // share, one per category, as the budget list counts them) vs this month's
  // spending.
  const totalMonthlyBudget = useMemo(
    () => budgetProgress.reduce((s, b) => s + monthlyBudgetShare(b.amount, b.period), 0),
    [budgetProgress],
  );
  const budgetPct = totalMonthlyBudget > 0 ? Math.min(Math.round((expenses / totalMonthlyBudget) * 100), 999) : 0;

  // Spending by Person: this-month expenses grouped by the member who logged
  // them (transactions.created_by → family_members.user_id).
  const spendingByPerson = useMemo(() => {
    const byUser: Record<string, number> = {};
    currentMonthTransactions
      .filter((tx) => tx.type === 'expense' && tx.created_by)
      .forEach((tx) => { byUser[tx.created_by as string] = (byUser[tx.created_by as string] ?? 0) + Math.abs(tx.amount); });
    const total = Object.values(byUser).reduce((s, v) => s + v, 0);
    if (total === 0) return [];
    return Object.entries(byUser)
      .map(([uid, amount]) => {
        const m = members.find((mm) => mm.user_id === uid);
        return {
          uid,
          name: m?.display_name ?? 'Someone',
          color: m?.color ?? null,
          age: memberAge(m?.birthday ?? null, familyDay),
          isSelf: uid === userId,
          amount,
          pct: Math.round((amount / total) * 100),
        };
      })
      .sort((a, b) => b.amount - a.amount);
  }, [currentMonthTransactions, members, userId, familyDay]);

  // Month-over-month expense delta → the "Money Tip" banner.
  const lastMonthExpenses = useMemo(() => {
    const d = new Date(currentYear, currentMonth - 1, 1);
    return periodTxns
      .filter((tx) => tx.type === 'expense' && isInMonth(tx.date, d.getFullYear(), d.getMonth()))
      .reduce((s, tx) => s + Math.abs(tx.amount), 0);
  }, [periodTxns, currentMonth, currentYear]);
  const spendDeltaPct = lastMonthExpenses > 0 ? Math.round(((expenses - lastMonthExpenses) / lastMonthExpenses) * 100) : 0;

  // Mini calendar for Bills & Reminders: cells for the current month, each
  // carrying any bills due that day (colored by status).
  const calendar = useMemo(() => {
    const first = new Date(currentYear, currentMonth, 1);
    const startDow = first.getDay();
    const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
    const billsByDay: Record<number, Bill[]> = {};
    bills.forEach((b) => {
      const d = parseCalendarDate(b.due_date);
      if (d && d.getMonth() === currentMonth && d.getFullYear() === currentYear) {
        (billsByDay[d.getDate()] ??= []).push(b);
      }
    });
    const cells: ({ day: number; bills: Bill[] } | null)[] = [];
    for (let i = 0; i < startDow; i++) cells.push(null);
    for (let day = 1; day <= daysInMonth; day++) cells.push({ day, bills: billsByDay[day] ?? [] });
    return cells;
  }, [bills, currentMonth, currentYear]);
  const todayDate = familyDay.getDate();

  function billDotColor(b: Bill): string {
    if (b.status === 'paid') return 'bg-emerald-500';
    if (b.status === 'overdue') return 'bg-rose-500';
    const due = parseCalendarDate(b.due_date);
    return due !== null && due > familyDay ? 'bg-amber-500' : 'bg-brand';
  }

  // ── CRUD helpers ────────────────────────────────────────────────────────
  async function deleteTransaction(id: string) {
    if (!(await askConfirm({ title: tr('billing.deleteTransactionQ'), body: tr('confirm.cannotBeUndone') }))) return;
    const res = await settleAction(() => deleteTransactionAction(id), tr('actions.couldNotRemoveThatTransaction'), toastError, refreshTransactions);
    if (!res) return;
    if (!res.ok) return reportRefusal(res, toastError);
    success(tr('billingModule.transactionRemoved'));
    void refreshTransactions();
  }

  async function deleteBudget(id: string) {
    if (!(await askConfirm({ title: tr('billing.deleteBudgetQ'), body: tr('confirm.cannotBeUndone') }))) return;
    const res = await settleAction(() => deleteBudgetAction(id), tr('actions.couldNotRemoveThatBudget'), toastError, refreshBudgets);
    if (!res) return;
    if (!res.ok) return reportRefusal(res, toastError);
    success(tr('billingModule.budgetRemoved'));
    void refreshBudgets();
  }

  async function deleteBill(id: string) {
    if (!canWrite()) return;
    if (!(await askConfirm({ title: tr('billing.deleteBillQ'), body: tr('confirm.cannotBeUndone') }))) return;
    if (!canWrite()) return;
    const supabase = createClient();
    // A restrictive RLS policy FILTERS an update/delete rather than raising, so
    // a refused write returns zero rows and no error. `.select('id')` is what
    // makes the difference visible — without it `data` is null either way.
    const { data: rows, error } = await supabase.from('bills').delete().eq('id', id).eq('family_id', familyId).select('id');
    if (!canWrite()) return;
    if (error) return toastError(describeDbError(error));
    if (wroteNoRows(rows)) return toastError(tr('errors.thatChangeWasNotSaved'));
    success(tr('billingModule.billRemoved'));
    void refreshBills();
  }

  async function markBillPaid(bill: Bill) {
    if (!canWrite() || bill.family_id !== familyId) return;
    // Without bills.due_day (0488) a clamped roll moves only if the person says yes.
    const confirmClampedDay = (refusal: DueDayNotKept) => askConfirm(dueDayNotKeptQuestion(refusal, tr, fmtDate, locale.code));
    let before0488: Awaited<ReturnType<typeof saveBillPaymentBefore0488>> = null;
    if (!billPaidPatch(bill, clock.todayKey())) {
      // A row read without due_day is paid as before 0488 once the database
      // confirms the column is missing; otherwise the person confirms its schedule.
      before0488 = bill.due_day === undefined ? await saveBillPaymentBefore0488(createClient(), familyId, bill, clock.todayKey(), canWrite, { confirmClampedDay }) : null;
      if (!before0488) {
        if (!canWrite()) return;
        const selection = { bill, owner: paymentOwner, ticket: ++paymentTicket.current };
        currentPayment.current = selection; setPaymentSelection(selection); return;
      }
    }
    const supabase = createClient();
    const { data: rows, error } = before0488 ?? await saveBillPayment(supabase, familyId, bill, clock.todayKey(), undefined, false, canWrite, { confirmClampedDay });
    if (!canWrite()) return;
    if (isDueDayNotKept(error)) return toastError(tr('bills.dueDayNeedsDatabaseUpdate', { day: error.day }));
    if (error) return toastError(isMissingBillDueDay(error) ? tr('bills.scheduleUnavailable') : describeDbError(error));
    if (wroteNoRows(rows)) { toastError(tr('errors.thatChangeWasNotSaved')); void refreshBills(); return; }
    success(tr('billingModule.billMarkedAsPaid'));
    void refreshBills();
  }

  async function deleteGoal(id: string) {
    if (!(await askConfirm({ title: tr('billing.deleteGoalQ'), body: tr('confirm.cannotBeUndone') }))) return;
    const res = await settleAction(() => deleteSavingsGoalAction(id), tr('actions.couldNotRemoveThatSavings'), toastError, refreshGoals);
    if (!res) return;
    if (!res.ok) return reportRefusal(res, toastError);
    success(tr('billingModule.goalRemoved'));
    void refreshGoals();
  }

  async function deleteAccount(id: string) {
    if (!canWrite()) return;
    if (!(await askConfirm({ title: tr('billing.deleteAccountQ'), body: tr('billing.deleteAccountBody') }))) return;
    if (!canWrite()) return;
    const supabase = createClient();
    const { data: rows, error } = await supabase.from('financial_accounts').delete().eq('id', id).eq('family_id', familyId).select('id');
    if (!canWrite()) return;
    if (error) return toastError(describeDbError(error));
    if (wroteNoRows(rows)) return toastError(tr('errors.thatChangeWasNotSaved'));
    success(tr('billingModule.accountRemoved'));
    void refreshAccounts();
  }

  function refreshAll() {
    void refreshAccounts();
    void refreshTransactions();
    void refreshBudgets();
    void refreshBills();
    void refreshGoals();
  }

  // ── Loading / Error states ──────────────────────────────────────────────
  const anyLoading = accLoading || txLoading || periodLoading || budLoading || billLoading || (billStale && !billError) || goalLoading;
  const anyError = accError || txError || periodError || budError || billError || goalError;

  const status = subscription?.status ?? 'trialing';
  const subConfig = STATUS_CONFIG[status];
  const plan = PLAN_LABELS[subscription?.plan ?? 'free'] ?? PLAN_LABELS.free;
  // One-plan mode names the plus slugs after the one plan.
  const planDisplayName = SINGLE_PLAN_MODE && planLevel(subscription?.plan ?? null) === 2 ? SINGLE_PLAN.name : tr(plan.nameKey);
  const hasActiveAccess = ['active', 'trialing'].includes(status);
  // What the family's own plan includes: the same list the plan picker shows
  // for that tier. Free has none; the picker below lists what each plan adds.
  const currentTier = TIER_DEFS.find((d) => d.level === planLevel(subscription?.plan ?? null));
  // A live paid plan (drives the Cancel control) + whether a cancel is scheduled.
  const hasPaidPlan = slugToStripePlan(subscription?.plan) !== null && ['active', 'trialing', 'past_due'].includes(status);
  const subCanceling = Boolean(subscription?.cancel_at_period_end) && hasPaidPlan;

  if (anyLoading) return <SkeletonList />;
  if (anyError) return <ErrorState message={anyError} onRetry={refreshAll} />;

  // ── Render helpers ──────────────────────────────────────────────────────
  const renderOverview = () => (
    <>
      {/* Overview */}
      <div className="rounded-2xl border border-border bg-surface/40 p-4 sm:p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-semibold">{tr('billing.overview')}</h2>
          <button onClick={() => setTab('reports')} className="flex items-center gap-0.5 text-xs font-semibold text-brand-text hover:underline">{tr('billing.viewFullReport')} <ChevronRight className="h-3.5 w-3.5" /></button>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { icon: Wallet, label: tr('billingModule.totalBalance'), value: fmtCurrency(totalBalance), circle: 'bg-violet-600',
              foot: (
                <span className={cn('flex items-center gap-1 font-medium', netSavings >= 0 ? 'text-emerald-400' : 'text-rose-400')}>
                  {netSavings >= 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownLeft className="h-3 w-3" />}
                  {fmtCurrency(Math.abs(netSavings))} {tr('billing.thisMonth')}
                </span>
              ) },
            { icon: ArrowDownLeft, label: tr('billingModule.income'), value: fmtCurrency(income), circle: 'bg-emerald-500', foot: <span className="text-muted">{tr('billing.thisMonth')}</span> },
            { icon: ArrowUpRight, label: tr('billingModule.expenses'), value: fmtCurrency(expenses), circle: 'bg-rose-500', foot: <span className="text-muted">{tr('billing.thisMonth')}</span> },
            { icon: PiggyBank, label: tr('billingModule.savings'), value: fmtCurrency(netSavings), circle: 'bg-blue-500', foot: <span className="text-muted">{tr('billing.thisMonth')}</span> },
          ].map(({ icon: Icon, label, value, circle, foot }) => (
            <div key={label} className="rounded-xl border border-border bg-bg/40 p-3 sm:p-4">
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 truncate text-xs font-medium text-muted">{label}</p>
                <div className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-full text-white sm:h-10 sm:w-10', circle)}><Icon className="h-4 w-4 sm:h-5 sm:w-5" /></div>
              </div>
              <p className="mt-1.5 text-lg font-black tabular-nums sm:text-2xl">{value}</p>
              <p className="mt-0.5 truncate text-xs">{foot}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Budget & Spending + Recent Transactions */}
      <div className="grid gap-5 xl:grid-cols-[1.35fr_1fr]">
        {/* Budget & Spending */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <h2 className="mb-4 font-semibold">{tr('billing.budgetAmpSpending')}</h2>
          {spendByCategory.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted">{tr('billing.noSpendingRecordedThisMonthAdd')}</p>
          ) : (
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
              <div className="relative mx-auto h-40 w-40 shrink-0">
                <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
                  <circle cx="50" cy="50" r="40" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="12" />
                  {bigArcs.map((a) => a.dash > 0 && (
                    <circle key={a.key} cx="50" cy="50" r="40" fill="none" stroke={a.color} strokeWidth="12"
                      strokeDasharray={`${a.dash} ${circ}`} strokeDashoffset={a.offset} strokeLinecap="butt" />
                  ))}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-lg font-black tabular-nums">{fmtCurrency(expenses)}</span>
                  <span className="text-[10px] text-muted">{tr('billing.totalSpent')}</span>
                </div>
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                {spendByCategory.map((s) => (
                  <div key={s.label} className="flex items-center gap-2.5 text-sm">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
                    <span className="flex-1 truncate text-muted">{categoryLabel(tr, s.label)}</span>
                    <span className="shrink-0 font-semibold tabular-nums">{fmtCurrency(s.amount)}</span>
                    <span className="w-8 shrink-0 text-right text-xs text-muted tabular-nums">{s.pct}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {/* Budget Progress */}
          <div className="mt-5 border-t border-border pt-4">
            <div className="mb-1.5 flex items-center justify-between">
              <p className="text-sm font-semibold">{tr('billing.budgetProgress')}</p>
              <span className="text-xs font-semibold text-muted tabular-nums">{totalMonthlyBudget > 0 ? `${budgetPct}%` : '—'}</span>
            </div>
            {totalMonthlyBudget > 0 ? (
              <>
                <p className="mb-2 text-xs text-muted tabular-nums">{fmtCurrency(expenses)} of {fmtCurrency(totalMonthlyBudget)}</p>
                <div className="h-2.5 rounded-full bg-border">
                  <div className={cn('h-full rounded-full transition-all', budgetPct > 100 ? 'bg-rose-500' : 'bg-emerald-500')} style={{ width: `${Math.min(budgetPct, 100)}%` }} />
                </div>
                <p className={cn('mt-2 text-xs font-medium', budgetPct > 100 ? 'text-rose-400' : 'text-emerald-400')}>
                  {budgetPct > 100 ? tr('billing.overBudgetBy', { amount: fmtCurrency(expenses - totalMonthlyBudget) }) : tr('billing.onTrack')}
                </p>
              </>
            ) : (
              <button onClick={() => setTab('budgets')} className="text-xs font-semibold text-brand-text hover:underline">{tr('billing.setAMonthlyBudget')}</button>
            )}
          </div>
        </div>

        {/* Recent Transactions */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{tr('billing.recentTransactions')}</h2>
            <button onClick={() => setTab('transactions')} className="flex items-center gap-0.5 text-xs font-semibold text-brand-text hover:underline">{tr('billing.viewAll')} <ChevronRight className="h-3.5 w-3.5" /></button>
          </div>
          {transactions.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">{tr('billing.noTransactionsYet')}</p>
          ) : (
            <div className="space-y-0.5">
              {transactions.slice(0, 8).map((tx) => (
                <div key={tx.id} className="flex items-center gap-3 rounded-xl px-1.5 py-2 hover:bg-bg/40">
                  <div className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl', tx.type === 'income' ? 'bg-emerald-500/15' : 'bg-bg/60')}
                    style={tx.type !== 'income' ? { background: `${categoryColor(tx.category || 'Other')}22` } : undefined}>
                    {tx.type === 'income'
                      ? <ArrowDownLeft className="h-4 w-4 text-emerald-400" />
                      : <span className="h-2.5 w-2.5 rounded-full" style={{ background: categoryColor(tx.category || 'Other') }} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{tx.name}</p>
                    <p className="truncate text-xs text-muted">{categoryLabel(tr, tx.category)}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={cn('text-sm font-bold tabular-nums', tx.type === 'income' ? 'text-emerald-400' : 'text-fg')}>
                      {tx.type === 'income' ? '+' : '-'}{fmtCurrency(Math.abs(tx.amount))}
                    </p>
                    <p className="text-[11px] text-muted">{fmtDate(tx.date)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bills & Reminders + Spending by Person */}
      <div className="grid gap-5 xl:grid-cols-[1.35fr_1fr]">
        {/* Bills & Reminders */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{tr('billing.billsAmpReminders')}</h2>
            <button onClick={() => setTab('bills')} className="flex items-center gap-0.5 text-xs font-semibold text-brand-text hover:underline">{tr('billing.viewCalendar')} <ChevronRight className="h-3.5 w-3.5" /></button>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            {/* Mini calendar */}
            <div>
              <p className="mb-2 text-center text-sm font-semibold">{fmtDate(`${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-01`, 'MMMM yyyy')}</p>
              <div className="grid grid-cols-7 gap-y-1 text-center text-[10px] text-muted">
                {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, idx) => <span key={idx}>{d}</span>)}
              </div>
              <div className="mt-1 grid grid-cols-7 gap-y-1 text-center text-xs">
                {calendar.map((cell, idx) => (
                  <div key={idx} className="flex flex-col items-center gap-0.5 py-0.5">
                    {cell ? (
                      <>
                        <span className={cn('grid h-6 w-6 place-items-center rounded-full tabular-nums',
                          cell.day === todayDate ? 'bg-brand font-bold text-white' : 'text-fg')}>{cell.day}</span>
                        <span className="flex h-1.5 items-center gap-0.5">
                          {cell.bills.slice(0, 3).map((b) => <span key={b.id} className={cn('h-1.5 w-1.5 rounded-full', billDotColor(b))} />)}
                        </span>
                      </>
                    ) : <span className="h-6 w-6" />}
                  </div>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-[10px] text-muted">
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-brand" /> {tr('billing.billDue')}</span>
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" /> {tr('billing.paid')}</span>
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-500" /> {tr('billing.upcoming')}</span>
              </div>
            </div>
            {/* Upcoming bills */}
            <div>
              <p className="mb-2 text-sm font-semibold">{tr('billing.upcomingBills')}</p>
              {upcomingBills.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted">{tr('billing.nothingDueSoon')}</p>
              ) : (
                <div className="space-y-2.5">
                  {upcomingBills.map((b) => (
                    <div key={b.id} className="flex items-center gap-2.5">
                      <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg" style={{ background: `${categoryColor(b.category || 'Other')}22` }}>
                        <Receipt className="h-4 w-4" style={{ color: categoryColor(b.category || 'Other') }} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{b.name}</p>
                        <p className="text-xs text-muted">Due {fmtDate(b.due_date)}</p>
                      </div>
                      <p className="shrink-0 text-sm font-bold tabular-nums">{fmtCurrency(b.amount)}</p>
                      {isManager(role) && b.is_recurring && <Button size="sm" variant="outline" onClick={() => openSchedule(b)}>{tr('bills.editSchedule')}</Button>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Spending by Person */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{tr('billing.spendingByPerson')}</h2>
            <span className="text-xs text-muted">{tr('billing.thisMonth')}</span>
          </div>
          {spendingByPerson.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">{tr('billing.noAttributedSpendingYetThisMonth')}</p>
          ) : (
            <div className="space-y-3.5">
              {spendingByPerson.map((p) => (
                <div key={p.uid} className="flex items-center gap-3">
                  <Avatar name={p.name} color={p.color} size={36} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-semibold">
                        {p.name}{p.isSelf ? ' (You)' : p.age != null ? ` (${p.age})` : ''}
                      </p>
                      <p className="shrink-0 text-sm font-bold tabular-nums">{fmtCurrency(p.amount)}</p>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <div className="h-1.5 flex-1 rounded-full bg-border">
                        <div className="h-full rounded-full bg-brand" style={{ width: `${p.pct}%` }} />
                      </div>
                      <span className="w-8 shrink-0 text-right text-[11px] text-muted tabular-nums">{p.pct}%</span>
                    </div>
                  </div>
                </div>
              ))}
              <button onClick={() => setTab('reports')} className="flex w-full items-center justify-center gap-0.5 pt-1 text-sm font-semibold text-brand-text hover:underline">
                {tr('billing.viewFullBreakdown')} <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Money Tip */}
      <div className="flex flex-col gap-3 rounded-2xl border border-brand/25 bg-gradient-to-r from-violet-600/10 to-blue-900/10 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex items-start gap-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-amber-400/20 text-amber-300"><Lightbulb className="h-5 w-5" /></div>
          <div className="min-w-0">
            <p className="text-sm font-bold">{tr('billing.moneyTip')}</p>
            <p className="text-xs text-muted">
              {lastMonthExpenses === 0
                ? tr('billing.logFullMonth')
                : spendDeltaPct < 0
                  ? tr('billing.spentLessPct', { pct: Math.abs(spendDeltaPct) })
                  : spendDeltaPct > 0
                    ? tr('billing.spendingMorePct', { pct: spendDeltaPct })
                    : tr('billing.spendingInLine')}
            </p>
          </div>
        </div>
        <AiInsight kind="billing" label={tr('billing.viewInsights')} variant="primary" className="shrink-0 justify-center" />
      </div>
    </>
  );

  const renderTransactions = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{tr('billing.allTransactions')}</h2>
        <Button size="sm" onClick={() => setShowAddTransaction(true)}><Plus className="h-4 w-4" /> Add</Button>
      </div>
      {transactions.length === 0 ? (
        <EmptyState icon={Receipt} title={tr('billing.noTransactions')} description={tr('billingModule.addYourFirstTransactionTo')}
          action={<Button onClick={() => setShowAddTransaction(true)}><Plus className="h-4 w-4" /> {tr('billing.addTransaction')}</Button>} />
      ) : (
        <div className="rounded-2xl border border-border bg-surface/40 divide-y divide-border">
          {transactions.map((tx) => (
            <div key={tx.id} className="flex items-center gap-3 px-4 py-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface/40">
                {tx.type === 'income' ? <ArrowDownLeft className="h-5 w-5 text-emerald-400" /> : <ArrowUpRight className="h-5 w-5 text-rose-400" />}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold truncate">{tx.name}</p>
                <p className="text-xs text-muted">{categoryLabel(tr, tx.category)} · {fmtDate(tx.date)}</p>
              </div>
              <p className={cn('text-sm font-bold shrink-0', tx.type === 'income' ? 'text-emerald-400' : 'text-fg')}>
                {tx.type === 'income' ? '+' : '-'}{fmtCurrency(Math.abs(tx.amount))}
              </p>
              <button aria-label={tr('a11y.delete')} onClick={() => deleteTransaction(tx.id)} className="p-1.5 rounded-lg text-muted hover:text-red-400 hover:bg-surface/40">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const renderBudgets = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{tr('billing.budgets')}</h2>
        <Button size="sm" onClick={() => setShowAddBudget(true)}><Plus className="h-4 w-4" /> {tr('billing.addBudget')}</Button>
      </div>
      {budgetProgress.length === 0 ? (
        <EmptyState icon={Wallet} title={tr('billing.noBudgets')} description={tr('billingModule.setSpendingLimitsByCategory')}
          action={<Button onClick={() => setShowAddBudget(true)}><Plus className="h-4 w-4" /> {tr('billing.addBudget')}</Button>} />
      ) : (
        <div className="space-y-4">
          {budgetProgress.map((b) => {
            const pct = pctOf(b.spent, b.amount);
            const over = b.spent > b.amount;
            const remaining = b.amount - b.spent;
            return (
              <div key={b.id} className="rounded-2xl border border-border bg-surface/40 p-4">
                <div className="mb-2 flex items-center justify-between">
                  <div>
                    <p className="font-semibold">{categoryLabel(tr, b.category)}</p>
                    <p className="text-xs text-muted capitalize">{b.period}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={cn('text-sm font-bold', over ? 'text-red-400' : 'text-muted')}>
                      {fmtCurrency(b.spent)} / {fmtCurrency(b.amount)}
                    </span>
                    <button aria-label={tr('a11y.delete')} onClick={() => deleteBudget(b.id)} className="p-1.5 rounded-lg text-muted hover:text-red-400 hover:bg-surface/40">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <div className="h-2.5 rounded-full bg-border">
                  <div className={cn('h-full rounded-full transition-all', over ? 'bg-red-500' : 'bg-emerald-500')} style={{ width: `${pct}%` }} />
                </div>
                <p className={cn('mt-1.5 text-xs', over ? 'text-red-400' : 'text-muted')}>
                  {over ? tr('billing.overBudgetBy', { amount: fmtCurrency(Math.abs(remaining)) }) : tr('billing.amountRemaining', { amount: fmtCurrency(remaining) })}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const renderBills = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{tr('billing.bills')}</h2>
        {canManage && <Button size="sm" onClick={openBillForm}><Plus className="h-4 w-4" /> {tr('billing.addBill')}</Button>}
      </div>
      {bills.length === 0 ? (
        <EmptyState icon={Receipt} title={tr('billing.noBills')} description={tr('billingModule.trackYourRecurringBillsAnd')}
          action={canManage ? <Button onClick={openBillForm}><Plus className="h-4 w-4" /> {tr('billing.addBill')}</Button> : undefined} />
      ) : (
        <div className="space-y-3">
          {bills.map((b) => (
            <div key={b.id} className="flex items-center gap-3 rounded-2xl border border-border bg-surface/40 p-4">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface/40">
                <Receipt className="h-5 w-5 text-brand-text" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold">{b.name}</p>
                <p className="text-xs text-muted">
                  Due {fmtDate(b.due_date)}
                  {b.is_recurring && ` · ${b.recurrence}`}
                  {b.category && ` · ${categoryLabel(tr, b.category)}`}
                </p>
              </div>
              <Badge tone={b.status === 'paid' ? 'success' : b.status === 'overdue' ? 'danger' : 'neutral'}>
                {b.status}
              </Badge>
              <p className="text-sm font-bold shrink-0">{fmtCurrency(b.amount)}</p>
              {canManage && <div className="flex gap-1">
                {isManager(role) && b.is_recurring && <Button size="sm" variant="outline" onClick={() => openSchedule(b)}>{tr('bills.editSchedule')}</Button>}
                {b.status !== 'paid' && (
                  <button onClick={() => markBillPaid(b)} className="p-1.5 rounded-lg text-muted hover:text-emerald-400 hover:bg-surface/40" title={tr('billing.markPaid')}>
                    <CheckCircle2 className="h-4 w-4" />
                  </button>
                )}
                <button aria-label={tr('a11y.delete')} onClick={() => deleteBill(b.id)} className="p-1.5 rounded-lg text-muted hover:text-red-400 hover:bg-surface/40">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const renderSavingsGoals = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{tr('billing.savingsGoals')}</h2>
        <Button size="sm" onClick={() => setShowAddGoal(true)}><Plus className="h-4 w-4" /> {tr('billing.addGoal')}</Button>
      </div>
      {savingsGoals.length === 0 ? (
        <EmptyState icon={PiggyBank} title={tr('billing.noSavingsGoals')} description={tr('billingModule.setASavingsGoalTo')}
          action={<Button onClick={() => setShowAddGoal(true)}><Plus className="h-4 w-4" /> {tr('billing.addGoal')}</Button>} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {savingsGoals.map((g) => {
            const pct = g.target_amount > 0 ? Math.min((g.current_amount / g.target_amount) * 100, 100) : 0;
            return (
              <div key={g.id} className="rounded-2xl border border-border bg-surface/40 p-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">{g.emoji || '🎯'}</span>
                    <div>
                      <p className="font-semibold text-sm">{g.name}</p>
                      <p className="text-xs text-muted">{pct.toFixed(0)}{tr('billing.saved')}</p>
                    </div>
                  </div>
                  <button aria-label={tr('a11y.delete')} onClick={() => deleteGoal(g.id)} className="p-1.5 rounded-lg text-muted hover:text-red-400 hover:bg-surface/40">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="mb-2 h-2.5 rounded-full bg-border">
                  <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
                </div>
                <div className="flex justify-between text-xs text-muted">
                  <span>{fmtCurrency(g.current_amount)}</span>
                  <span>{fmtCurrency(g.target_amount)}</span>
                </div>
                {g.target_date && (
                  <p className="mt-2 text-xs text-muted">Target: {fmtDate(g.target_date)}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const renderReports = () => (
    <div className="space-y-5">
      <h2 className="font-semibold">{tr('billing.monthlyReport')}</h2>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-border bg-surface/40 p-4 text-center">
          <p className="text-xs text-muted">{tr('billing.totalIncome')}</p>
          <p className="text-2xl font-black text-emerald-400">{fmtCurrency(income)}</p>
        </div>
        <div className="rounded-2xl border border-border bg-surface/40 p-4 text-center">
          <p className="text-xs text-muted">{tr('billing.totalExpenses')}</p>
          <p className="text-2xl font-black text-rose-400">{fmtCurrency(expenses)}</p>
        </div>
        <div className="rounded-2xl border border-border bg-surface/40 p-4 text-center">
          <p className="text-xs text-muted">{tr('billing.netSavings')}</p>
          <p className={cn('text-2xl font-black', netSavings >= 0 ? 'text-emerald-400' : 'text-rose-400')}>{fmtCurrency(netSavings)}</p>
        </div>
      </div>

      {spendBreakdown.length > 0 && (
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <h3 className="mb-4 font-semibold">{tr('billing.spendingByCategory')}</h3>
          <div className="space-y-3">
            {spendBreakdown.map(({ label, pct, color }) => (
              <div key={label}>
                <div className="mb-1 flex justify-between text-sm">
                  <span className="font-medium">{label}</span>
                  <span className="text-muted">{pct}%</span>
                </div>
                <div className="h-2 rounded-full bg-border">
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-border bg-surface/40 p-5">
        <h3 className="mb-4 font-semibold">{tr('billing.accountsSummary')}</h3>
        {accounts.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted">{tr('billing.noAccountsLinked')}</p>
        ) : (
          <div className="space-y-3">
            {accounts.map((a) => (
              <div key={a.id} className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold">{a.name}</p>
                  <p className="text-xs text-muted capitalize">{a.type}{a.last_four ? ` ···${a.last_four}` : ''}</p>
                </div>
                <p className="text-sm font-bold">{fmtCurrency(a.balance ?? 0)}</p>
              </div>
            ))}
            <div className="border-t border-border pt-3 flex justify-between">
              <span className="text-sm text-muted">{tr('billing.total')}</span>
              <span className="text-sm font-black">{fmtCurrency(totalBalance)}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const renderTabContent = () => {
    switch (tab) {
      case 'overview': return renderOverview();
      case 'transactions': return renderTransactions();
      case 'budgets': return renderBudgets();
      case 'bills': return renderBills();
      case 'savingsGoals': return renderSavingsGoals();
      case 'reports': return renderReports();
      default: return renderOverview();
    }
  };

  // A family sent here by the plan gate (?upgrade=1&need=N) or the demo's
  // plan picker (?checkout=…) came for this card, not for the transactions:
  // it renders first for them, where PlanManager says which plan unlocks the
  // feature they tapped (or, for anyone but a parent, who to ask), and in its
  // usual place below the tabs otherwise. Page audit B7 (P-13).
  const planCard = (
    <div id="plan" className="rounded-2xl border border-border bg-surface/30 p-5">
      <div className="mb-4 flex items-center gap-3">
        <CreditCard className="h-5 w-5 text-brand-text" />
        <h2 className="font-semibold">{tr('billing.bubalySubscription')}</h2>
      </div>
      {/* #437 states the recorded measure; #446 derives the price
          comparison from it and hides itself when ineligible. Both PRs
          mount their own card here and test for it, so both stay. */}
      <div className="mb-4"><FamilyDeliveredValue /></div>
      <div className="mb-4"><FamilyValueComparison /></div>
      {/* #475/#481 replaced the boolean with a three-state read so a
          FAILED subscription lookup stops looking like "no plan". */}
      {subReadStatus === 'loading' ? <SkeletonList /> : subReadStatus === 'unavailable' ? (
        <ErrorState message={tr('changePlan.subscriptionStatusIsTemporarilyUnavailable')} onRetry={() => void loadSub()} />
      ) : (
        <>
          <div className="mb-4 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-lg font-bold">{planDisplayName}</p>
              <p className="mt-1 text-sm text-muted">{tr(plan.descriptionKey)}</p>
              {subscription?.current_period_end && (
                <p className="mt-2 text-sm text-muted">
                  {subCanceling
                    ? `Cancels — access until ${fmtDate(subscription.current_period_end)}`
                    : `${['canceled', 'incomplete_expired'].includes(status) ? 'Access until' : 'Renews'} ${fmtDate(subscription.current_period_end)}`}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Badge tone={subConfig.tone as 'success' | 'warning' | 'danger' | 'neutral'}>
                <span className="flex items-center gap-1">{subConfig.icon} {tr(subConfig.labelKey)}</span>
              </Badge>
              {admin && subscription && (
                <Button size="sm" variant="ghost" loading={pending} disabled={reviewBusy || reviewNeedsReadback} onClick={() => {
                  if (admin && isCurrentReady() && reviewInFlight.current !== reviewAccount && waitingReadback.current?.account !== reviewAccount) startTransition(async () => { const r = await openPortal(); if (!r.ok) toastError(r.error ?? tr('billingModule.portalUnavailable')); });
                }}>{tr('billing.paymentAmpInvoices')}</Button>
              )}
            </div>
          </div>

          {/* Scheduled-cancel banner with one-tap Resume. */}
          {admin && subCanceling && (
            <div className="mb-4 flex flex-col gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between">
              <span>{tr('billing.yourPlanEndsOn')} {subscription?.current_period_end ? fmtDate(subscription.current_period_end) : 'the period end'} {tr('billing.andDropsToFree')}</span>
              <Button size="sm" loading={pending} disabled={reviewBusy || reviewNeedsReadback} onClick={() => setCancel(true)}>{tr('billing.resumePlan')}</Button>
            </div>
          )}

          {/* Plan picker — always available to admins so they can upgrade,
              downgrade, or switch billing interval at any time. */}
          {admin && !hasReviewHint && !reviewNeedsReadback && (
            <PlanManager currentSlug={subscription?.plan ?? null} highlight={needLevel} pending={pending || reviewBusy} onChoose={changePlan} />
          )}
          <Modal open={consentRetry !== null} onClose={() => setConsentRetry(null)} title={tr('withdrawalConsent.title')}>
            <WithdrawalConsent pending={pending || reviewBusy} onBack={() => setConsentRetry(null)}
              onContinue={() => { const retry = consentRetry; setConsentRetry(null); retry?.(); }} />
          </Modal>
          {admin && effectiveReviewPlan && (
            <SelectedPlanReview key={JSON.stringify([familyId, userId, role, reviewQuery, reviewNeedsReadback])}
              initialPlan={effectiveReviewPlan} familyName={family.name} currentSlug={subscription?.plan ?? null}
              hasLiveSubscription={canChangeSubscriptionInPlace(subscription)} canceling={!!subscription?.cancel_at_period_end}
              pending={reviewBusy} syncPending={reviewNeedsReadback} onRefresh={refreshReviewStatus} onConfirm={confirmReview} />
          )}
          {hasReviewHint && !reviewPlan && (
            <div className="rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm" role="status">
              <p>{tr('billingReview.invalid')}</p>
              <Link href="/pricing" className="mt-2 inline-block font-semibold underline underline-offset-2">{tr('billingReview.chooseAgain')}</Link>
            </div>
          )}
          {admin && !hasReviewHint && !reviewNeedsReadback && serviceFeeNotice && (
            <p className="mt-3 text-center text-xs text-muted">{serviceFeeNotice}</p>
          )}

          {/* Cancel control for paying families that aren't already canceling. */}
          {admin && hasPaidPlan && !subCanceling && (
            <div className="mt-3 text-right">
              <button onClick={() => setCancel(false)} disabled={pending || reviewBusy || reviewNeedsReadback} className="text-xs text-muted underline underline-offset-2 hover:text-danger disabled:opacity-50">
                {tr('billing.cancelAmpDowngradeToFree')}
              </button>
            </div>
          )}
          {/* This grid used to be one fixed list for every plan, so a Free
              family whose card said "up to 5 members" saw "Unlimited family
              members", "All modules" and "Priority support" ticked beside it.
              Page audit B7 (P-14). */}
          {currentTier && (
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {currentTier.features.map((f) => (
                <div key={f} className="flex items-center gap-2 text-xs text-muted">
                  <CheckCircle2 className={cn('h-3.5 w-3.5 shrink-0', hasActiveAccess ? 'text-emerald-400' : 'text-muted/60')} />{tr(f)}
                </div>
              ))}
            </div>
          )}
          {!admin && <p className="mt-4 text-center text-sm text-muted">{tr('billing.contactYourFamilyAdminToManage')}</p>}
        </>
      )}
    </div>
  );

  if (!seesHouseholdMoney) {
    return (
      <div className="module-page">
        <PageHeader title={tr('billing.finances')} description={tr('householdMoney.keptByParentsBody')} />
        {planCard}
      </div>
    );
  }

  return (
    <div className="module-with-sidebar">
      <div className="module-main module-page">
        <PageHeader
          title={tr('billing.finances')}
          description={tr('billingModule.stayOnTopOfYour')}
          action={
            <div className="flex items-center gap-2">
              <Button onClick={() => setShowAddTransaction(true)}><Plus className="h-4 w-4" /> {tr('billing.addTransaction')}</Button>
              {canManage && <Button variant="secondary" onClick={openAccount}><Link2 className="h-4 w-4" /> {tr('billing.linkAccount')}</Button>}
              <AiInsight kind="billing" iconOnly />
            </div>
          }
        />

        {needLevel !== undefined && planCard}

        <div className="flex items-center justify-between border-b border-border">
          <div className="tab-bar">
            {TABS.map((t) => (
              <button key={t} onClick={() => setTab(t)} className={cn('tab-item', tab === t ? 'tab-item-active' : 'tab-item-inactive')}>
                {tr(`billingModule.tab.${t}`)}
              </button>
            ))}
          </div>
        </div>

        {renderTabContent()}

        {/* ── Stripe Subscription Section ────────────────────────────────── */}
        {needLevel === undefined && planCard}
      </div>

      {/* Sidebar — stacks below the main column on mobile, right rail on desktop */}
      <aside className="module-sidebar flex flex-col gap-5">
        {/* Accounts */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{tr('billing.accounts')}</h2>
          </div>
          {accounts.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted">{tr('billing.noAccountsLinkedYet')}</p>
          ) : (
            <div className="space-y-3">
              {accounts.map((a) => {
                const color = ACCOUNT_TYPE_COLORS[a.type] ?? 'bg-gray-500';
                return (
                  <div key={a.id} className="flex items-center gap-3 group">
                    <div className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-lg', color + '/20')}>
                      <div className={cn('h-3 w-3 rounded-full', color)} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold">{a.name}</p>
                      <p className="text-xs text-muted capitalize">{a.type}{a.last_four ? ` ···${a.last_four}` : ''}</p>
                    </div>
                    <p className="text-sm font-bold shrink-0">{fmtCurrency(a.balance ?? 0)}</p>
                    {canManage && <button aria-label={tr('a11y.delete')} onClick={() => deleteAccount(a.id)} className="p-1 rounded text-muted opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100 hover:text-red-400">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>}
                  </div>
                );
              })}
            </div>
          )}
          {accounts.length > 0 && (
            <div className="mt-4 border-t border-border pt-3 flex items-center justify-between">
              <span className="text-sm text-muted">{tr('billing.total')}</span>
              <span className="text-sm font-black">{fmtCurrency(totalBalance)}</span>
            </div>
          )}
          {canManage && <button onClick={openAccount} className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-border py-2.5 text-xs font-semibold text-muted hover:text-fg">
            <Plus className="h-3.5 w-3.5" /> {tr('billing.addAccount')}
          </button>}
        </div>

        {/* Savings Goals */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{tr('billing.savingsGoals')}</h2>
            <button onClick={() => setTab('savingsGoals')} className="flex items-center gap-0.5 text-xs font-semibold text-brand-text hover:underline">{tr('billing.viewAll')} <ChevronRight className="h-3.5 w-3.5" /></button>
          </div>
          {savingsGoals.length === 0 ? (
            <div className="py-2 text-center">
              <p className="text-sm text-muted">{tr('billing.noSavingsGoalsYet')}</p>
              <button onClick={() => setShowAddGoal(true)} className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-border py-2.5 text-xs font-semibold text-muted hover:text-fg">
                <Plus className="h-3.5 w-3.5" /> {tr('billing.addGoal')}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {savingsGoals.slice(0, 4).map((g) => {
                const pct = g.target_amount > 0 ? Math.min(Math.round((g.current_amount / g.target_amount) * 100), 100) : 0;
                return (
                  <div key={g.id}>
                    <div className="flex items-center gap-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/10 text-lg">{g.emoji || '🎯'}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{g.name}</p>
                        <p className="truncate text-xs text-muted tabular-nums">{fmtCurrency(g.current_amount)} of {fmtCurrency(g.target_amount)}</p>
                      </div>
                      <span className="shrink-0 text-sm font-bold tabular-nums">{pct}%</span>
                    </div>
                    <div className="mt-2 h-1.5 rounded-full bg-border">
                      <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* Modals */}
      {canManage && showAddAccount?.owner === paymentOwner && <AddAccountModal key={`${familyId}:${userId}:${showAddAccount.ticket}`} open isCurrent={() => canWrite() && currentAccount.current === showAddAccount} onClose={() => { if (currentAccount.current === showAddAccount) { currentAccount.current = null; setShowAddAccount(null); } }} familyId={familyId} userId={userId} onDone={() => { if (canWrite() && currentAccount.current === showAddAccount) void refreshAccounts(); }} />}
      <AddTransactionModal open={showAddTransaction} onClose={() => setShowAddTransaction(false)} familyId={familyId} userId={userId} accounts={accounts} onDone={() => void refreshTransactions()} />
      <AddBudgetModal open={showAddBudget} onClose={() => setShowAddBudget(false)} familyId={familyId} userId={userId} onDone={() => void refreshBudgets()} />
      {canManage && showAddBill?.owner === paymentOwner && <AddBillModal key={`${familyId}:${userId}:${showAddBill.ticket}`} open isCurrent={() => canWrite() && currentBillForm.current === showAddBill} onClose={() => { if (currentBillForm.current === showAddBill) { currentBillForm.current = null; setShowAddBill(null); } }} familyId={familyId} userId={userId} onDone={() => { if (canWrite() && currentBillForm.current === showAddBill) void refreshBills(); }} />}
      {canManage && paymentBill && bills.some(b => b.id === paymentBill.id && b.family_id === familyId) && <BillPaymentModal key={`${familyId}:${userId}:${paymentBill.id}:${paymentSelection!.ticket}`} bill={paymentBill} familyId={familyId} isCurrent={() => canWrite() && currentPayment.current === paymentSelection} onClose={() => { if (currentPayment.current === paymentSelection) { currentPayment.current = null; setPaymentSelection(null); } }} onDone={() => { if (canWrite() && currentPayment.current === paymentSelection) void refreshBills(); }} />}
      {scheduleBill && isManager(role) && bills.some(b => b.id === scheduleBill.id && b.family_id === familyId) && <BillScheduleModal key={`${familyId}:${userId}:${scheduleBill.id}:${scheduleSelection!.ticket}`} bill={scheduleBill} isCurrent={() => currentSchedule.current === scheduleSelection && currentBillOwner.current === scheduleSelection!.owner} onClose={() => {
        if (currentSchedule.current !== scheduleSelection) return;
        currentSchedule.current = null; setScheduleSelection(null);
      }} onDone={() => { if (currentSchedule.current === scheduleSelection) void refreshBills(); }} />}
      <AddSavingsGoalModal open={showAddGoal} onClose={() => setShowAddGoal(false)} familyId={familyId} userId={userId} onDone={() => void refreshGoals()} />
    </div>
  );
}
