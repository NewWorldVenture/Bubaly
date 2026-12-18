'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { MailCheck, Sparkles, Smartphone, Mail, Gift } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Field } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { createClient } from '@/lib/supabase/client';
import { signUpSchema, fieldErrors } from '@/lib/validation';
import { OAuthButtons, authButtonClass } from '@/components/auth/oauth-buttons';
import { stitchIdentityAction } from '@/app/(auth)/actions';
import { PhoneAuth } from '@/components/auth/phone-auth';
import { LegalConsent } from '@/components/auth/legal-consent';
import { describeDbError } from '@/lib/supabase/errors';
import { authScreenHref, resolveAuthSelection } from '@/lib/billing/review-selection';
import { isPlausibleReferralCode, normalizeCode } from '@/lib/referrals/core';
import { rememberReferralCodeAction } from '@/app/(auth)/signup/actions';
import { useTranslations } from '@/components/i18n/locale-provider';
import { isRetryableAuthError } from '@/lib/auth/session';
import { signUpWithOwnedVerifier } from '@/lib/auth/signup-client';

const userIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function SignupForm() {
  const t = useTranslations();
  const router = useRouter();
  const params = useSearchParams();
  const { error: toastError } = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  // False until the form has mounted: the entry buttons below are server markup
  // with no handler before hydration, and their handlers refuse an unmounted
  // form, so a tap that early was silently lost. Holding them disabled makes the
  // wait visible instead.
  const [ready, setReady] = useState(false);
  const [showEmail, setShowEmail] = useState(false);
  const [showPhone, setShowPhone] = useState(false);
  const [checkEmail, setCheckEmail] = useState(false);
  // Back from the phone form unmounts it: focus returns to the button that
  // opened it ("Continue with phone" or "Continue without email"), not to the
  // page (found with a screen reader).
  const phoneButton = useRef<HTMLButtonElement>(null);
  const noEmailButton = useRef<HTMLButtonElement>(null);
  const phoneOpener = useRef<'phone' | 'noEmail' | null>(null);
  const refocusPhoneOpener = useRef(false);
  useEffect(() => {
    if (showPhone || !refocusPhoneOpener.current) return;
    refocusPhoneOpener.current = false;
    (phoneOpener.current === 'noEmail' ? noEmailButton : phoneButton).current?.focus();
  }, [showPhone]);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const mounted = useRef(false);
  const phase = useRef<'idle' | 'pending' | 'complete' | 'unconfirmed'>('idle');
  const attempt = useRef(0);
  // Explicit safe destinations (including invitations) take precedence. A
  // selected price only continues to review after setup; auth never buys it.
  const selection = resolveAuthSelection(params);
  const nextDest = selection.next ?? '/onboarding';
  const loginHref = authScreenHref('/login', selection);

  // A `/signup?ref=CODE` visit: keep the code (an httpOnly cookie, and the auth
  // metadata on the email path) so it survives confirmation and every signup
  // avenue, and the onboarding wizard can attribute the new family.
  const rawRef = params.get('ref');
  const referralCode = rawRef && isPlausibleReferralCode(rawRef) ? normalizeCode(rawRef) : null;
  const intent = useMemo(() => ({ nextDest, referralCode }), [nextDest, referralCode]);
  const currentIntent = useRef(intent);
  useLayoutEffect(() => { currentIntent.current = intent; }, [intent]);
  useLayoutEffect(() => {
    mounted.current = true;
    setReady(true);
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!referralCode) return;
    // For an OAuth signup this cookie is the ONLY carrier of the referral (the
    // email path also writes it into auth metadata), and the form says
    // "Referral code noted" either way. A failed save was swallowed whole —
    // both a refusal and a failed call. It stays ONE best-effort call (the
    // contract tests/e2e/signup-boundaries.spec.ts holds; a retry briefly added
    // here broke it), and both failures are now logged, not dropped.
    // Audit C1-S9-74.
    void rememberReferralCodeAction(referralCode)
      .then((res) => { if (!res.ok) console.warn('[signup] referral code was not remembered for an OAuth signup'); })
      .catch((error: unknown) => console.warn('[signup] referral code could not be remembered for an OAuth signup', error));
  }, [referralCode]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!mounted.current || currentIntent.current !== intent || phase.current !== 'idle') return;
    setErrors({});
    const form = new FormData(e.currentTarget);
    const input = {
      fullName: String(form.get('fullName') ?? ''),
      email: String(form.get('email') ?? ''),
      password: String(form.get('password') ?? ''),
    };
    const parsed = signUpSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    phase.current = 'pending';
    const thisAttempt = ++attempt.current;
    const isMountedAttempt = () => mounted.current && attempt.current === thisAttempt;
    const review = () => { phase.current = 'unconfirmed'; setUnconfirmed(true); };
    let dispatched = false;
    let rejected = false;
    setLoading(true);
    try {
      const supabase = createClient();
      const origin = window.location.origin;
      const next = nextDest;
      dispatched = true;
      const { data, error } = await signUpWithOwnedVerifier(supabase, {
        email: parsed.data.email,
        password: parsed.data.password,
        options: {
          data: { full_name: parsed.data.fullName, ...(referralCode ? { referral_code: referralCode } : {}) },
          emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
        },
      }, () => isMountedAttempt() && currentIntent.current === intent);
      if (!isMountedAttempt()) return;
      if (currentIntent.current !== intent) { review(); return; }
      if (error) {
        const definitiveRejection = error.status !== undefined && error.status >= 400 && error.status < 500
          && !isRetryableAuthError(error);
        if (!definitiveRejection) { review(); return; }
        rejected = true;
        throw error;
      }
      if (!data.user || !userIdPattern.test(data.user.id)
        || (data.session && data.session.user?.id !== data.user.id)) {
        review();
        return;
      }
      phase.current = 'complete';
      if (!data.session) {
        // Email confirmation required — the stitch runs in the auth callback
        // once the session is established.
        setCheckEmail(true);
        return;
      }
      // Auto-confirmed: attribute the anonymous visitor spine now (best-effort).
      void stitchIdentityAction().catch(() => {});
      router.push(next);
      router.refresh();
    } catch (err) {
      if (!isMountedAttempt()) return;
      if (currentIntent.current !== intent || (dispatched && !rejected)) { review(); return; }
      phase.current = 'idle';
      toastError(describeDbError(err, t('signupForm.couldNotCreateAccount')));
    } finally {
      if (isMountedAttempt()) setLoading(false);
    }
  }

  if (unconfirmed) {
    return (
      <div className="glass-card flex flex-col items-center p-8 text-center animate-fade-in">
        <h1 className="text-xl font-semibold">{t('signupForm.unconfirmedTitle')}</h1>
        <p className="mt-2 text-sm text-muted" role="status">{t('signupForm.unconfirmedBody')}</p>
        <a href={loginHref} className="mt-6 text-sm font-medium text-brand-text hover:underline">
          {t('signup.signIn')}
        </a>
      </div>
    );
  }

  if (checkEmail) {
    return (
      <div className="glass-card flex flex-col items-center p-8 text-center animate-fade-in">
        <MailCheck className="h-12 w-12 text-brand-text" />
        <h1 className="mt-4 text-xl font-semibold">{t('signup.checkEmailTitle')}</h1>
        <p className="mt-2 text-sm text-muted">
          {t('signup.weSentAConfirmationLinkTo')}
        </p>
        <a href={loginHref} className="mt-6 text-sm font-medium text-brand-text hover:underline">
          {t('signup.backToSignIn')}
        </a>
      </div>
    );
  }

  return (
    <div className="glass-card p-7 animate-fade-in sm:p-8">
      {/* Hero */}
      <div className="text-center">
        <span className="ai-orb mx-auto flex h-16 w-16 items-center justify-center">
          <Sparkles className="h-7 w-7 text-brand-text" />
        </span>
        <h1 className="mt-5 text-2xl font-bold tracking-tight sm:text-3xl">{t('signup.familyHomeTitle')}</h1>
        <p className="mt-2 text-sm text-muted">
          {t('signup.oneCalmHomeForYourCalendar')}.
          {' '}{selection.reviewPlan ? t('signup.reviewSelectedPlanAfterSetup') : t('signup.freeToStartNoCreditCard')}
        </p>
        {referralCode && (
          <p className="mx-auto mt-3 inline-flex items-center gap-2 rounded-full border border-brand/30 bg-brand/10 px-3 py-1.5 text-xs font-medium text-brand-text" data-testid="signup-referral">
            <Gift className="h-3.5 w-3.5" aria-hidden />
            {t('signup.referralCodeNoted', { code: referralCode })}
          </p>
        )}
      </div>

      <fieldset disabled={loading} className="min-w-0">
      {showPhone ? (
        <div className="mt-7">
          <PhoneAuth next={nextDest} onBack={() => { if (mounted.current && phase.current === 'idle') { refocusPhoneOpener.current = true; setShowPhone(false); } }} />
        </div>
      ) : (
      <>
      {/* Primary options */}
      <div className="mt-7">
        <OAuthButtons next={nextDest} />
      </div>

      <div className="relative my-5 flex items-center gap-3">
        <div className="flex-1 border-t border-border" />
        <span className="text-xs text-muted">{t('signup.or')}</span>
        <div className="flex-1 border-t border-border" />
      </div>

      {!showEmail ? (
        <div className="space-y-3">
          <button
            ref={phoneButton}
            type="button"
            disabled={!ready}
            onClick={() => { if (mounted.current && phase.current === 'idle') { phoneOpener.current = 'phone'; setShowPhone(true); } }}
            className={authButtonClass}
          >
            <Smartphone className="h-[18px] w-[18px]" /> {t('signup.continueWithPhone')}
          </button>
          <button
            type="button"
            disabled={!ready}
            onClick={() => { if (mounted.current && phase.current === 'idle') setShowEmail(true); }}
            className={authButtonClass}
          >
            <Mail className="h-[18px] w-[18px]" /> {t('signup.continueWithEmail')}
          </button>
          <button
            ref={noEmailButton}
            type="button"
            disabled={!ready}
            onClick={() => { if (mounted.current && phase.current === 'idle') { phoneOpener.current = 'noEmail'; setShowPhone(true); } }}
            className="mx-auto block pt-1 text-center text-sm font-medium text-muted underline-offset-4 hover:text-fg hover:underline coarse:min-h-11"
          >
            {t('signup.continueWithoutEmail')}
          </button>
        </div>
      ) : (
        <form method="post" onSubmit={onSubmit} className="space-y-4 animate-fade-in" noValidate>
          <Field label={t('signup.nameLabel')} error={errors.fullName} required>
            {(id) => <Input id={id} name="fullName" autoComplete="name" placeholder={t('signupForm.jordanRivera')} autoFocus />}
          </Field>
          <Field label={t('signup.email')} error={errors.email} required>
            {(id) => <Input id={id} name="email" type="email" autoComplete="email" placeholder="you@example.com" />}
          </Field>
          <Field label={t('signup.password')} error={errors.password} hint={t('signupForm.atLeast8Characters')} required>
            {(id) => <Input id={id} name="password" type="password" autoComplete="new-password" placeholder="••••••••" />}
          </Field>
          <Button type="submit" loading={loading} className="w-full">{t('signup.createAccount')}</Button>
        </form>
      )}
      </>
      )}
      </fieldset>

      <LegalConsent />

      <p className="mt-5 text-center text-sm text-muted">
        {t('signup.existingAccountPrompt')}{' '}
        <a href={loginHref} className="font-medium text-brand-text hover:underline">{t('signup.signIn')}</a>
      </p>
    </div>
  );
}
