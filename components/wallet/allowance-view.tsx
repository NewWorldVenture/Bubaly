'use client';

// Allowance management — per-child recurring allowance rules (amount + cadence,
// pause/resume). A Basic+ feature; Free families see an upgrade prompt. The cron
// (/api/cron/wallet-allowance) pays them into the ledger automatically.
import { useState, useId } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, Pause, Play, Pencil, Lock, X, Zap } from 'lucide-react';
import Link from 'next/link';
import { PageHeader } from '@/components/app/page-header';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Field, Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/utils/cn';
import { formatCents as formatCentsIn } from '@/lib/wallet/ledger';
import { dueAllowances } from '@/lib/wallet/allowance';
import { WalletSubnav } from '@/components/wallet/wallet-subnav';
import { saveAllowanceRuleAction, toggleAllowanceRuleAction, runDueAllowancesAction } from '@/app/(app)/wallet/actions';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock } from '@/components/i18n/use-format';

export type AllowanceRow = {
  childWalletId: string; name: string; ruleId: string | null;
  amountCents: number; cadence: 'weekly' | 'biweekly' | 'monthly'; isActive: boolean; nextRunOn: string | null;
  /** This child has more than one allowance rule, and each one pays. */
  duplicate?: boolean;
};

export function AllowanceView({ rows, enabled, canManage }: { rows: AllowanceRow[]; enabled: boolean; canManage: boolean }) {
  const locale = useLocale();
  // Money follows the reader; the currency stays the money's own.
  const formatCents = (cents: number, currency?: string) =>
    formatCentsIn(cents, currency, locale.code);
  const t = useTranslations();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [editing, setEditing] = useState<AllowanceRow | null>(null);
  const [running, setRunning] = useState(false);

  // Due by the FAMILY's day (TIME-003), not Greenwich's.
  const today = useFamilyClock().todayKey();
  const due = dueAllowances(rows.map((r) => ({ isActive: r.isActive && !!r.ruleId, nextRunOn: r.nextRunOn, amountCents: r.amountCents })), today);

  async function toggle(row: AllowanceRow) {
    if (!row.ruleId) return;
    let res: Awaited<ReturnType<typeof toggleAllowanceRuleAction>>;
    try {
      res = await toggleAllowanceRuleAction({ id: row.ruleId, isActive: !row.isActive });
    } catch {
      // The request never got an answer (offline): say so.
      return toastError(t('globalError.somethingWentWrong'));
    }
    if (!res.ok) return toastError(res.error ?? 'Could not update');
    success(row.isActive ? 'Allowance paused' : 'Allowance resumed');
    router.refresh();
  }

  async function runDue() {
    setRunning(true);
    let res: Awaited<ReturnType<typeof runDueAllowancesAction>>;
    try {
      res = await runDueAllowancesAction();
    } catch {
      // The request never got an answer (offline): say so, and give the button back.
      return toastError(t('globalError.somethingWentWrong'));
    } finally {
      setRunning(false);
    }
    if (!res.ok) {
      // A run can pay some allowances before one fails. Those are paid and
      // their dates moved on, so the page re-reads rather than showing them due.
      if (res.ranCount) router.refresh();
      return toastError(res.error ?? 'Could not run allowances');
    }
    success(res.ranCount ? `Paid ${res.ranCount} allowance${res.ranCount === 1 ? '' : 's'} · ${formatCents(res.paidCents ?? 0)}` : 'Nothing due right now');
    router.refresh();
  }

  return (
    <div className="module-page">
      <PageHeader title={t('allowance.familyWallet')} description={t('allowanceView.automateWeeklyBiweeklyOrMonthly')} />
      <WalletSubnav />

      {enabled && canManage && due.count > 0 && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/20 bg-brand/5 p-4">
          <div className="flex items-center gap-3">
            <Zap className="h-5 w-5 flex-shrink-0 text-brand-text" />
            <p className="text-sm">
              <span className="font-semibold">{due.count} allowance{due.count === 1 ? '' : 's'} due</span>
              <span className="text-muted"> · {formatCents(due.totalCents)}{t('allowance.theyPayAutomaticallyOrRunThem')}</span>
            </p>
          </div>
          <Button size="sm" onClick={runDue} loading={running}>{t('allowance.runDueNow')}</Button>
        </div>
      )}

      {!enabled && (
        <div className="mb-5 flex items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
          <Lock className="h-5 w-5 flex-shrink-0 text-amber-500" />
          <div className="flex-1 text-sm">
            <p className="font-semibold">{t('allowance.automatedAllowancesAreABasicPlan')}</p>
            <p className="text-xs text-muted">{t('allowance.upgradeToScheduleRecurringAllowancesThat')}</p>
          </div>
          <Link href="/pricing" className="rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:brightness-95">{t('allowance.upgrade')}</Link>
        </div>
      )}

      {rows.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface/40 p-4 text-sm text-muted">{t('allowance.noChildWalletsYetActivateThe')}</p>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <div key={r.ruleId ?? r.childWalletId} className="flex items-center gap-3 rounded-2xl border border-border bg-surface/40 p-4">
              <Avatar name={r.name} size={36} className="rounded-full" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{r.name}</p>
                {r.ruleId ? (
                  <p className="text-xs text-muted">
                    {formatCents(r.amountCents)} · {r.cadence}
                    {r.isActive ? (r.nextRunOn ? ` · next ${r.nextRunOn}` : '') : ' · paused'}
                  </p>
                ) : (
                  <p className="text-xs text-muted">{t('allowanceView.noAllowanceSet')}</p>
                )}
                {r.duplicate && <p className="text-xs text-amber-700 dark:text-amber-300">{t('allowanceView.oneOfSeveralAllowances')}</p>}
              </div>
              {canManage && enabled && (
                <div className="flex items-center gap-1">
                  {r.ruleId && (
                    <button onClick={() => toggle(r)} className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-fg" aria-label={r.isActive ? t('uiText.pause') : t('uiText.resume')}>
                      {r.isActive ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                    </button>
                  )}
                  <button onClick={() => setEditing(r)} aria-label={r.ruleId ? t('allowanceView.editAllowanceFor', { name: r.name }) : undefined} className={cn('rounded-lg px-2.5 py-1.5 text-xs font-semibold', r.ruleId ? 'text-muted hover:bg-elevated hover:text-fg' : 'bg-brand text-white hover:brightness-95')}>
                    {r.ruleId ? <Pencil className="h-3.5 w-3.5" /> : 'Set'}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {editing && <AllowanceModal row={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function AllowanceModal({ row, onClose }: { row: AllowanceRow; onClose: () => void }) {
  const a11yId = useId();
  const t = useTranslations();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [loading, setLoading] = useState(false);
  const [amount, setAmount] = useState(row.amountCents ? String(row.amountCents / 100) : '');
  const [cadence, setCadence] = useState<AllowanceRow['cadence']>(row.cadence);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const dollars = Number(amount);
    if (!Number.isFinite(dollars) || dollars <= 0) return toastError(t('allowanceView.enterAnAmountGreaterThan'));
    setLoading(true);
    let res: Awaited<ReturnType<typeof saveAllowanceRuleAction>>;
    try {
      res = await saveAllowanceRuleAction({ id: row.ruleId ?? undefined, childWalletId: row.childWalletId, amountCents: Math.round(dollars * 100), cadence });
    } catch {
      // The request never got an answer (offline): say so, and give the button back.
      return toastError(t('globalError.somethingWentWrong'));
    } finally {
      setLoading(false);
    }
    if (!res.ok) return toastError(res.error ?? 'Could not save allowance');
    success(t('allowanceView.allowanceSaved'));
    onClose();
    router.refresh();
  }

  return (
    <Modal open onClose={onClose} title={t('allowance.allowanceFor', { name: row.name })}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('allowance.amountUsd')}>{(id) => <Input id={id} type="number" min="0" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="10.00" autoFocus />}</Field>
        <div>
          <span id={`${a11yId}-f1`} className="mb-1.5 block text-sm font-medium">{t('allowance.howOften')}</span>
          <div role="group" aria-labelledby={`${a11yId}-f1`} className="flex gap-2">
            {(['weekly', 'biweekly', 'monthly'] as const).map((c) => (
              <button key={c} type="button" onClick={() => setCadence(c)} aria-pressed={cadence === c}
                className={cn('flex-1 rounded-xl border-2 px-3 py-2 text-sm font-medium capitalize transition',
                  cadence === c ? 'border-brand bg-brand/10 text-brand-text' : 'border-border text-muted hover:border-brand/40')}>
                {c}
              </button>
            ))}
          </div>
        </div>
        <p className="flex items-center gap-1.5 text-xs text-muted"><CalendarClock className="h-3.5 w-3.5" /> {t('allowance.paidAutomaticallyInto')} {row.name}{t('allowance.aposSWalletSplitByYour')}</p>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}><X className="h-4 w-4" /> {t('allowance.cancel')}</Button>
          <Button type="submit" loading={loading}>{t('allowance.saveAllowance')}</Button>
        </div>
      </form>
    </Modal>
  );
}
