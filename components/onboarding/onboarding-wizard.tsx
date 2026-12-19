'use client';

// Onboarding keeps form details in a resumable draft until Finish. Optional
// calendar Connect first claims an owned family and stores a dormant connection
// so OAuth can return to the unfinished wizard. Finish imports the reviewed data.
//   1) You & family — name + family name, pre-filled (timezone auto-detected);
//                     photo, age and colour behind an optional toggle
//   2) Value     — bring in a calendar, or come from another app (skippable)
//   3) About     — household makeup, goals, how they found us (skippable)
//   4) Members   — add people or invite by email (skippable)
//   5) PIN       — optional App Lock (skippable)
//   6) Done      — a celebratory summary → straight to the dashboard
// Every screen offers "Finish later" once the first one is filled in: it saves
// the family at once and leaves the rest to /dashboard/setup.
// All flow logic (steps, progress, validation, draft→payload) lives in the pure,
// tested lib/onboarding/flow.ts; this file is the renderer.

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ShieldCheck, Users, Sparkles, ArrowRight, ArrowLeft, Eye, EyeOff, Check, Loader2,
  Lock, Home, Plus, X, Mail, UserPlus, Minus, PartyPopper, KeyRound, Import, ChevronDown,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AvatarPicker } from '@/components/ui/avatar-picker';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils/cn';
import { trackOnboarding } from '@/lib/analytics/onboarding-track';
import { MEMBER_COLORS, LOCAL_MEMBER_ROLES, INVITE_ROLES, makeLocalMember, makeInviteMember, addMember, removeMember, hasInviteEmail, draftMemberLabel, kidsNeedingLogin, type DraftMember } from '@/lib/onboarding/draft';
import { FAMILY_GOALS, REFERRAL_SOURCES } from '@/lib/onboarding/family';
import { normalizePin, isValidPin, isWeakPin } from '@/lib/onboarding/pin';
import type { MemberRole } from '@/lib/constants/roles';
import {
  progressPct, stepCounter, nextStep, prevStep, isFirstStep,
  isLastFormStep, canAdvance, suggestFamilyName, emptyDraft, buildFinalizePayload,
  serializeDraftState, parseDraftState, DRAFT_STORAGE_KEY,
  isOptionalStep, canFinishLater, FINISH_LATER_EVENT, MIGRATE_FROM_ONBOARDING, FINISH_SETUP_HREF,
  type OnboardingStep, type OnboardingDraft,
} from '@/lib/onboarding/flow';
import { finalizeOnboardingAction, previewCalendarImportAction, type UnsentInvite } from '@/app/onboarding/actions';
import { buildFirstBrief, type FirstBrief } from '@/lib/onboarding/first-brief';
import { formatFirstBrief } from '@/lib/onboarding/first-brief-display';
import { pickFirstThing } from '@/lib/outcomes/launcher';
import { DoOneThingCard } from '@/components/outcomes/do-one-thing-card';
import { CalendarDays, Clipboard, AlertTriangle, ListChecks, Clock, Wand2, Utensils } from 'lucide-react';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { ConnectedCalendar, type CalendarProvider } from '@/components/onboarding/connected-calendar';
import { isReviewPlan, reviewBillingPath, type ReviewPlan } from '@/lib/billing/review-selection';
import type { OnboardingOwner } from '@/lib/onboarding/owner';
import type { IcsImportDisclosure } from '@/lib/onboarding/ics';

const inputCls = 'h-11 w-full rounded-xl border border-border bg-bg px-3 text-sm focus-ring';
/** Pragmatic "looks like an email" check for the invite field. */
const isLikelyEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((s ?? '').trim());

// Display labels stay separate from the flow model and persisted option values.
const STEP_COPY: Record<Exclude<OnboardingStep, 'done'>, { title: string; subtitle: string }> = {
  profile: { title: 'onboardingCopy.youAndYourFamilyTitle', subtitle: 'onboardingCopy.youAndYourFamilySubtitle' },
  value: { title: 'onboardingCopy.valueTitle', subtitle: 'onboardingCopy.valueSubtitle' },
  about: { title: 'onboardingCopy.aboutTitle', subtitle: 'onboardingCopy.aboutSubtitle' },
  members: { title: 'onboardingCopy.membersTitle', subtitle: 'onboardingCopy.membersSubtitle' },
  pin: { title: 'onboardingCopy.pinTitle', subtitle: 'onboardingCopy.pinSubtitle' },
};
const GOAL_COPY: Record<string, string> = {
  chores: 'ai.choresAllowance', calendar: 'onboardingCopy.goalCalendar', meals: 'pricingContent.mealPlanning',
  groceries: 'onboardingCopy.goalGroceries', budget: 'onboardingCopy.goalBudget', health: 'onboardingCopy.goalHealth',
  school: 'onboardingCopy.goalSchool', activities: 'onboardingCopy.goalActivities',
};
const REFERRAL_COPY: Record<string, string> = {
  search: 'onboardingCopy.referralSearch', friend_family: 'onboardingCopy.referralFriendFamily', social: 'onboardingCopy.referralSocial',
  app_store: 'onboardingCopy.referralAppStore', blog: 'onboardingCopy.referralBlog', ad: 'onboardingCopy.referralAd',
  podcast: 'onboardingCopy.referralPodcast', other: 'onboardingCopy.referralOther',
};
const ROLE_COPY: Record<MemberRole, string> = {
  parent: 'trustRole.parent', adult: 'trustRole.adult', teen: 'trustRole.teen', child: 'trustRole.child',
  caregiver: 'trustRole.caregiver', guest: 'trustRole.guest',
};

