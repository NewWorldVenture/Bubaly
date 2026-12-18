'use client';

// Shown over the whole app when a family's 5-day free trial has ended and they
// haven't subscribed. Offers Family Basic or Family+ (no downgrade to free), a
// link to full pricing, log out, and soft account closure. Nothing is deleted.
//
// Checkout, the portal and closing all touch the billing, so a password-only
// session of a parent who enrolled an authenticator is asked for the two-step
// code first — HERE, in the paywall. /auth/step-up is an (app) route, and this
// gate replaces every one of them, so sending the parent there drew the paywall
// again and the refused click looped. Once the code is in, the click is retried.
import { useState, useRef } from 'react';
import Link from 'next/link';
import { Crown, Sparkles, Check, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { closeAccountAction } from '@/app/(app)/account/actions';
import { BASIC_ANNUAL_CENTS, PLUS_ANNUAL_CENTS, PLUS_MONTHLY_CENTS } from '@/lib/constants/plans';
import { isSinglePlanMode, SINGLE_PLAN } from '@/lib/constants/single-plan';
import { WithdrawalConsent, WITHDRAWAL_CONSENT_CODE } from '@/components/billing/withdrawal-consent';
import { PLAN_CURRENCY } from '@/lib/marketing/value';
import { formatCents } from '@/lib/wallet/ledger';
import { cn } from '@/lib/utils/cn';
import { useLockBodyScroll } from '@/lib/hooks/use-lock-body-scroll';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { SignOutForm } from '@/components/auth/sign-out-form';
import { StepUpForm } from '@/components/auth/step-up-form';
import { useDialogBehavior } from '@/lib/a11y/use-dialog-behavior';
import { reportRefusal } from '@/lib/auth/step-up-client';

type Plan = 'basic_annual' | 'plus_annual' | 'plus_monthly';
// One-plan mode (lib/constants/single-plan.ts): the paywall offers the one plan,
// monthly or yearly, instead of Family Basic and Family+.
const SINGLE_PLAN_MODE = isSinglePlanMode();
/** The click that was refused for want of the code, retried once it is entered. */
type AwaitingCode = Plan | 'close';

/**
 * `children`: what the (app) layout puts inside the paywall beside the plans,
 * which is the social accounts a member may still disconnect (household-roles
 * N2-R1). The paywall replaces every (app) route, so nothing else could reach
 * them.
 */
export function TrialPaywallGate({ trialEndsAt, children }: { trialEndsAt?: string | null; children?: React.ReactNode }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogBehavior(dialogRef, true, { lockScroll: false });
  const t = useTranslations();
  // "{amount}/yr" is a catalogue sentence and the amount is in the reader's
  // money format: a German family reads de-DE's own wording around "119,88 $",
  // not "$119.88/yr". tests/a-german-family-reads-their-plan-price-in-their-own-format.test.ts
  // fails if de-DE lacks its own translation of the key.
  const locale = useLocale();
  const perYear = (cents: number) => t('trialPaywallGate.pricePerYear', { amount: formatCents(cents, PLAN_CURRENCY, locale.code) });
  const perMonth = (cents: number) => t('trialPaywallGate.pricePerMonth', { amount: formatCents(cents, PLAN_CURRENCY, locale.code) });
  const [consentFor, setConsentFor] = useState<Plan | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [awaitingCode, setAwaitingCode] = useState<AwaitingCode | null>(null);
  const { error: toastError, success } = useToast();

  // Blocking full-screen paywall: lock the page behind it so it can't be
  // scrolled out from under on mobile.
  useLockBodyScroll(true);

  async function checkout(plan: Plan, startNow = false) {
    if (busy) return;
    setBusy(plan);
    try {
      const res = await fetch('/api/billing/checkout', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(startNow ? { plan, startNow: true } : { plan }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.url) { window.location.href = json.url as string; return; }
      // A buyer in the EU/UK asks to start inside the 14-day cancellation period first.
      if (json.code === WITHDRAWAL_CONSENT_CODE) { setConsentFor(plan); return; }
      if (typeof json.stepUp === 'string') { reportRefusal({ error: json.error || t('trialPaywallGate.couldNotStartCheckoutPlease'), stepUp: json.stepUp }, toastError, () => setAwaitingCode(plan)); return; }
      if (res.status === 409) {
        // Stripe already holds a live subscription the local row has not caught
        // up with. The billing page sits behind this same paywall, so sending
        // the family there loops; the Stripe portal is where a subscription
        // (and a failing card) is actually managed.
        const portal = await fetch('/api/billing/portal', { method: 'POST' }).then(r => r.json()).catch(() => ({}));
        if (typeof portal.url === 'string') { window.location.href = portal.url; return; }
        if (typeof portal.stepUp === 'string') { reportRefusal({ error: portal.error || t('trialPaywallGate.couldNotStartCheckoutPlease'), stepUp: portal.stepUp }, toastError, () => setAwaitingCode(plan)); return; }
        if (typeof json.review === 'string' && json.review.startsWith('/')) { window.location.href = json.review; return; }
      }
      toastError(json.error || t('trialPaywallGate.couldNotStartCheckoutPlease'));
    } catch {
      toastError(t('trialPaywallGate.couldNotStartCheckoutPlease'));
    } finally {
      setBusy(null);
    }
  }

  async function close() {
    if (!window.confirm(t('trialPaywallGate.closeYourAccountNothingIs'))) return;
    await closeConfirmed();
  }

  // The close the family already confirmed: a retry after the code does not ask twice.
  async function closeConfirmed() {
    setBusy('close');
    // A close that never answers (network drop, failed server action) must not
    // leave `busy` set: that held Close account disabled and turned every plan's
    // Choose into a silent no-op, with nothing said, so the paywall was stuck.
    let res: Awaited<ReturnType<typeof closeAccountAction>>;
    try {
      res = await closeAccountAction();
    } catch {
      toastError(t('account.couldNotCloseTheAccount'));
      return;
    } finally {
      setBusy(null);
    }
    if (res.ok) { success(t('trialPaywallGate.yourAccountIsClosedYour')); window.location.reload(); }
    // Closing cancels the billing, so a password-only session of a parent with
    // an authenticator is asked for the code first, as checkout above is.
    else reportRefusal(res, toastError, () => setAwaitingCode('close'));
  }

  function retryAfterCode(click: AwaitingCode) {
    setAwaitingCode(null);
    void (click === 'close' ? closeConfirmed() : checkout(click));
  }

  return (
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={awaitingCode ? 'paywall-step-up-title' : 'paywall-title'}
      className="fixed inset-0 z-[200] grid place-items-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm">
      {awaitingCode ? (
        <div className="w-full max-w-md rounded-3xl bg-surface shadow-2xl">
          <StepUpForm serverReadFailed={false} titleId="paywall-step-up-title" description={t('stepUp.billingDescription')}
            onVerified={() => retryAfterCode(awaitingCode)} onBack={() => setAwaitingCode(null)} />
        </div>
      ) : (
        <div className="w-full max-w-lg rounded-3xl border border-white/10 bg-surface p-6 shadow-2xl sm:p-8">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-violet-500/15 text-violet-400 ring-1 ring-violet-400/30">
            <Lock className="h-6 w-6" />
          </div>
          <h1 id="paywall-title" className="mt-4 text-center text-2xl font-black text-fg">{t('trialPaywallGate.yourFreeTrialHasEnded')}</h1>
          <p className="mx-auto mt-2 max-w-sm text-center text-sm text-muted">
            {t('trialPaywallGate.chooseAPlanToUnlockBubaly')}
          </p>

          {consentFor ? (
            <div className="mt-6">
              <WithdrawalConsent pending={busy !== null} onBack={() => setConsentFor(null)}
                onContinue={() => { const plan = consentFor; setConsentFor(null); void checkout(plan, true); }} />
            </div>
          ) : SINGLE_PLAN_MODE ? (
            <div className="mt-6 space-y-3">
              <PlanRow
                icon={<Sparkles className="h-5 w-5 text-violet-400" />}
                name={SINGLE_PLAN.name} price={perYear(PLUS_ANNUAL_CENTS)} tagline={t('pricingSinglePlan.annualNoRefund')}
                busy={busy === 'plus_annual'} onClick={() => checkout('plus_annual')} featured
              />
              <PlanRow
                icon={<Sparkles className="h-5 w-5 text-violet-400" />}
                name={SINGLE_PLAN.name} price={perMonth(PLUS_MONTHLY_CENTS)} tagline={t('pricingSinglePlan.goal')}
                busy={busy === 'plus_monthly'} onClick={() => checkout('plus_monthly')}
              />
            </div>
          ) : (
          <div className="mt-6 space-y-3">
            <PlanRow
              icon={<Crown className="h-5 w-5 text-yellow-400" />}
              name={t('trialPaywallGate.familyBasic')} price={perYear(BASIC_ANNUAL_CENTS)} tagline={t('trialPaywallGate.basicTagline')}
              busy={busy === 'basic_annual'} onClick={() => checkout('basic_annual')} featured
            />
            <PlanRow
              icon={<Sparkles className="h-5 w-5 text-violet-400" />}
              name={t('trialPaywallGate.familyPlus')} price={perYear(PLUS_ANNUAL_CENTS)} tagline={t('trialPaywallGate.plusTagline')}
              busy={busy === 'plus_annual'} onClick={() => checkout('plus_annual')}
            />
          </div>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm">
            <Link href="/pricing" className="text-brand-text hover:underline">{t('trialPaywallGate.seeAllPlansMonthlyPricing')}</Link>
            <span className="text-muted">·</span>
            <SignOutForm className="contents">
              {({ signingOut }) => <button type="submit" disabled={signingOut} className="text-muted hover:text-fg">{t('trialPaywallGate.logOut')}</button>}
            </SignOutForm>
            <span className="text-muted">·</span>
            <button type="button" onClick={close} disabled={!!busy} className="text-muted hover:text-fg disabled:opacity-50">
              {t('trialPaywallGate.closeAccount')}
            </button>
          </div>
          {children && <div className="mt-6 text-left">{children}</div>}
        </div>
      )}
    </div>
  );
}

function PlanRow({ icon, name, price, tagline, onClick, busy, featured }: {
  icon: React.ReactNode; name: string; price: string; tagline: string;
  onClick: () => void; busy: boolean; featured?: boolean;
}) {
  return (
    <div className={cn(
      'flex items-center gap-3 rounded-2xl border p-3.5',
      featured ? 'border-violet-400/50 bg-violet-500/[0.06]' : 'border-border bg-elevated/40',
    )}>
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-bold text-fg">{name} <span className="text-xs font-semibold text-muted">{price}</span></p>
        <p className="truncate text-xs text-muted">{tagline}</p>
      </div>
      <Button size="sm" onClick={onClick} disabled={busy} aria-busy={busy} className="shrink-0 gap-1">
        <Check className="h-3.5 w-3.5" /> {busy ? 'Starting…' : 'Choose'}
      </Button>
    </div>
  );
}
