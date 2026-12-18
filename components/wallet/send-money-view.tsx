'use client';

import { useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Send, ChevronRight, X } from 'lucide-react';
import Link from 'next/link';
import { Avatar } from '@/components/ui/avatar';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils/cn';
import { formatCents as formatCentsIn } from '@/lib/wallet/ledger';
import { sendMoneyAction } from '@/app/(app)/wallet/actions';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { currencyUnit } from '@/lib/marketplace/listings';

export type SendChild = {
  id: string;
  name: string;
  color: string | null;
  spendBalance: number;
  total: number;
};

type Step = 'from' | 'to' | 'amount' | 'confirm';

/**
 * What a transfer can take from this wallet: its Spend less live card holds,
 * which is all wallet_transfer (0483) debits. Never the wallet's total (Save,
 * Give and Invest are not sent from here), and never below zero.
 */
const availableToSend = (child: SendChild) => Math.max(0, child.spendBalance);

export function SendMoneyView({ wallets, canManage }: { wallets: SendChild[]; canManage: boolean }) {
  const locale = useLocale();
  // Money follows the reader; the currency stays the money's own.
  const formatCents = (cents: number, currency?: string) =>
    formatCentsIn(cents, currency, locale.code);
  const unit = currencyUnit(locale.code);
  const t = useTranslations();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [step, setStep] = useState<Step>('from');
  const [fromChild, setFromChild] = useState<SendChild | null>(null);
  const [toChild, setToChild] = useState<SendChild | null>(null);
  const [amountDisplay, setAmountDisplay] = useState('0');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);

  const amountCents = Math.round(parseFloat(amountDisplay) * 100) || 0;
  const isValidAmount = amountCents > 0 && fromChild != null && amountCents <= availableToSend(fromChild);

  // Numpad input
  const pressKey = useCallback((key: string) => {
    setAmountDisplay((prev) => {
      if (key === 'del') {
        const next = prev.slice(0, -1);
        return next === '' || next === '0.' ? '0' : next;
      }
      if (key === '.') {
        if (prev.includes('.')) return prev;
        return prev + '.';
      }
      // digit
      if (prev === '0') return key;
      // limit to 2 decimal places
      const dotIdx = prev.indexOf('.');
      if (dotIdx >= 0 && prev.length - dotIdx > 2) return prev;
      return prev + key;
    });
  }, []);

  async function send() {
    if (!fromChild || !toChild || amountCents <= 0) return;
    setSending(true);
    const res = await sendMoneyAction({
      fromChildWalletId: fromChild.id,
      toChildWalletId: toChild.id,
      amountCents,
      note: note.trim() || undefined,
    });
    setSending(false);
    if (!res.ok) return toastError(res.error ?? 'Transfer failed');
    success(t('wallet.sentAmountToChild', { amount: formatCents(amountCents), name: toChild.name }));
    router.push('/wallet');
  }

  return (
    <div className="mx-auto max-w-md">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-4">
        <Link href="/wallet" aria-label={t('appNotFound.backToWallet')} className="rounded-xl p-2 hover:bg-elevated transition">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </Link>
        <h1 className="text-lg font-bold">{t('sendMoney.sendMoney')}</h1>
      </div>

      {/* Step: Pick sender */}
      {step === 'from' && (
        <div className="space-y-3 px-4">
          <p className="text-sm font-semibold text-muted">{t('sendMoney.fromWhichWallet')}</p>
          {!canManage ? (
            // sendMoneyAction refuses anyone but a parent or adult; say so here,
            // not after the whole flow (or as "need at least 2 wallets").
            <div role="status" className="rounded-2xl border border-border bg-surface/40 p-6 text-center text-sm text-muted">
              {t('actions.onlyAParentGuardianCan18')}
            </div>
          ) : wallets.length < 2 ? (
            <div className="rounded-2xl border border-border bg-surface/40 p-6 text-center text-sm text-muted">
              {t('sendMoney.needAtLeast2ChildWallets')}
            </div>
          ) : (
            <div className="space-y-2">
              {wallets.map((c) => (
                <button key={c.id} type="button"
                  onClick={() => { setFromChild(c); setStep('to'); }}
                  className="flex w-full items-center gap-3 rounded-2xl border border-border bg-surface/40 p-4 text-left transition hover:border-brand/40 hover:bg-brand/5">
                  <Avatar name={c.name} color={c.color ?? undefined} size={44} className="rounded-full flex-shrink-0" />
                  <div className="flex-1">
                    <p className="font-semibold">{c.name}</p>
                    <p className="text-sm text-muted">{formatCents(availableToSend(c))} available</p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Step: Pick recipient */}
      {step === 'to' && fromChild && (
        <div className="space-y-3 px-4">
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setStep('from')} className="text-sm text-brand-text hover:underline">{t('sendMoney.back')}</button>
            <p className="text-sm font-semibold text-muted">{t('sendMoney.sendTo')}</p>
          </div>
          <div className="mb-2 flex items-center gap-3 rounded-xl border border-brand/20 bg-brand/5 px-4 py-2.5">
            <Avatar name={fromChild.name} color={fromChild.color ?? undefined} size={32} className="rounded-full" />
            <div>
              <p className="text-xs text-muted">{t('sendMoney.from')}</p>
              <p className="text-sm font-semibold">{fromChild.name} · {formatCents(availableToSend(fromChild))}</p>
            </div>
          </div>
          <div className="space-y-2">
            {wallets.filter((c) => c.id !== fromChild.id).map((c) => (
              <button key={c.id} type="button"
                onClick={() => { setToChild(c); setStep('amount'); }}
                className="flex w-full items-center gap-3 rounded-2xl border border-border bg-surface/40 p-4 text-left transition hover:border-brand/40 hover:bg-brand/5">
                <Avatar name={c.name} color={c.color ?? undefined} size={44} className="rounded-full flex-shrink-0" />
                <div className="flex-1">
                  <p className="font-semibold">{c.name}</p>
                  <p className="text-sm text-muted">{formatCents(c.total)} balance</p>
                </div>
                <ChevronRight className="h-4 w-4 text-muted" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Step: Amount */}
      {step === 'amount' && fromChild && toChild && (
        <div className="flex flex-col items-center px-4">
          <button type="button" onClick={() => setStep('to')} className="mb-4 self-start text-sm text-brand-text hover:underline">{t('sendMoney.back')}</button>

          {/* Sender → recipient header */}
          <div className="mb-6 flex items-center gap-3">
            <div className="flex flex-col items-center gap-1">
              <Avatar name={fromChild.name} color={fromChild.color ?? undefined} size={40} className="rounded-full" />
              <p className="text-[11px] text-muted">{fromChild.name}</p>
            </div>
            <Send className="h-4 w-4 text-brand-text" />
            <div className="flex flex-col items-center gap-1">
              <Avatar name={toChild.name} color={toChild.color ?? undefined} size={40} className="rounded-full" />
              <p className="text-[11px] text-muted">{toChild.name}</p>
            </div>
          </div>

          {/* Amount display */}
          <div className="mb-2 text-center">
            <p className="text-5xl font-black tracking-tight">
              {unit.before && <span className="text-3xl text-muted">{unit.symbol}</span>}{amountDisplay}
              {!unit.before && <span className="text-3xl text-muted">{' '}{unit.symbol}</span>}
            </p>
            {fromChild.spendBalance > 0 && (
              <p className="mt-1 text-xs text-muted">{formatCents(fromChild.spendBalance)} {t('sendMoney.inSpendBucket')}</p>
            )}
          </div>

          {/* Quick amounts */}
          <div className="mb-4 flex gap-2">
            {[5, 10, 20, 50].map((d) => (
              <button key={d} type="button"
                onClick={() => setAmountDisplay(String(d))}
                className="rounded-full border border-border px-3 py-1 text-sm font-semibold hover:border-brand hover:text-brand-text transition">
                {formatCents(d * 100)}
              </button>
            ))}
          </div>

          {/* Numpad */}
          <div className="mb-4 grid w-full max-w-xs grid-cols-3 gap-2">
            {['1','2','3','4','5','6','7','8','9','.','0','del'].map((k) => (
              <button key={k} type="button" onClick={() => pressKey(k)}
                className={cn('rounded-2xl border border-border py-4 text-xl font-bold transition active:scale-95',
                  k === 'del' ? 'text-muted text-base hover:bg-elevated' : 'hover:bg-elevated hover:border-brand/30')}>
                {k === 'del' ? '⌫' : k}
              </button>
            ))}
          </div>

          {/* Note */}
          <div className="mb-4 w-full max-w-xs">
            <input
              type="text" placeholder={t('sendMoney.addANoteOptional')} value={note} onChange={(e) => setNote(e.target.value)} maxLength={80}
              className="h-10 w-full rounded-xl border border-border bg-bg px-3 text-sm focus-ring"
            />
          </div>

          <button type="button" onClick={() => setStep('confirm')}
            disabled={!isValidAmount}
            className="w-full max-w-xs rounded-2xl bg-brand py-3.5 text-base font-bold text-white transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50">
            {t('sendMoney.continue')}
          </button>
          {amountCents > 0 && !isValidAmount && (
            <p className="mt-2 text-center text-xs text-danger">{t('sendMoney.insufficientBalance')}</p>
          )}
        </div>
      )}

      {/* Step: Confirm */}
      {step === 'confirm' && fromChild && toChild && (
        <div className="flex flex-col items-center px-4">
          <button type="button" onClick={() => setStep('amount')} className="mb-6 self-start text-sm text-brand-text hover:underline">{t('sendMoney.back')}</button>

          <div className="mb-6 w-full rounded-2xl border border-border bg-surface/40 p-5">
            <p className="mb-4 text-center text-sm font-semibold text-muted">{t('sendMoney.reviewTransfer')}</p>
            <div className="flex items-center justify-between gap-4">
              <div className="flex flex-col items-center gap-2">
                <Avatar name={fromChild.name} color={fromChild.color ?? undefined} size={52} className="rounded-full" />
                <p className="text-sm font-semibold">{fromChild.name}</p>
              </div>
              <div className="flex flex-col items-center">
                <p className="text-2xl font-black">{formatCents(amountCents)}</p>
                <Send className="mt-1 h-5 w-5 text-brand-text" />
              </div>
              <div className="flex flex-col items-center gap-2">
                <Avatar name={toChild.name} color={toChild.color ?? undefined} size={52} className="rounded-full" />
                <p className="text-sm font-semibold">{toChild.name}</p>
              </div>
            </div>
            {note && (
              <p className="mt-4 text-center text-sm text-muted">&ldquo;{note}&rdquo;</p>
            )}
            <p className="mt-4 text-center text-[11px] text-muted">
              {t('sendMoney.debits')} {fromChild.name}{t('sendMoney.aposSSpendBucketAllocatedAcross')} {toChild.name}{t('sendMoney.aposSBuckets')}
            </p>
          </div>

          <button type="button" onClick={send} disabled={sending}
            className="w-full rounded-2xl bg-brand py-3.5 text-base font-bold text-white transition hover:brightness-95 disabled:opacity-60">
            {sending ? 'Sending…' : `Send ${formatCents(amountCents)}`}
          </button>
          <button type="button" onClick={() => router.push('/wallet')}
            className="mt-3 w-full rounded-2xl border border-border py-3 text-sm font-semibold transition hover:bg-elevated">
            {t('sendMoney.cancel')}
          </button>
        </div>
      )}
    </div>
  );
}