export function OnboardingWizard({ initialName = '', initialLastName = '', calendarProviders = [], calendarAccountId, calendarStatus, reviewPlan, expectedOwner }: {
  initialName?: string; initialLastName?: string; calendarProviders?: CalendarProvider[]; calendarAccountId?: string; calendarStatus?: string;
  reviewPlan?: ReviewPlan | null; expectedOwner?: OnboardingOwner;
}) {
  const tr = useTranslations();
  const router = useRouter();
  const { error: toastError } = useToast();
  // Each owner/selection lifetime has a distinct identity, including A → B → A.
  const screenOwner = useMemo(() => ({ userId: expectedOwner?.userId, familyId: expectedOwner?.familyId, reviewPlan }), [expectedOwner?.userId, expectedOwner?.familyId, reviewPlan]);
  const currentScreen = useRef(screenOwner);
  currentScreen.current = screenOwner;
  // Imports belong to a user/family lifetime, independent of the billing query.
  const calendarOwner = useMemo(() => ({ userId: expectedOwner?.userId, familyId: expectedOwner?.familyId }), [expectedOwner?.userId, expectedOwner?.familyId]);
  // The wizard is signed in; its telemetry says whose run it is, so the admin
  // funnel can tell it from a row anyone with the anon key can file.
  const telemetryUser = expectedOwner?.userId ?? null;
  const currentCalendarOwner = useRef(calendarOwner);
  currentCalendarOwner.current = calendarOwner;
  const mounted = useRef(true);
  const finishing = useRef<typeof screenOwner | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const [step, setStep] = useState<OnboardingStep>('profile');
  const [storedDraft, setDraft] = useState<OnboardingDraft>(() =>
    emptyDraft({ name: initialName, lastName: initialLastName, color: MEMBER_COLORS[0], familyName: suggestFamilyName(initialName, initialLastName) }));
  const [calendarDraftOwner, setCalendarDraftOwner] = useState(calendarOwner);
  // A new owner cannot render or submit the previous owner's imported contents,
  // including the render before the clearing effect has committed.
  const draft = useMemo(() => calendarDraftOwner === calendarOwner ? storedDraft : { ...storedDraft, importedEvents: [], importSource: '', calendarReceipt: undefined }, [calendarDraftOwner, calendarOwner, storedDraft]);
  const [familyNameTouched, setFamilyNameTouched] = useState(false);
  // Set when the family left with "Finish later": Done then points them at
  // /dashboard/setup for the rest.
  const [finishedLater, setFinishedLater] = useState(false);
  const [savingOwner, setSavingOwner] = useState<typeof screenOwner | null>(null);
  const saving = savingOwner === screenOwner;
  // The server-computed first brief (timeline · clashes · dinner ideas · time
  // saved), returned by finalize and shown on the celebration screen.
  const [doneResult, setDoneResult] = useState<{ owner: typeof calendarOwner; brief: FirstBrief | null; unsentInvites: UnsentInvite[] } | null>(null);
  const doneBrief = doneResult?.owner === calendarOwner ? doneResult.brief : null;
  const doneUnsentInvites = doneResult?.owner === calendarOwner ? doneResult.unsentInvites : [];
  // Bound to the exact owner and event array; never enters draft storage or Finish.
  const [calendarNotice, setCalendarNotice] = useState<{
    owner: typeof calendarOwner; events: OnboardingDraft['importedEvents']; disclosure: IcsImportDisclosure;
  } | null>(null);
  const noteCalendar = useCallback((events: OnboardingDraft['importedEvents'], disclosure?: IcsImportDisclosure) => {
    if (mounted.current && currentCalendarOwner.current === calendarOwner) setCalendarNotice(disclosure ? { owner: calendarOwner, events, disclosure } : null);
  }, [calendarOwner]);
  useEffect(() => {
    if (calendarDraftOwner === calendarOwner) return;
    setDraft(previous => ({ ...previous, importedEvents: [], importSource: '', calendarReceipt: undefined }));
    setCalendarNotice(null);
    setCalendarDraftOwner(calendarOwner);
  }, [calendarDraftOwner, calendarOwner]);

  const update = useCallback((patch: Partial<OnboardingDraft>) => setDraft((d) => ({ ...d, ...patch })), []);
  const firstName = draft.name.trim().split(' ')[0];
  // Becomes true once we've attempted a sessionStorage restore, so we never
  // persist over (or race with) the restore on first paint.
  const [hydrated, setHydrated] = useState(false);

  // Resume form details after navigation. PINs, calendar contents and the signed
  // preview receipt are excluded from sessionStorage. OAuth returns re-preview.
  useEffect(() => {
    const restored = parseDraftState(typeof window !== 'undefined' ? sessionStorage.getItem(DRAFT_STORAGE_KEY) : null);
    if (restored) {
      setStep(calendarAccountId || calendarStatus ? 'value' : restored.step);
      setDraft(restored.draft);
      setFamilyNameTouched(restored.familyNameTouched);
    }
    else if (calendarAccountId || calendarStatus) setStep('value');
    setHydrated(true);
  }, [calendarAccountId, calendarStatus]);

  // Persist the resumable state whenever it changes (after the restore attempt).
  useEffect(() => {
    if (!hydrated || step === 'done') return;
    try { sessionStorage.setItem(DRAFT_STORAGE_KEY, serializeDraftState(step, draft, familyNameTouched)); } catch { /* ignore quota */ }
  }, [hydrated, step, draft, familyNameTouched]);

  // Detect the browser timezone once so the family calendar is right from day one.
  useEffect(() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz) setDraft((d) => ({ ...d, timezone: tz }));
    } catch { /* keep UTC */ }
  }, []);

  // Keep the family name synced to the suggestion until the user edits it. Gated
  // on `hydrated` so a sessionStorage restore isn't overwritten by the suggestion
  // during the same commit (the restore sets familyNameTouched a beat later).
  useEffect(() => {
    if (!hydrated) return;
    if (!familyNameTouched) setDraft((d) => ({ ...d, familyName: suggestFamilyName(d.name, d.lastName) }));
  }, [hydrated, draft.name, familyNameTouched]);

  useEffect(() => { trackOnboarding('profile', 'started', telemetryUser); }, [telemetryUser]);

  const canGo = canAdvance(step, draft);
  const { current, total } = stepCounter(step);
  const stepTitle = step === 'done' ? '' : tr(STEP_COPY[step].title);

  // Accessibility: announce each step change to screen readers, and move focus
  // into the new step's heading for steps that have no auto-focused input (about
  // /members/pin) so keyboard + SR users land in the content instead of being
  // stranded on the "Continue" button. Profile/Family keep their input autofocus.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [liveMsg, setLiveMsg] = useState('');
  const firstStepRun = useRef(true);
  useEffect(() => {
    if (step === 'done') return;
    setLiveMsg(tr('onboardingCopy.stepAnnouncement', { current, total, title: stepTitle }));
    if (!firstStepRun.current && (step === 'value' || step === 'about' || step === 'members' || step === 'pin')) {
      headingRef.current?.focus();
    }
    firstStepRun.current = false;
  }, [step, current, total, stepTitle, tr]);

  // `submitted` is the draft to save when the caller just changed it (a state
  // update would land after this closure reads `draft`); `then` is where to go
  // once saved, honoured only when Done has nothing else to show them.
  async function finish(submitted: OnboardingDraft = draft, then?: typeof MIGRATE_FROM_ONBOARDING) {
    if (!mounted.current || currentScreen.current !== screenOwner || finishing.current === screenOwner) return;
    finishing.current = screenOwner;
    setSavingOwner(screenOwner);
    try {
    const res = await finalizeOnboardingAction(buildFinalizePayload(submitted), expectedOwner);
    if (!mounted.current || currentScreen.current !== screenOwner) return;
    if (!res.ok) { toastError(res.error ?? tr('actions.couldNotFinishSettingUp2')); return; }
    const unsentInvites = res.data?.unsentInvites ?? [];
    setDoneResult({ owner: calendarOwner, brief: res.data?.brief ?? null, unsentInvites });
    trackOnboarding('done', 'completed', telemetryUser);
    try { sessionStorage.removeItem(DRAFT_STORAGE_KEY); } catch { /* ignore */ }
    setStep('done');
    // A selected plan to review, or invites that did not go out, keep them on Done.
    if (then && !isReviewPlan(reviewPlan) && unsentInvites.length === 0) { router.push(then); router.refresh(); }
    } catch { if (mounted.current && currentScreen.current === screenOwner) toastError(tr('actions.couldNotFinishSettingUp2')); }
    finally {
      if (finishing.current === screenOwner) finishing.current = null;
      if (mounted.current && currentScreen.current === screenOwner) setSavingOwner(null);
    }
  }

  // "Finish later": save the family now with what is filled in, from any screen
  // once the first one is done, and leave the rest to /dashboard/setup. Leaving
  // About this way is not answering it, as with Skip.
  function finishLater(then?: typeof MIGRATE_FROM_ONBOARDING) {
    if (saving || !canFinishLater(step, draft)) return;
    const submitted = step === 'about' ? { ...draft, aboutAnswered: false } : draft;
    if (step === 'about') update({ aboutAnswered: false });
    trackOnboarding(FINISH_LATER_EVENT, 'step', telemetryUser, then ? { from: step, to: 'migrate' } : { from: step });
    setFinishedLater(true);
    void finish(submitted, then);
  }

  function advance() {
    if (!canGo) return;
    if (isLastFormStep(step)) { void finish(); return; }
    // Continue on About is the family answering it, the "1 adult" it opens on
    // included; "Skip for now" below is not, and nothing is remembered from it.
    if (step === 'about') update({ aboutAnswered: true });
    const next = nextStep(step);
    trackOnboarding(next, 'step', telemetryUser);
    setStep(next);
  }

  return (
    <div className="rounded-3xl border border-border bg-surface/40 p-6 shadow-sm sm:p-8">
      {calendarStatus === 'unavailable' && !isReviewPlan(reviewPlan) && (
        <Link href="/pricing" className="mb-4 block text-sm font-medium text-brand-text underline">{tr('onboardingWizard.reviewFamilyPlans')}</Link>
      )}
      {/* Screen-reader-only live region: announces navigation between steps. */}
      <p className="sr-only" role="status" aria-live="polite">{liveMsg}</p>
      {step !== 'done' && (
        <div className="mb-6">
          <div className="mb-2 flex items-center justify-between text-xs font-medium text-muted">
            <span>{tr('onboardingCopy.stepCount', { current, total })}</span>
            <span>{progressPct(step)}%</span>
          </div>
          <div
            className="h-1.5 w-full overflow-hidden rounded-full bg-border"
            role="progressbar"
            aria-valuenow={progressPct(step)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={tr('onboardingCopy.progressLabel', { current, total })}
          >
            <div className="h-full rounded-full bg-brand transition-all duration-500 ease-out" style={{ width: `${progressPct(step)}%` }} />
          </div>
        </div>
      )}

      <div key={step} className="animate-fade-in-up"
        role="group" aria-labelledby={step !== 'done' ? 'onboarding-step-title' : undefined}>
        {step !== 'done' && (
          <div className="mb-6 text-center">
            <h1 id="onboarding-step-title" ref={headingRef} tabIndex={-1}
              className="text-2xl font-bold tracking-tight outline-none">{stepTitle}</h1>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted">{tr(STEP_COPY[step].subtitle)}</p>
          </div>
        )}

        {step === 'profile' && <ProfilePanel draft={draft} update={update} onEnter={advance}
          onFamilyNameChange={(v) => { setFamilyNameTouched(true); update({ familyName: v }); }} />}
        {step === 'value' && <ValuePanel key={`${calendarOwner.userId}:${calendarOwner.familyId}`} draft={draft} update={update} calendarProviders={calendarProviders} calendarAccountId={calendarAccountId} calendarStatus={calendarStatus} reviewPlan={reviewPlan} expectedOwner={expectedOwner}
          scope={calendarOwner} consentScope={screenOwner} disclosure={calendarNotice?.owner === calendarOwner && calendarNotice.events === draft.importedEvents ? calendarNotice.disclosure : undefined}
          onDisclosure={noteCalendar} />}
        {step === 'value' && (
          <section className="mt-4 rounded-2xl border border-border p-4" aria-labelledby="onboarding-switch-title">
            <h2 id="onboarding-switch-title" className="flex items-center gap-2 text-sm font-semibold">
              <Import className="h-4 w-4 text-brand-text" /> {tr('onboardingCopy.comingFromAnotherApp')}
            </h2>
            <p className="mt-1 text-xs text-muted">{tr('onboardingCopy.comingFromAnotherAppBody')}</p>
            <Button variant="secondary" className="mt-3 w-full" disabled={saving || !canFinishLater(step, draft)}
              onClick={() => finishLater(MIGRATE_FROM_ONBOARDING)}>
              {tr('onboardingCopy.bringMyThingsOver')} <ArrowRight className="h-4 w-4" />
            </Button>
          </section>
        )}
        {step === 'about' && <AboutPanel draft={draft} update={update} />}
        {step === 'members' && <MembersPanel draft={draft} update={update} />}
        {step === 'pin' && <PinPanel draft={draft} update={update} firstName={firstName} />}
        {step === 'done' && <DonePanel draft={draft} firstName={firstName} brief={doneBrief} unsentInvites={doneUnsentInvites}
          onReview={isReviewPlan(reviewPlan) ? () => { if (mounted.current && currentScreen.current === screenOwner) { router.push(reviewBillingPath(reviewPlan)); router.refresh(); } } : undefined}
          onGo={() => { if (mounted.current && currentScreen.current === screenOwner) { router.push('/dashboard'); router.refresh(); } }} />}
      </div>

      {/* After "Finish later", Done points back at the rest of setup. */}
      {step === 'done' && finishedLater && (
        <Link href={FINISH_SETUP_HREF}
          className="mt-3 flex min-h-11 items-center justify-center gap-1.5 text-sm font-medium text-brand-text underline-offset-2 hover:underline">
          {tr('onboardingCopy.finishTheRestAnytime')} <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      )}

      {step !== 'done' && (
        <div className="mt-8">
          <div className="flex gap-2">
            {!isFirstStep(step) && (
              <Button variant="secondary" onClick={() => setStep(prevStep(step))} disabled={saving}>
                <ArrowLeft className="h-4 w-4" /> {tr('onboardingWizard.back')}
              </Button>
            )}
            <Button className="flex-1" onClick={advance} disabled={!canGo || saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {isLastFormStep(step) ? tr('onboardingCopy.finishSetup') : tr('phoneAuth.continue')}
              {!saving && !isLastFormStep(step) && <ArrowRight className="h-4 w-4" />}
            </Button>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4">
            {isOptionalStep(step) && (
              <button type="button" disabled={saving}
                onClick={() => {
                  // Skip bypasses the step's advance gate. On PIN, finish directly —
                  // buildFinalizePayload already drops any partial/invalid PIN. It is
                  // the last screen, so skipping it is finishing later.
                  if (step === 'pin') { finishLater(); return; }
                  if (step === 'about') update({ aboutAnswered: false });
                  const next = nextStep(step); trackOnboarding(next, 'step', telemetryUser); setStep(next);
                }}
                className="min-h-11 px-2 text-center text-sm font-medium text-muted transition hover:text-fg disabled:opacity-50">
                {step === 'pin' ? tr('onboardingCopy.skipPin')
                  : step === 'value' ? tr('onboardingCopy.skipCalendar')
                  : tr('onboardingCopy.skipForNow')}
              </button>
            )}
            {/* Finish later: save the family now and leave every step after this
                one to /dashboard/setup. PIN has it above (skipping the last step). */}
            {step !== 'pin' && (
              <button type="button" disabled={saving || !canFinishLater(step, draft)} onClick={() => finishLater()}
                className="min-h-11 px-2 text-center text-sm font-semibold text-brand-text transition hover:underline disabled:opacity-50">
                {tr('onboardingCopy.finishLater')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Step 1: You and your family ─────────────────────────────────────────────
// The one required screen. Name and family name arrive filled in (sign-up name,
// family name from the last name) and the time zone comes from the browser, so
// most parents only check it and go. Photo, age and colour are optional and
// stay folded away unless asked for.
function ProfilePanel({ draft, update, onEnter, onFamilyNameChange }: {
  draft: OnboardingDraft; update: (p: Partial<OnboardingDraft>) => void; onEnter: () => void; onFamilyNameChange: (v: string) => void;
}) {
  const tr = useTranslations();
  const [personalise, setPersonalise] = useState(false);
  const tzLabel = draft.timezone && draft.timezone !== 'UTC' ? draft.timezone.replace(/_/g, ' ') : tr('onboardingCopy.localTime');
  return (
    <div>
      <div className="space-y-4">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{tr('onboardingCopy.yourName')} <span className="text-brand-text">*</span></span>
          <input value={draft.name} onChange={(e) => update({ name: e.target.value })} autoFocus placeholder={tr('onboardingWizard.jordan')}
            autoComplete="given-name" autoCapitalize="words" enterKeyHint="next"
            aria-required="true" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter(); } }} className={inputCls} />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{tr('onboardingWizard.familyName')} <span className="text-brand-text">*</span></span>
          <input value={draft.familyName} onChange={(e) => onFamilyNameChange(e.target.value)} placeholder={tr('onboardingCopy.familyPlaceholder')}
            autoComplete="family-name" autoCapitalize="words" enterKeyHint="next"
            aria-required="true" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter(); } }} className={inputCls} />
          <span className="mt-1 block text-xs text-muted">{tr('onboardingWizard.thisIsYourSharedSpaceEveryone')}</span>
        </label>
        <div className="flex items-center gap-2 rounded-xl border border-border bg-bg/40 px-3 py-2.5 text-xs text-muted">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-brand-text" />
          <span>{tr('onboardingCopy.timezoneNotice', { timezone: tzLabel })}</span>
        </div>
      </div>

      <button type="button" aria-expanded={personalise} aria-controls="onboarding-personalise" onClick={() => setPersonalise((v) => !v)}
        className="mt-4 flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-1 text-left text-sm font-medium text-muted transition hover:text-fg">
        <span>{tr('onboardingCopy.personaliseOptional')}</span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 transition', personalise && 'rotate-180')} />
      </button>
      <div id="onboarding-personalise" hidden={!personalise} className="mt-2 space-y-4">
        <div className="flex justify-center">
          <AvatarPicker displayName={draft.name || tr('onboardingCopy.you')} defaultValue={draft.avatarUrl} onChange={(v) => update({ avatarUrl: v })} />
        </div>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{tr('onboardingCopy.howOldAreYou')} <span className="font-normal text-muted">{tr('conciergeCalls.optional')}</span></span>
          <select value={draft.age} onChange={(e) => update({ age: e.target.value })} className={inputCls}>
            <option value="">{tr('onboardingWizard.preferNotToSay')}</option>
            {Array.from({ length: 99 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <div>
          <span className="mb-2 block text-sm font-medium">{tr('onboardingCopy.chooseYourColour')}</span>
          <div className="flex flex-wrap gap-2.5">
            {MEMBER_COLORS.map((c) => (
              <button key={c} type="button" aria-label={tr('onboardingCopy.colourLabel', { colour: c })} aria-pressed={draft.color === c} onClick={() => update({ color: c })}
                className={cn('grid h-9 w-9 place-items-center rounded-full transition coarse:min-h-11 coarse:min-w-11', draft.color === c && 'ring-2 ring-white/70')}
                style={{ backgroundColor: c }}>
                {draft.color === c && <Check className="h-4 w-4 text-white" />}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Step 3: About your family ────────────────────────────────────────────────
function Stepper({ label, value, onChange, min = 0, max = 20 }: { label: string; value: number; onChange: (n: number) => void; min?: number; max?: number }) {
  const tr = useTranslations();
  return (
    <div className="flex items-center justify-between rounded-xl border border-border bg-bg/40 px-3 py-2.5">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex items-center gap-3">
        <button type="button" aria-label={tr('onboardingCopy.fewer', { label })} onClick={() => onChange(Math.max(min, value - 1))}
          className="grid h-8 w-8 place-items-center rounded-lg border border-border text-muted transition hover:bg-elevated disabled:opacity-40 coarse:min-h-11 coarse:min-w-11" disabled={value <= min}>
          <Minus className="h-4 w-4" />
        </button>
        <span className="w-5 text-center text-sm font-semibold tabular-nums">{value}</span>
        <button type="button" aria-label={tr('onboardingCopy.more', { label })} onClick={() => onChange(Math.min(max, value + 1))}
          className="grid h-8 w-8 place-items-center rounded-lg border border-border text-muted transition hover:bg-elevated disabled:opacity-40 coarse:min-h-11 coarse:min-w-11" disabled={value >= max}>
          <Plus className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

// ─── Step 2: Value — import a calendar, see the instant payoff ─────────────────
function ValuePanel({ draft, update, calendarProviders, calendarAccountId, calendarStatus, reviewPlan, expectedOwner, scope, consentScope, disclosure, onDisclosure }: {
  draft: OnboardingDraft; update: (p: Partial<OnboardingDraft>) => void; calendarProviders: CalendarProvider[]; calendarAccountId?: string; calendarStatus?: string;
  reviewPlan?: ReviewPlan | null; expectedOwner?: OnboardingOwner;
  scope: object; consentScope: object; disclosure?: IcsImportDisclosure;
  onDisclosure: (events: OnboardingDraft['importedEvents'], disclosure?: IcsImportDisclosure) => void;
}) {
  const tr = useTranslations();
  const locale = useLocale();
  const { error: toastError } = useToast();
  const [ics, setIcs] = useState('');
  const [loading, setLoading] = useState<null | 'paste' | 'demo'>(null);
  // Recompute the brief locally when returning to the step (events live in the draft).
  const [brief, setBrief] = useState<FirstBrief | null>(() =>
    draft.importedEvents.length || draft.calendarReceipt ? buildFirstBrief(draft.importedEvents, new Date(), [], draft.timezone) : null);
  const [ignoreConnected, setIgnoreConnected] = useState(false);
  const [calendarName, setCalendarName] = useState('');
  const currentScope = useRef(scope); currentScope.current = scope;
  const currentConsentScope = useRef(consentScope); currentConsentScope.current = consentScope;
  const previewRequest = useRef(0);
  const previewMounted = useRef(true);
  const pendingRequest = useRef<number | null>(null);
  const telemetryUser = expectedOwner?.userId ?? null;
  useEffect(() => { previewMounted.current = true; return () => { previewMounted.current = false; }; }, []);
  const onConnectedPreview = useCallback((preview: { events: import('@/lib/onboarding/first-brief').BriefEvent[]; receipt: string; calendarName: string; brief: FirstBrief }) => {
    if (!previewMounted.current || currentScope.current !== scope || currentConsentScope.current !== consentScope) return;
    previewRequest.current++;
    pendingRequest.current = null;
    setLoading(null);
    onDisclosure(preview.events);
    setBrief(preview.brief); setCalendarName(preview.calendarName);
    update({ importedEvents: preview.events, importSource: 'url', calendarReceipt: preview.receipt });
    trackOnboarding('value', 'step', telemetryUser);
  }, [update, onDisclosure, scope, consentScope, telemetryUser]);

  async function run(source: 'paste' | 'demo') {
    if (!previewMounted.current || currentScope.current !== scope || pendingRequest.current !== null) return;
    const request = ++previewRequest.current;
    pendingRequest.current = request;
    const current = () => previewMounted.current && currentScope.current === scope && request === previewRequest.current;
    setLoading(source);
    try {
    const res = await previewCalendarImportAction({ source, icsText: source === 'paste' ? ics : undefined, timezone: draft.timezone });
    if (!current()) return;
    if (!res.ok) { toastError(res.error); return; }
    if (!res.data) { toastError(tr('onboardingWizard.couldNotReadThatCalendar')); return; }
    setBrief(res.data.brief);
    update({ importedEvents: res.data.events, importSource: res.data.source, calendarReceipt: undefined });
    onDisclosure(res.data.events, res.data.disclosure);
    trackOnboarding('value', 'step', telemetryUser);
    } catch {
      if (current()) toastError(tr('onboardingWizard.couldNotReadThatCalendar'));
    } finally {
      if (pendingRequest.current === request) pendingRequest.current = null;
      if (current()) setLoading(null);
    }
  }

  function reset() {
    if (!previewMounted.current || currentScope.current !== scope) return;
    previewRequest.current++;
    pendingRequest.current = null;
    setLoading(null);
    onDisclosure([]);
    setBrief(null); setIcs('');
    setIgnoreConnected(true);
    update({ importedEvents: [], importSource: '', calendarReceipt: undefined });
  }

  if (brief) {
    const view = formatFirstBrief(brief, { locale: locale.code, t: tr });
    return (
      <div className="space-y-4">
        {(disclosure?.floatingTimezone || disclosure?.recurring) && <div className="space-y-1 rounded-xl border border-border p-3 text-sm text-muted">
          {disclosure.floatingTimezone && <p>{tr('calendarImport.floatingDisclosure', { timezone: disclosure.floatingTimezone })}</p>}
          {disclosure.recurring && <p>{tr('calendarImport.recurringDisclosure')}</p>}
        </div>}
        {draft.calendarReceipt && <p className="rounded-xl border border-border p-3 text-sm text-muted">{calendarName
          ? tr('connectedCalendar.previewReady', { calendar: calendarName })
          : tr('onboardingCopy.primaryCalendarPreview')}</p>}
        <div className="rounded-2xl border border-brand/30 bg-brand/5 p-4 text-center">
          <div className="mx-auto mb-1 flex h-9 w-9 items-center justify-center rounded-full bg-brand/15 text-brand-text">
            <Sparkles className="h-5 w-5" />
          </div>
          <p className="text-base font-semibold">{view.headline}</p>
          {brief.timeSavedMinutes > 0 && (
            <p className="mt-1 text-sm text-muted">
              {tr('onboardingWizard.estimatedPlanningTimeOfNMinutes', { minutes: brief.timeSavedMinutes })}
            </p>
          )}
        </div>

        {brief.timeline.length > 0 && (
          <section className="rounded-2xl border border-border p-4">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><CalendarDays className="h-4 w-4 text-brand-text" /> {tr('onboardingWizard.today')}</h2>
            <ul className="space-y-1.5">
              {brief.timeline.slice(0, 6).map((t, i) => (
                <li key={i} className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate"><span className="font-medium">{t.title}</span>{t.location ? <span className="text-muted"> · {t.location}</span> : null}</span>
                  <span className="shrink-0 tabular-nums text-muted">{view.timeline[i].timeLabel}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {brief.conflicts.length > 0 && (
          <section className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><AlertTriangle className="h-4 w-4 text-amber-500" /> {tr(brief.conflicts.length === 1 ? 'onboardingCopy.clashToResolveOne' : 'onboardingCopy.clashToResolveOther', { count: brief.conflicts.length })}</h2>
            <ul className="space-y-1 text-sm text-muted">
              {brief.conflicts.slice(0, 3).map((c, i) => (
                <li key={i}>{tr('onboardingCopy.overlap', { first: c.aTitle, second: c.bTitle, day: view.conflicts[i].dayLabel, time: view.conflicts[i].overlapLabel })}</li>
              ))}
            </ul>
          </section>
        )}

        {brief.actions.length > 0 && (
          <section className="rounded-2xl border border-border p-4">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><ListChecks className="h-4 w-4 text-brand-text" /> {tr('onboardingWizard.firstThingsToHandle')}</h2>
            <ul className="space-y-1.5 text-sm">
              {brief.actions.slice(0, 4).map((a, i) => (
                <li key={a.id} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-text" />
                  <span><span className="font-medium">{view.actions[i].label}</span> — <span className="text-muted">{view.actions[i].detail}</span></span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {brief.opportunities.length > 0 && (
          <section className="rounded-2xl border border-border p-4">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Clock className="h-4 w-4 text-brand-text" /> {tr('onboardingCopy.workingForYouAlready')}</h2>
            <ul className="space-y-1.5 text-sm">
              {brief.opportunities.map((o, i) => (
                <li key={o.id}><span className="font-medium">{view.opportunities[i].label}</span> <span className="text-muted">· {view.opportunities[i].detail}</span></li>
              ))}
            </ul>
          </section>
        )}

        {brief.dinnerIdeas.length > 0 && (
          <section className="rounded-2xl border border-border p-4">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Utensils className="h-4 w-4 text-brand-text" /> {tr('onboardingWizard.dinnerIdeasForTonight')}</h2>
            <ul className="space-y-1.5 text-sm">
              {brief.dinnerIdeas.map((d) => (
                <li key={d.title} className="flex items-baseline justify-between gap-3">
                  <span className="truncate"><span className="font-medium">{d.title}</span> <span className="text-muted">· {d.cuisine}</span></span>
                  <span className="shrink-0 text-xs text-muted">{tr('onboardingCopy.prepMinutes', { minutes: d.prepMinutes })}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <button type="button" onClick={reset} className="min-h-11 w-full text-center text-xs font-medium text-muted underline-offset-2 hover:text-fg hover:underline">
          {tr('onboardingWizard.importADifferentCalendar')}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ConnectedCalendar providers={calendarProviders} accountId={ignoreConnected ? undefined : calendarAccountId}
        reviewPlan={reviewPlan} expectedOwner={expectedOwner}
        status={ignoreConnected ? undefined : calendarStatus} family={{ name: draft.familyName, timezone: draft.timezone }} displayName={draft.name} onPreview={onConnectedPreview} />
      <div className="rounded-2xl border border-border p-4">
        <label htmlFor="ics-paste" className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <Clipboard className="h-4 w-4 text-brand-text" /> {tr('onboardingWizard.pasteYourCalendarExportIcs')}
        </label>
        <p className="mb-2 text-xs text-muted">
          {tr('onboardingCopy.calendarPasteHelp')}
        </p>
        <textarea
          id="ics-paste" value={ics} onChange={(e) => setIcs(e.target.value)}
          placeholder="BEGIN:VCALENDAR …" rows={4}
          className="w-full resize-y rounded-xl border border-border bg-bg px-3 py-2 font-mono text-xs focus-ring" />
        <Button className="mt-3 w-full" onClick={() => run('paste')} disabled={loading !== null || ics.trim().length === 0}>
          {loading === 'paste' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />}
          {tr('onboardingWizard.buildMyDay')}
        </Button>
      </div>

      <div className="flex items-center gap-3 text-xs text-muted">
        <span className="h-px flex-1 bg-border" /> {tr('onboardingCopy.or')} <span className="h-px flex-1 bg-border" />
      </div>

      <button type="button" onClick={() => run('demo')} disabled={loading !== null}
        className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border p-4 text-sm font-medium transition hover:border-brand/50 hover:bg-brand/5 disabled:opacity-50">
        {loading === 'demo' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4 text-brand-text" />}
        {tr('onboardingWizard.seeItWithASampleFamily')}
      </button>
    </div>
  );
}

function AboutPanel({ draft, update }: { draft: OnboardingDraft; update: (p: Partial<OnboardingDraft>) => void }) {
  const tr = useTranslations();
  const adultCount = Math.max(0, draft.adults);
  const childCount = Math.max(0, draft.children);
  const setChildren = (n: number) => {
    const childAges = Array.from({ length: n }, (_, i) => draft.childAges[i] ?? 0);
    update({ children: n, childAges });
  };
  const toggleGoal = (v: string) =>
    update({ goals: draft.goals.includes(v) ? draft.goals.filter((g) => g !== v) : [...draft.goals, v] });

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Stepper label={tr('onboardingWizard.adults')} value={draft.adults} onChange={(n) => update({ adults: n })} min={1} />
        <Stepper label={tr('onboardingWizard.kids')} value={draft.children} onChange={setChildren} />
      </div>
      <p className="-mt-2 text-center text-xs text-muted">{tr(adultCount === 1 ? 'onboardingCopy.adultCountOne' : 'onboardingCopy.adultCountOther', { count: adultCount })}
        {childCount > 0 && <> · {tr(childCount === 1 ? 'onboardingCopy.childCountOne' : 'onboardingCopy.childCountOther', { count: childCount })}</>}</p>

      {draft.children > 0 && (
        <div>
          <span className="mb-2 block text-sm font-medium">{tr('onboardingWizard.kidsAges')} <span className="font-normal text-muted">{tr('conciergeCalls.optional')}</span></span>
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: draft.children }, (_, i) => (
              <input key={i} inputMode="numeric" placeholder={tr('onboardingCopy.age')} aria-label={tr('onboardingCopy.childAge', { number: i + 1 })}
                value={draft.childAges[i] ? String(draft.childAges[i]) : ''}
                onChange={(e) => {
                  const n = Math.min(21, Math.max(0, parseInt(e.target.value.replace(/\D/g, ''), 10) || 0));
                  const childAges = [...draft.childAges]; childAges[i] = n; update({ childAges });
                }}
                className="h-10 w-14 rounded-xl border border-border bg-bg text-center text-sm focus-ring" />
            ))}
          </div>
        </div>
      )}

      <div>
        <span className="mb-2 block text-sm font-medium">{tr('onboardingCopy.whatDoYouWantHelpWith')} <span className="font-normal text-muted">{tr('onboardingWizard.pickAny')}</span></span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {FAMILY_GOALS.map((g) => {
            const on = draft.goals.includes(g.value);
            return (
              <button key={g.value} type="button" onClick={() => toggleGoal(g.value)}
                className={cn('flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-sm transition',
                  on ? 'border-brand bg-brand/10 text-fg' : 'border-border bg-bg/40 text-muted hover:border-brand/40')}>
                <span className="text-base">{g.icon}</span>
                <span className="min-w-0 flex-1 font-medium">{tr(GOAL_COPY[g.value])}</span>
                {on && <Check className="h-4 w-4 text-brand-text" />}
              </button>
            );
          })}
        </div>
      </div>

      <label className="block">
        <span className="mb-1 block text-sm font-medium">{tr('onboardingCopy.howDidYouHearAboutUs')} <span className="font-normal text-muted">{tr('conciergeCalls.optional')}</span></span>
        <select value={draft.referralSource} onChange={(e) => update({ referralSource: e.target.value })} className={inputCls}>
          <option value="">{tr('onboardingWizard.selectOne')}</option>
          {REFERRAL_SOURCES.map((r) => <option key={r.value} value={r.value}>{tr(REFERRAL_COPY[r.value])}</option>)}
        </select>
      </label>
    </div>
  );
}

// ─── Step 4: Members ──────────────────────────────────────────────────────────
function MembersPanel({ draft, update }: { draft: OnboardingDraft; update: (p: Partial<OnboardingDraft>) => void }) {
  const tr = useTranslations();
  const [mode, setMode] = useState<'person' | 'invite'>('person');
  const [name, setName] = useState('');
  const [role, setRole] = useState<MemberRole>('child');
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<MemberRole>('adult');

  const addPerson = () => {
    if (!name.trim()) return;
    update({ members: addMember(draft.members, makeLocalMember({ name, role }, draft.members)) });
    setName(''); setRole('child');
  };
  const addInvite = () => {
    const e = email.trim().toLowerCase();
    if (!isLikelyEmail(e) || hasInviteEmail(draft.members, e)) return;
    update({ members: addMember(draft.members, makeInviteMember({ email: e, role: inviteRole })) });
    setEmail(''); setInviteRole('adult');
  };

  return (
    <div className="space-y-4">
      {draft.members.length > 0 && (
        <ul className="space-y-2">
          {draft.members.map((m: DraftMember) => (
            <li key={m.id} className="flex items-center gap-3 rounded-xl border border-border bg-bg/40 px-3 py-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-bold text-white" style={{ backgroundColor: m.color ?? '#7c6dff' }}>
                {m.kind === 'invite' ? <Mail className="h-4 w-4" /> : (m.name.slice(0, 1).toUpperCase() || '?')}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{draftMemberLabel(m)}</p>
                <p className="text-xs text-muted">{m.kind === 'invite' ? tr('onboardingCopy.invitation') : tr(ROLE_COPY[m.role])}{m.kind === 'invite' ? ` · ${tr(ROLE_COPY[m.role])}` : ''}</p>
              </div>
              <button type="button" aria-label={tr('onboardingWizard.remove')} onClick={() => update({ members: removeMember(draft.members, m.id) })}
                className="grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-elevated hover:text-danger coarse:min-h-11 coarse:min-w-11">
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="rounded-2xl border border-border bg-bg/30 p-3">
        <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-border/50 p-1 text-sm">
          <button type="button" onClick={() => setMode('person')} className={cn('flex items-center justify-center gap-1.5 rounded-md py-1.5 font-medium transition coarse:min-h-11', mode === 'person' ? 'bg-surface text-fg shadow-sm' : 'text-muted')}>
            <UserPlus className="h-4 w-4" /> {tr('onboardingWizard.addAPerson')}
          </button>
          <button type="button" onClick={() => setMode('invite')} className={cn('flex items-center justify-center gap-1.5 rounded-md py-1.5 font-medium transition coarse:min-h-11', mode === 'invite' ? 'bg-surface text-fg shadow-sm' : 'text-muted')}>
            <Mail className="h-4 w-4" /> {tr('onboardingWizard.inviteByEmail')}
          </button>
        </div>

        {mode === 'person' ? (
          <div className="space-y-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('onboardingWizard.nameEGLeo')} className={inputCls}
              autoComplete="off" autoCapitalize="words" enterKeyHint="done"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPerson(); } }} />
            <div className="flex gap-2">
              <select aria-label={tr('fieldName.role')} value={role} onChange={(e) => setRole(e.target.value as MemberRole)} className={cn(inputCls, 'flex-1')}>
                {LOCAL_MEMBER_ROLES.map((r) => <option key={r} value={r}>{tr(ROLE_COPY[r])}</option>)}
              </select>
              <Button type="button" variant="secondary" onClick={addPerson} disabled={!name.trim()}><Plus className="h-4 w-4" /> {tr('onboardingCopy.add')}</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" placeholder="name@email.com" className={inputCls}
              autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="done"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addInvite(); } }} />
            <div className="flex gap-2">
              <select aria-label={tr('fieldName.role')} value={inviteRole} onChange={(e) => setInviteRole(e.target.value as MemberRole)} className={cn(inputCls, 'flex-1')}>
                {INVITE_ROLES.map((r) => <option key={r} value={r}>{tr(ROLE_COPY[r])}</option>)}
              </select>
              <Button type="button" variant="secondary" onClick={addInvite} disabled={!isLikelyEmail(email.trim())}><Plus className="h-4 w-4" /> {tr('onboardingWizard.invite')}</Button>
            </div>
            <p className="text-xs text-muted">{tr('onboardingCopy.inviteEmailNotice', { family: draft.familyName || tr('onboardingCopy.yourFamily') })}</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Step 5: PIN ──────────────────────────────────────────────────────────────
function PinPanel({ draft, update, firstName }: { draft: OnboardingDraft; update: (p: Partial<OnboardingDraft>) => void; firstName: string }) {
  const tr = useTranslations();
  const [show, setShow] = useState(false);
  return (
    <div>
      <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-brand/15 text-brand-text"><Lock className="h-7 w-7" /></div>
      <div className="space-y-4">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{tr('onboardingWizard.createA4DigitPin')}</span>
          <div className="relative">
            <input value={draft.pin} onChange={(e) => update({ pin: normalizePin(e.target.value) })} inputMode="numeric" pattern="[0-9]*" autoComplete="off" type={show ? 'text' : 'password'} placeholder="••••"
              className="h-12 w-full rounded-xl border border-border bg-bg px-3 text-center text-lg tracking-[0.5em] focus-ring" />
            <button type="button" onClick={() => setShow((v) => !v)} aria-label={tr(show ? 'onboardingCopy.hidePin' : 'onboardingCopy.showPin')} className="absolute right-1 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-lg text-muted hover:text-fg">
              {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{tr('onboardingWizard.confirmPin')}</span>
          <input value={draft.confirmPin} onChange={(e) => update({ confirmPin: normalizePin(e.target.value) })} inputMode="numeric" pattern="[0-9]*" autoComplete="off" type={show ? 'text' : 'password'} placeholder="••••"
            className="h-12 w-full rounded-xl border border-border bg-bg px-3 text-center text-lg tracking-[0.5em] focus-ring" />
        </label>

        {draft.confirmPin.length === 4 && draft.pin !== draft.confirmPin && <p className="text-xs text-danger">{tr('onboardingWizard.pinsDontMatch')}</p>}
        {isValidPin(draft.pin) && isWeakPin(draft.pin) && <p className="text-xs text-amber-500">{tr('onboardingWizard.thatPinIsEasyToGuess')}</p>}

        <div className="rounded-xl border border-border bg-bg/50 p-3">
          <p className="mb-1.5 text-xs font-semibold text-muted">{tr('onboardingWizard.whyAPin')}</p>
          <ul className="space-y-1 text-xs text-muted">
            <li className="flex items-center gap-1.5"><Check className="h-3 w-3 text-brand-text" /> {firstName ? tr('onboardingCopy.pinPrivacy', { name: firstName }) : tr('onboardingCopy.pinPrivacyUnnamed')}</li>
            <li className="flex items-center gap-1.5"><Check className="h-3 w-3 text-brand-text" /> {tr('onboardingWizard.storedSecurelyAppLockStaysOff')}</li>
            <li className="flex items-center gap-1.5"><Check className="h-3 w-3 text-brand-text" /> {tr('onboardingWizard.totallyOptionalYouCanAddOne')}</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

// ─── Step 6: Done ─────────────────────────────────────────────────────────────
function DonePanel({ draft, firstName, brief, unsentInvites, onGo, onReview }: { draft: OnboardingDraft; firstName: string; brief: FirstBrief | null; unsentInvites: UnsentInvite[]; onGo: () => void; onReview?: () => void }) {
  const tr = useTranslations();
  const locale = useLocale();
  const briefHeadline = brief ? formatFirstBrief(brief, { locale: locale.code, t: tr }).headline : '';
  const hasBrief = !!brief && (brief.todayCount > 0 || brief.dinnerIdeas.length > 0 || brief.timeSavedMinutes > 0 || brief.conflicts.length > 0);
  const memberCount = draft.members.length;
  const goalCount = draft.goals.length;
  // Local (no-email) kids can't sign in with an email — nudge the parent to give
  // them a username + PIN login (the feature lives at /dashboard/family-access).
  const kids = kidsNeedingLogin(draft.members);
  const kidNames = kids.map((k) => k.name.trim().split(' ')[0]).filter(Boolean);
  const kidLabel = kidNames.length === 0 ? tr('onboardingCopy.kids')
    : kidNames.length === 1 ? kidNames[0]
    : kidNames.length === 2 ? tr('onboardingCopy.twoNames', { first: kidNames[0], second: kidNames[1] })
    : tr('onboardingCopy.kids');
  return (
    <div className="text-center">
      <div className="relative mx-auto h-24 w-24">
        <span className="grid h-24 w-24 place-items-center rounded-full text-3xl font-bold text-white" style={{ backgroundColor: draft.color || MEMBER_COLORS[0] }}>
          {firstName.slice(0, 1).toUpperCase() || '?'}
        </span>
        <span className="absolute -bottom-1 -right-1 grid h-8 w-8 place-items-center rounded-full bg-emerald-500 text-white ring-4 ring-surface">
          <Check className="h-4 w-4" />
        </span>
      </div>
      <h1 className="mt-4 flex items-center justify-center gap-2 text-2xl font-bold">{firstName ? tr('onboardingCopy.allSet', { name: firstName }) : tr('onboardingCopy.allSetUnnamed')} <PartyPopper className="h-6 w-6 text-brand-text" /></h1>
      <p className="mx-auto mt-1 max-w-sm text-sm text-muted">{tr('onboardingCopy.familyReady', { family: draft.familyName || tr('onboardingCopy.yourFamily') })}</p>

      {hasBrief && brief && (
        <div className="mt-6 space-y-3 text-left">
          <div className="rounded-2xl border border-brand/30 bg-brand/5 p-4">
            <p className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="h-4 w-4 text-brand-text" /> {briefHeadline}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {brief.timeSavedMinutes > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-brand/15 px-2.5 py-1 text-xs font-medium text-brand-text"><Clock className="h-3 w-3" /> {tr('onboardingWizard.nMinPlanningEstimated', { minutes: brief.timeSavedMinutes })}</span>
              )}
              {brief.todayCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2.5 py-1 text-xs font-medium"><CalendarDays className="h-3 w-3 text-brand-text" /> {tr('onboardingCopy.todayCount', { count: brief.todayCount })}</span>
              )}
              {brief.conflicts.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-600"><AlertTriangle className="h-3 w-3" /> {tr(brief.conflicts.length === 1 ? 'onboardingCopy.clashCountOne' : 'onboardingCopy.clashCountOther', { count: brief.conflicts.length })}</span>
              )}
            </div>
          </div>

          {brief.dinnerIdeas.length > 0 && (
            <div className="rounded-2xl border border-border p-4">
              <p className="mb-2 flex items-center gap-2 text-sm font-semibold"><Utensils className="h-4 w-4 text-brand-text" /> {tr('onboardingWizard.dinnerIdeasForThisWeek')}</p>
              <ul className="space-y-1.5 text-sm">
                {brief.dinnerIdeas.map((d) => (
                  <li key={d.title} className="flex items-baseline justify-between gap-3">
                    <span className="truncate"><span className="font-medium">{d.title}</span> <span className="text-muted">· {d.cuisine}</span></span>
                    <span className="shrink-0 text-xs text-muted">{tr('onboardingCopy.prepMinutes', { minutes: d.prepMinutes })}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="mt-6 space-y-3 text-left">
        {[
          { icon: Home, title: draft.familyName || tr('onboardingCopy.yourFamily'), body: goalCount
            ? tr(goalCount === 1 ? 'onboardingCopy.sharedSpaceFocusOne' : 'onboardingCopy.sharedSpaceFocusOther', { count: goalCount })
            : tr('onboardingCopy.sharedSpaceReady') },
          { icon: Users, title: memberCount
            ? tr(memberCount === 1 ? 'onboardingCopy.membersAddedOne' : 'onboardingCopy.membersAddedOther', { count: memberCount })
            : tr('onboardingCopy.inviteYourFamily'), body: memberCount ? tr('onboardingCopy.membersReady') : tr('onboardingCopy.addMembersLater') },
          { icon: Sparkles, title: tr('onboardingCopy.letsBegin'), body: tr('onboardingCopy.dashboardReady') },
        ].map(({ icon: Icon, title, body }) => (
          <div key={title} className="flex items-start gap-3 rounded-xl border border-border bg-bg/40 p-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand/15 text-brand-text"><Icon className="h-4 w-4" /></div>
            <div className="min-w-0"><p className="truncate text-sm font-semibold">{title}</p><p className="text-xs text-muted">{body}</p></div>
          </div>
        ))}
      </div>

      {unsentInvites.length > 0 && <UnsentInvites invites={unsentInvites} />}

      {/* M30 — one real next step instead of "go explore". Seeded from the brief
          that was just computed, so it points at the day they can already see. */}
      <div className="mt-6">
        <DoOneThingCard thing={pickFirstThing({ eventsToday: brief?.todayCount ?? 0, overdueTasks: 0, openGrocery: 0, birthdaysSoon: 0 })} />
      </div>

      {onReview && <Button className="mt-3 w-full" onClick={onReview}>{tr('onboardingWizard.reviewSelectedPlan')} <ArrowRight className="ml-1 h-4 w-4" /></Button>}
      <Button className="mt-3 w-full" variant={onReview ? 'secondary' : 'primary'} onClick={onGo}>{tr('onboardingWizard.startExploring')} <ArrowRight className="ml-1 h-4 w-4" /></Button>

      {kids.length > 0 && (
        <Link
          href="/dashboard/family-access"
          className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-brand/40 bg-brand/10 px-4 py-3 text-sm font-semibold text-brand-text transition hover:bg-brand/15"
        >
          <KeyRound className="h-4 w-4 shrink-0" />
          {tr('onboardingCopy.kidLogin', { names: kidLabel })}
        </Link>
      )}

      <p className="mt-3 flex items-center justify-center gap-1.5 text-xs text-muted"><ShieldCheck className="h-3.5 w-3.5" /> {tr('onboardingWizard.yourInformationIsProtectedWithTop')}</p>
    </div>
  );
}

/**
 * Invites finalize saved but did not email (the per-run cap, a limiter, or a
 * failed send). They used to be dropped silently; each gets a Send button that
 * goes through /api/email/invite and its limiter.
 */
function UnsentInvites({ invites }: { invites: UnsentInvite[] }) {
  const tr = useTranslations();
  const { error: toastError } = useToast();
  const [sent, setSent] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  async function send(invite: UnsentInvite) {
    if (busy) return;
    setBusy(invite.id);
    try {
      const res = await fetch('/api/email/invite', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inviteId: invite.id }),
      });
      if (res.ok) setSent((prev) => ({ ...prev, [invite.id]: true }));
      else toastError(tr('invite.failedToSendInvite'));
    } catch {
      toastError(tr('invite.failedToSendInvite'));
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="mt-6 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 text-left" data-testid="unsent-invites">
      <p className="flex items-center gap-2 text-sm font-semibold"><Mail className="h-4 w-4 text-amber-600" /> {tr('onboardingWizard.invitesNotEmailed')}</p>
      <ul className="mt-2 space-y-1.5">
        {invites.map((invite) => (
          <li key={invite.id} className="flex items-center justify-between gap-3 text-sm">
            <span className="min-w-0 truncate">{invite.email}</span>
            {sent[invite.id]
              ? <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-emerald-600"><Check className="h-3.5 w-3.5" /> {tr('onboardingWizard.inviteEmailed')}</span>
              : <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void send(invite)}>{tr('onboardingWizard.sendInviteEmail')}</Button>}
          </li>
        ))}
      </ul>
    </div>
  );
}
