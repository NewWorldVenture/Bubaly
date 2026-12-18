'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Check, ChevronDown, CreditCard, Download, Zap, Crown, Sparkles, Lock, ArrowLeftRight, Archive, MonitorSmartphone, ShieldCheck, type LucideIcon } from 'lucide-react';
// From `primitives`, not `visual-mocks`: this is a client component, and
// `visual-mocks` imports `lib/i18n/server` → `next/headers`, which cannot be
// bundled for the browser.
import {
  Container,
  GradientText,
  PageWrap,
  TrustStrip,
} from '@/components/marketing/primitives';
import { PricingValueBlock, type PricingValueSample } from '@/components/marketing/pricing-value-block';
import { cn } from '@/lib/utils/cn';
import { familiesNote } from '@/lib/marketing/format';
import { HERO_OUTCOMES } from '@/lib/marketing/hero-outcomes';
import {
  PLAN_CURRENCY,
  formatPerDay,
  perDayCents,
  valueTier,
  type BillingPeriod,
  type HandledStatsLike,
  type ValueOutcome,
} from '@/lib/marketing/value';
import {
  BASIC_MONTHLY_CENTS,
  BASIC_ANNUAL_CENTS,
  PLUS_MONTHLY_CENTS,
  PLUS_ANNUAL_CENTS,
} from '@/lib/constants/plans';
import { planIncludes, type PlanDifferenceRow } from '@/lib/marketing/plan-difference';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { isSinglePlanMode, SINGLE_PLAN, singlePlanFeatureKeys } from '@/lib/constants/single-plan';
import { formatCents } from '@/lib/wallet/ledger';

type Period = BillingPeriod;

/** A published case study, already filtered and shaped by the server page. */
export type PricingCaseStudy = {
  id: string;
  title: string;
  customerName: string | null;
  summary: string | null;
  resultMetric: string | null;
  /** Only an admin can set case_studies.verified_at; the badge renders on nothing else. */
  verified: boolean;
};

const basicSavings = Math.round((1 - BASIC_ANNUAL_CENTS / (BASIC_MONTHLY_CENTS * 12)) * 100);
const plusSavings  = Math.round((1 - PLUS_ANNUAL_CENTS  / (PLUS_MONTHLY_CENTS  * 12)) * 100);
// One-plan mode (lib/constants/single-plan.ts): one card, everything included.
const SINGLE_PLAN_MODE = isSinglePlanMode();
const SINGLE_PLAN_FEATURES = [{ section: 'pricingSinglePlan.section', items: singlePlanFeatureKeys() }];

// ── Feature lists ──────────────────────────────────────────────────────────
const FREE_FEATURES = [
  { section: 'pricingContent.familyOrganization', items: ['pricingContent.sharedFamilyCalendar', 'pricingContent.sharedShoppingLists', 'pricingContent.sharedToDoLists', 'pricingContent.sharedRecipes', 'pricingContent.familyMessenger', 'pricingContent.familyContactBook'] },
  { section: 'pricingContent.familyMembers',      items: ['pricingContent.unlimitedFamilyMembers'] },
  { section: 'pricingContent.platforms',           items: ['Web', 'iPhone', 'pricingContent.android', 'iPad'] },
  { section: 'pricingContent.basicFeatures',      items: ['pricingContent.calendarSync', 'pricingContent.basicReminders', 'pricingContent.sharedNotes', 'pricingContent.sharedPhotos', 'pricingContent.sharedDocuments'] },
  { section: 'AI',                  items: ['pricingContent.unlimitedAiDuringTrial'] },
];

const BASIC_FEATURES = [
  { section: 'pricingContent.unlimitedFamilyMembers', items: ['pricingContent.parents', 'pricingContent.kids', 'pricingContent.grandparents', 'pricingContent.caregivers'] },
  { section: 'pricingContent.familyHub',               items: ['pricingContent.chores', 'pricingContent.mealPlanning', 'pricingContent.groceryPlanning', 'pricingContent.schoolHub'] },
  { section: 'pricingContent.unlimitedStorage',        items: ['pricingContent.photos', 'pricingContent.videos', 'pricingContent.documents'] },
  { section: 'pricingContent.kitchenDisplayMode',     items: ['iPad', 'pricingContent.androidTablet', 'pricingContent.browser', 'pricingContent.smartDisplay'] },
  { section: 'AI Features (Unlimited)', items: ['pricingContent.aiMealPlanning', 'pricingContent.aiGroceryBuilder', 'pricingContent.aiScheduleAssistant'] },
  { section: 'pricingContent.aiConcierge', items: ['pricingContent.whatSHappeningToday', 'pricingContent.whatDoTheKidsNeed', 'pricingContent.whatFormsAreDue', 'pricingContent.whatSForDinner', 'pricingContent.whoCanPickUpJackson'] },
  { section: 'pricingContent.smartImports',            items: ['pricingContent.uploadSchoolFlyersPdfsScreenshots', 'pricingContent.aiAutoCreatesCalendarEvents'] },
];

const PLUS_FEATURES = [
  { section: 'pricingContent.familyHub',            items: ['pricingContent.rewards', 'pricingContent.sportsHub'] },
  { section: 'pricingContent.aiSchoolAssistant',  items: ['pricingContent.schoolEmails', 'pricingContent.permissionSlips', 'pricingContent.assignments', 'pricingContent.deadlines'] },
  { section: 'pricingContent.aiSportsAssistant',  items: ['pricingContent.teamSchedules', 'pricingContent.scheduleChanges', 'pricingContent.gameUpdates', 'pricingContent.practiceReminders'] },
  { section: 'pricingContent.aiFamilyBriefings',  items: ['pricingContent.morningEveningDailyBriefing', 'pricingContent.weeklyUpcomingConflictsSchoolDeadlines'] },
  { section: 'pricingContent.aiFamilyCommandCenter', items: ['pricingContent.familyReadinessScore', 'pricingContent.scheduleConflictDetection', 'pricingContent.familyStressPrediction', 'pricingContent.transportationPlanning', 'pricingContent.missingItemDetection'] },
  { section: 'pricingContent.familyDigitalTwin',  items: ['pricingContent.learnsFamilyPreferencesRoutinesHabits', 'pricingContent.proactivelyMakesRecommendations'] },
];

// ── Above-the-fold differentiators ──────────────────────────────────────────
// The outcomes families stop carrying, made easy to understand and find. Each
// is a real, shipped surface — this strip just raises visibility.
type HiTier = 'Family Basic' | 'Family+';
// HiTier doubles as a lookup key and as the badge's visible label, so the
// members stay identifiers and the display text lives here.
const HI_TIER_LABEL: Record<HiTier, string> = {
  'Family Basic': 'pricingContent.familyBasic',
  'Family+': 'pricingContent.familyPlus',
};

const HI_BADGE: Record<HiTier, string> = {
  'Family Basic': 'bg-blue-500/15 text-blue-300 ring-blue-400/30',
  'Family+': 'bg-violet-500/15 text-violet-300 ring-violet-400/30',
};

// The six outcomes the homepage leads with (lib/marketing/hero-outcomes.ts),
// in the same order, each carrying the tier that delivers it — plus Kitchen
// Mode as the seventh tile. Nothing here is authored twice: the titles and
// bodies are the heroOutcomes.* keys the homepage rail renders, so a copy fix
// lands on both pages at once. Every tile string is a key.
type Highlight = { key: string; icon: LucideIcon; titleKey: string; descKey: string; tier: HiTier };
// The tier an outcome falls back to when OUTCOME_TIERS does not name one.
// Named rather than repeated inline: a bare `?? 'Family Basic'` is a plan
// IDENTIFIER sitting loose in an array, indistinguishable to the i18n scanner
// from copy a reader would see — and its visible label is HI_TIER_LABEL.
const DEFAULT_HI_TIER: HiTier = 'Family Basic';
const OUTCOME_TIERS: { titleKey: string; tier: HiTier }[] = [
  { titleKey: 'heroOutcomes.runToday', tier: 'Family Basic' },
  { titleKey: 'heroOutcomes.chores', tier: 'Family Basic' },
  { titleKey: 'heroOutcomes.feedFamily', tier: 'Family Basic' },
  { titleKey: 'heroOutcomes.school', tier: 'Family+' },
  { titleKey: 'heroOutcomes.health', tier: 'Family Basic' },
  { titleKey: 'heroOutcomes.home', tier: 'Family+' },
];
const SWITCH_HIGHLIGHTS: Highlight[] = [
  ...HERO_OUTCOMES.map((outcome) => ({
    key: outcome.titleKey,
    icon: outcome.icon,
    titleKey: outcome.titleKey,
    descKey: outcome.bodyKey,
    tier: OUTCOME_TIERS.find((entry) => entry.titleKey === outcome.titleKey)?.tier ?? DEFAULT_HI_TIER,
  })),
  { key: 'kitchenMode', icon: MonitorSmartphone, titleKey: 'pricingContent.kitchenMode', descKey: 'pricingContent.turnAnyTabletOrSmart', tier: 'Family Basic' },
];

function WhySwitch() {
  const tr = useTranslations();
  return (
    <section className="mt-12">
      <h2 className="text-center text-2xl font-black">{tr('pricingPricingContent.whyFamiliesSwitchToBubaly')}</h2>
      <p className="mx-auto mt-2 max-w-xl text-center text-sm text-white/60">
        {tr('pricingPricingContent.theHighestValueThingsBubalyDoes')}
      </p>
      <div className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {SWITCH_HIGHLIGHTS.map(({ key, icon: Icon, titleKey, descKey, tier }) => (
          <div key={key} className="flex flex-col rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-center justify-between gap-2">
              <Icon className="h-6 w-6 text-violet-300" aria-hidden />
              {/* One plan includes everything, so a tier badge would only confuse. */}
              {!SINGLE_PLAN_MODE && (
                <span className={cn('rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ring-1', HI_BADGE[tier])}>
                  {tr(HI_TIER_LABEL[tier])}
                </span>
              )}
            </div>
            <p className="mt-3 text-sm font-bold">{tr(titleKey)}</p>
            <p className="mt-1 text-xs leading-relaxed text-white/65">{tr(descKey)}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

// ── How the free trial works ────────────────────────────────────────────────
const TRIAL_STEPS: { icon: React.ReactNode; title: string; desc: string }[] = [
  { icon: <Sparkles className="h-5 w-5 text-violet-300" />, title: 'pricingContent.startFree',
    desc: 'pricingContent.fullFamilyBasicAccessFor' },
  { icon: <Lock className="h-5 w-5 text-violet-300" />, title: 'pricingContent.after5Days',
    desc: 'pricingContent.yourAccountLocksLogBack' },
  { icon: <ArrowLeftRight className="h-5 w-5 text-violet-300" />, title: 'pricingContent.switchAnytime',
    desc: 'pricingContent.onFamilyDowngradeToFamily' },
  { icon: <Archive className="h-5 w-5 text-violet-300" />, title: 'pricingContent.yoursToKeep',
    desc: 'pricingContent.closeYourAccountAnytimeWe' },
];

// One plan: the trial unlocks the whole plan, and there is no tier to step down to.
const SINGLE_PLAN_TRIAL_STEPS: { icon: React.ReactNode; title: string; desc: string }[] = [
  { icon: <Sparkles className="h-5 w-5 text-violet-300" />, title: 'pricingContent.startFree',
    desc: 'pricingSinglePlan.trialStartDesc' },
  { icon: <Lock className="h-5 w-5 text-violet-300" />, title: 'pricingContent.after5Days',
    desc: 'pricingSinglePlan.trialAfterDesc' },
  { icon: <Archive className="h-5 w-5 text-violet-300" />, title: 'pricingContent.yoursToKeep',
    desc: 'pricingContent.closeYourAccountAnytimeWe' },
];

function HowTrialWorks() {
  const tr = useTranslations();
  return (
    <section className="mt-10">
      <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-6 sm:p-8">
        <h2 className="text-center text-xl font-black sm:text-2xl">{tr('pricingPricingContent.howYourFreeTrialWorks')}</h2>
        <p className="mx-auto mt-2 max-w-xl text-center text-sm text-white/60">
          {tr(SINGLE_PLAN_MODE ? 'pricingSinglePlan.trialLead' : 'pricingPricingContent.fiveDaysOnTheHouseThen')}
        </p>
        <ol className={cn('mt-7 grid gap-3 sm:grid-cols-2', SINGLE_PLAN_MODE ? 'lg:grid-cols-3' : 'lg:grid-cols-4')}>
          {(SINGLE_PLAN_MODE ? SINGLE_PLAN_TRIAL_STEPS : TRIAL_STEPS).map((s, i) => (
            <li key={s.title} className="relative flex flex-col rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <span className="absolute right-3 top-3 text-xs font-black text-white/25">{i + 1}</span>
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-violet-500/10 ring-1 ring-violet-400/25">{s.icon}</span>
              <p className="mt-3 text-sm font-bold">{tr(s.title)}</p>
              <p className="mt-1 text-xs leading-relaxed text-white/65">{tr(s.desc)}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

// ── Plan card ──────────────────────────────────────────────────────────────
function PlanCard({
  name, goal, icon, price, priceSub, perDay, footnote, outcomes, cta, ctaHref, featured, featureSections, prelude, badge,
}: {
  name: string;
  goal: string;
  icon: React.ReactNode;
  price: string;
  priceSub: string;
  /** "≈ $0.33 a day" — rendered UNDER the monthly price, never instead of it; paid tiers only. */
  perDay?: string;
  /** A one-line reassurance under the price block (Family+: cancel or downgrade anytime). */
  footnote?: string;
  /** The outcome-first column: what stops landing on the family on this tier. */
  outcomes: ValueOutcome[];
  cta: string;
  ctaHref: string;
  featured?: boolean;
  badge?: string;
  prelude?: string;
  featureSections: { section: string; items: string[] }[];
}) {
  const tr = useTranslations();
  return (
    <article className={cn(
      'relative flex flex-col rounded-2xl p-5 sm:p-7',
      featured
        ? 'showcase-card border-violet-400/80 shadow-glow ring-1 ring-violet-400/40'
        : 'border border-white/10 bg-white/[0.04]',
    )}>
      {badge && (
        <span className="absolute -top-4 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-violet-600 px-4 py-1 text-[11px] font-black tracking-wide text-brand-fg">
          {badge}
        </span>
      )}
      <div className="flex items-center gap-3">
        {icon}
        <h2 className="text-xl font-black">{name}</h2>
      </div>
      <p className="mt-2 text-sm text-white/60">{goal}</p>

      <div className="mt-5 flex items-end gap-1">
        <span className="text-4xl font-black">{price}</span>
        {price !== tr('pricingContent.free') && <span className="pb-1.5 text-white/60">{tr('pricingValue.perMonthSuffix')}</span>}
      </div>
      {/* Under the monthly price, never instead of it — and only on the paid
          tiers, where a per-day figure means something. */}
      {perDay && <p className="mt-1 text-sm font-semibold text-white/80">{perDay}</p>}
      <p className="mt-1 min-h-[18px] text-xs text-white/50">{priceSub}</p>
      {footnote && (
        <p className="mt-2 flex items-start gap-1.5 text-xs leading-5 text-white/60">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden />
          {footnote}
        </p>
      )}

      <Link
        href={ctaHref}
        className={cn(
          'mt-5 inline-flex h-12 items-center justify-center rounded-xl text-sm font-bold transition',
          featured
            ? 'bg-gradient-to-r from-blue-600 to-violet-600 text-brand-fg shadow-glow hover:brightness-95'
            : 'border border-white/20 text-white hover:bg-white/10',
        )}
      >
        {cta}
      </Link>

      {outcomes.length > 0 && (
        <div className="mt-6 border-t border-white/10 pt-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-white/50">{tr('planOutcomes.heading')}</p>
          <ul className="mt-2 space-y-2">
            {outcomes.map((outcome) => (
              <li key={outcome.labelKey} className="flex items-start gap-2 text-sm font-medium text-white/90">
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-300" aria-hidden />
                <span>{tr(outcome.labelKey)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-6 space-y-4 border-t border-white/10 pt-6">
        {prelude && <p className="text-xs font-semibold text-white/50 uppercase tracking-wider">{prelude}</p>}
        {featureSections.map((fs) => (
          <div key={tr(fs.section)}>
            <p className="mb-1.5 text-xs font-bold text-white/70">{tr(fs.section)}</p>
            <ul className="space-y-1.5">
              {fs.items.map((item) => (
                <li key={item} className="flex items-start gap-2 text-sm text-white/80">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  {/* Keys. www.bubaly.com/pricing has been printing
                      "pricingContent.sharedFamilyCalendar" in every plan card,
                      in every language, because this rendered `item` raw. The
                      four platform names in FREE_FEATURES are not keys and pass
                      through unchanged — `translate` returns an unknown key
                      verbatim. */}
                  <span>{tr(item)}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </article>
  );
}

// ── Admin-controlled feature matrix ──────────────────────────────────────────
type MatrixTier = 'free' | 'basic' | 'plus';
type FeatureMatrix = { section: string; items: { label: string; tier: MatrixTier }[] }[];

const TIER_COL: { key: MatrixTier; label: string; dot: string }[] = [
  { key: 'free', label: 'pricingContent.fiveDayTrial', dot: 'bg-emerald-400' },
  { key: 'basic', label: 'pricingContent.familyBasic', dot: 'bg-blue-400' },
  { key: 'plus', label: 'pricingContent.familyPlus', dot: 'bg-violet-400' },
];
const TIER_RANK: Record<MatrixTier, number> = { free: 0, basic: 1, plus: 2 };

// Tier positioning: what each plan is for, in one line, from the same
// registry the value block reads (lib/marketing/value.ts). Family Basic keeps
// the factual replacement line — the competitors are NAMED, never priced —
// and Family+ is sold on fewer decisions landing on the family rather than on
// a category claim.
const TIER_POSITIONING: { key: MatrixTier; label: string; dot: string; positioningKey: string }[] = [
  { key: 'free', label: 'pricingContent.fiveDayFreeTrial', dot: 'bg-emerald-400',
    positioningKey: valueTier('trial').positioningKey },
  { key: 'basic', label: 'pricingContent.familyBasic', dot: 'bg-blue-400',
    positioningKey: valueTier('basic').positioningKey },
  { key: 'plus', label: 'pricingContent.familyPlus', dot: 'bg-violet-400',
    positioningKey: valueTier('plus').positioningKey },
];

function PositioningCallouts() {
  const tr = useTranslations();
  return (
    <div className="mt-7 grid gap-3 sm:grid-cols-3">
      {TIER_POSITIONING.map((tier) => (
        <div key={tier.key} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <p className="flex items-center gap-1.5 text-sm font-bold">
            <span className={cn('h-2 w-2 rounded-full', tier.dot)} /> {tr(tier.label)}
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-white/65">{tr(tier.positioningKey)}</p>
        </div>
      ))}
    </div>
  );
}

// ── Case studies ───────────────────────────────────────────────────────────
// At most two admin-published family stories, beside the value block. Nothing
// renders when an admin has published none — no placeholder, no invented
// family — and the "Verified outcome" badge follows case_studies.verified_at
// exactly as the homepage band does.
function CaseStudyCards({ caseStudies }: { caseStudies: PricingCaseStudy[] }) {
  const tr = useTranslations();
  const studies = caseStudies.slice(0, 2);
  if (studies.length === 0) return null;
  return (
    <section className="mt-6" aria-label={tr('socialProof.caseStudiesTitle')}>
      <h2 className="text-center text-lg font-semibold">{tr('socialProof.caseStudiesTitle')}</h2>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2">
        {studies.map((study) => (
          <li key={study.id} className="showcase-card flex flex-col p-5">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-base font-semibold">{study.title}</h3>
              {study.verified && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-white/85">
                  <ShieldCheck className="h-3 w-3 text-emerald-400" aria-hidden />
                  {tr('socialProof.verifiedBadge')}
                </span>
              )}
            </div>
            {study.customerName && <p className="mt-1 text-xs text-white/55">{study.customerName}</p>}
            {study.summary && <p className="mt-3 flex-1 text-sm leading-6 text-white/75">{study.summary}</p>}
            {study.resultMetric && (
              <div className="mt-4 rounded-xl border border-white/[0.07] bg-white/[0.03] px-4 py-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-white/50">{tr('socialProof.resultLabel')} · {tr('socialProof.customerWords')}</p>
                <p className="mt-1 text-sm font-medium text-white/90">{study.resultMetric}</p>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

// The full matrix is ~60 rows: the answer to "is X included?", not to "which
// plan is for us?". It sits behind a native <details> disclosure, closed by
// default, directly under the six-row summary. <details>/<summary> exposes its
// expanded state to assistive technology on its own, keeps the table in the
// server-rendered page (crawlers and the admin's live tiers still read it),
// and adds no button element: every button on /pricing changes the billing period.
function FeatureMatrixTable({ matrix }: { matrix: FeatureMatrix }) {
  const tr = useTranslations();
  if (matrix.length === 0) return null;
  const count = matrix.reduce((n, sec) => n + sec.items.length, 0);
  return (
    <details className="group mt-6" data-testid="pricing-feature-matrix">
      <summary className="focus-ring mx-auto flex w-fit cursor-pointer list-none items-center gap-2 rounded-full border border-white/15 px-5 py-2.5 text-sm font-bold text-white/85 transition hover:bg-white/10 coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        {tr('pricingContent.seeEveryFeature', { count })}
        <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <p className="mx-auto mt-5 max-w-xl text-center text-sm text-white/60">{tr('pricingContent.your5DayFreeTrial')}</p>
      <PositioningCallouts />
      {/* Scrolls sideways on a phone, so a keyboard must be able to reach it
          (axe scrollable-region-focusable). */}
      <div role="region" tabIndex={0} aria-label={tr('pricingPricingContent.everyFeatureByPlan')} className="focus-ring mt-7 overflow-x-auto rounded-2xl border border-white/10">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-white/10 bg-white/[0.03]">
              <th className="px-4 py-3 text-left font-bold">{tr('pricingPricingContent.feature')}</th>
              {TIER_COL.map((t) => (
                <th key={t.key} className="px-4 py-3 text-center font-bold">
                  <span className="inline-flex items-center gap-1.5"><span className={cn('h-2 w-2 rounded-full', t.dot)} />{tr(t.label)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix.map((sec) => (
              <FeatureMatrixSection key={tr(sec.section)} section={tr(sec.section)} items={sec.items} />
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

// ── What's the difference? ─────────────────────────────────────────────────
// Six plain-language rows comparing the two paid plans, above the full matrix.
// The rows and their checks come from lib/marketing/plan-difference.ts, which
// derives them from the same resolved feature tiers as the matrix, so the two
// tables cannot disagree. The matrix itself is the disclosure underneath.
const DIFFERENCE_COLS: { plan: 'basic' | 'plus'; label: string; dot: string }[] = [
  { plan: 'basic', label: 'pricingContent.familyBasic', dot: 'bg-blue-400' },
  { plan: 'plus', label: 'pricingContent.familyPlus', dot: 'bg-violet-400' },
];

function PlanDifference({ rows, matrix }: { rows: PlanDifferenceRow[]; matrix: FeatureMatrix }) {
  const tr = useTranslations();
  if (rows.length === 0 && matrix.length === 0) return null;
  return (
    <section className="mt-12" aria-labelledby="plan-difference-title">
      <h2 id="plan-difference-title" className="text-center text-2xl font-black">{tr('pricingContent.differenceTitle')}</h2>
      <p className="mx-auto mt-2 max-w-xl text-center text-sm text-white/60">{tr('pricingContent.differenceIntro')}</p>
      {rows.length > 0 && (
        <div className="mx-auto mt-6 max-w-2xl overflow-x-auto rounded-2xl border border-white/10">
          <table className="w-full text-sm" data-testid="pricing-plan-difference">
            <thead>
              <tr className="border-b border-white/10 bg-white/[0.03]">
                <th scope="col" className="px-4 py-3 text-left font-bold">{tr('pricingContent.differenceWhatYouGet')}</th>
                {DIFFERENCE_COLS.map((col) => (
                  <th key={col.plan} scope="col" className="w-28 px-3 py-3 text-center font-bold">
                    <span className="inline-flex items-center gap-1.5"><span className={cn('h-2 w-2 rounded-full', col.dot)} aria-hidden />{tr(col.label)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-t border-white/[0.06]">
                  <th scope="row" className="px-4 py-3 text-left font-medium text-white/85">{tr(row.labelKey)}</th>
                  {DIFFERENCE_COLS.map((col) => (
                    <td key={col.plan} className="px-3 py-3 text-center">
                      {planIncludes(col.plan, row.tier)
                        ? <><Check className="mx-auto h-4 w-4 text-emerald-400" aria-hidden /><span className="sr-only">{tr('pricingContent.differenceIncluded')}</span></>
                        : <><span className="text-white/25" aria-hidden>—</span><span className="sr-only">{tr('pricingContent.differenceNotIncluded')}</span></>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <FeatureMatrixTable matrix={matrix} />
    </section>
  );
}

// ── What you can count on ──────────────────────────────────────────────────
// Four plain promises beside the plan cards. Each is a statement the code
// keeps, and the comment names where; anything the code does not back stays
// off this list.
//   • No card for the trial: the trial is the families.trial_ends_at default
//     (supabase/migrations/0164), set when the family is created; the signup
//     form asks for a name, email and password, and a card is only ever taken
//     by Stripe Checkout (/api/billing/checkout) once a plan is chosen.
//   • After 5 days: an expired, unpaid trial is LOCKED, not deleted and not
//     charged (lib/server/entitlement.ts computeEntitlement; the paywall in
//     components/app/trial-paywall-gate.tsx offers the two plans).
//   • Cancel or switch: a parent can cancel (/api/billing/cancel, which sets
//     cancel_at_period_end, so the plan runs to the end of the paid period) or
//     change plan (/api/billing/change-plan) from Billing.
//   • Take a copy: Settings › Privacy downloads a JSON file built by
//     /api/privacy/export (lib/privacy/export.ts). It covers the sections named
//     in the copy, not every module (lib/privacy/export-coverage.ts lists what
//     it leaves out), and it is reached from inside the app, so the promise is
//     worded "while your account is open", never "anytime".
const PROMISES: { icon: LucideIcon; titleKey: string; bodyKey: string }[] = [
  { icon: CreditCard, titleKey: 'pricingContent.promiseNoCardTitle', bodyKey: 'pricingContent.promiseNoCardBody' },
  { icon: Lock, titleKey: 'pricingContent.promiseAfterTrialTitle', bodyKey: 'pricingContent.promiseAfterTrialBody' },
  { icon: ArrowLeftRight, titleKey: 'pricingContent.promiseCancelTitle', bodyKey: 'pricingContent.promiseCancelBody' },
  { icon: Download, titleKey: 'pricingContent.promiseExportTitle', bodyKey: 'pricingContent.promiseExportBody' },
];

function PlanPromises() {
  const tr = useTranslations();
  return (
    <section className="mt-6" aria-label={tr('pricingContent.promisesLabel')} data-testid="pricing-promises">
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {PROMISES.map(({ icon: Icon, titleKey, bodyKey }) => (
          <li key={titleKey} className="flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <Icon className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" aria-hidden />
            <div>
              <p className="text-sm font-bold">{tr(titleKey)}</p>
              <p className="mt-1 text-xs leading-relaxed text-white/65">{tr(bodyKey)}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function FeatureMatrixSection({ section, items }: { section: string; items: { label: string; tier: MatrixTier }[] }) {
  const tr = useTranslations();
  return (
    <>
      <tr className="bg-white/[0.04]">
        <td colSpan={4} className="px-4 py-2 text-xs font-bold uppercase tracking-wider text-white/55">{section}</td>
      </tr>
      {items.map((it) => (
        <tr key={tr(it.label)} className="border-t border-white/[0.06]">
          <td className="px-4 py-2.5 text-white/85">{tr(it.label)}</td>
          {TIER_COL.map((t) => (
            <td key={t.key} className="px-4 py-2.5 text-center">
              {TIER_RANK[t.key] >= TIER_RANK[it.tier]
                ? <Check className="mx-auto h-4 w-4 text-emerald-400" />
                : <span className="text-white/20">—</span>}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

// ── Main component ─────────────────────────────────────────────────────────
export function PricingContent({
  familiesCount = 0,
  featureMatrix = [],
  planDifference = [],
  handledStats = { handledCompleted: 0, handled30d: 0 },
  sampleNumbers = { today: 0, clashes: 0, handled: 0, minutes: 0 },
  caseStudies = [],
  switching = null,
}: {
  familiesCount?: number;
  featureMatrix?: FeatureMatrix;
  /** The six-row "What's the difference?" summary, from lib/marketing/plan-difference.ts on the server. */
  planDifference?: PlanDifferenceRow[];
  /** Recorded complete-or-partial runs from public_handled_stats(); below the floor the REAL card is omitted. */
  handledStats?: HandledStatsLike;
  /** The fictional family's brief numbers, computed on the server by lib/marketing/handled-sample.ts. */
  sampleNumbers?: PricingValueSample;
  /** Admin-published case studies, already shaped by the server page. */
  caseStudies?: PricingCaseStudy[];
  /** The compact switching band, rendered by the server page and handed in (this file cannot import lib/i18n/server). */
  switching?: ReactNode;
}) {
  const tr = useTranslations();
  // The family-count grouping and every price follow the visitor's chosen
  // locale; the currency stays the plan's own.
  const locale = useLocale();
  const fmt = (cents: number) => formatCents(cents, PLAN_CURRENCY, locale.code);
  const [period, setPeriod] = useState<Period>('yearly');
  const yearly = period === 'yearly';
  const router = useRouter();

  // Keep the tier/feature grid live after an admin edits /admin/tier-features.
  //
  // This used to also poll every 20 seconds, unconditionally and forever. On a
  // PUBLIC page that is expensive in a way that is easy to miss: each refresh
  // re-renders the server tree, and this route's render awaits getPublicStats()
  // and getResolvedFeatureTiers() — so one open tab was ~8,600 Supabase queries
  // a day, whether or not anyone was looking at it, and crawlers and abandoned
  // tabs all counted. Tier pricing changes maybe monthly; polling it three times
  // a minute buys nothing that returning to the tab does not.
  //
  // Refreshing when the tab becomes visible covers the real case (admin edits,
  // then someone looks at the page), and the throttle stops an alt-tab habit
  // from turning into its own poll.
  useEffect(() => {
    let lastRefresh = 0;
    const refreshIfStale = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastRefresh < 60_000) return;
      lastRefresh = now;
      router.refresh();
    };
    window.addEventListener('focus', refreshIfStale);
    document.addEventListener('visibilitychange', refreshIfStale);
    return () => {
      window.removeEventListener('focus', refreshIfStale);
      document.removeEventListener('visibilitychange', refreshIfStale);
    };
  }, [router]);

  const basicPrice    = yearly ? fmt(Math.round(BASIC_ANNUAL_CENTS / 12)) : fmt(BASIC_MONTHLY_CENTS);
  const basicPriceSub = yearly
    ? tr('pricingContent.billedPerYearSave', { amount: fmt(BASIC_ANNUAL_CENTS), percent: basicSavings })
    : tr('pricingContent.billedMonthly');
  const plusPrice     = yearly ? fmt(Math.round(PLUS_ANNUAL_CENTS / 12))  : fmt(PLUS_MONTHLY_CENTS);
  const plusPriceSub  = yearly
    ? tr('pricingContent.billedPerYearSave', { amount: fmt(PLUS_ANNUAL_CENTS), percent: plusSavings })
    : tr('pricingContent.billedMonthly');
  // Per-day framing (lib/marketing/value.ts): ceil-derived from the same plan
  // constants the price above it uses, so the line can never claim a cheaper
  // day than the family actually pays. Paid tiers only — the trial has no price.
  const basicPerDay = tr('pricingValue.perDay', { amount: formatPerDay(perDayCents(yearly ? BASIC_ANNUAL_CENTS : BASIC_MONTHLY_CENTS, period), locale.code) });
  const plusPerDay  = tr('pricingValue.perDay', { amount: formatPerDay(perDayCents(yearly ? PLUS_ANNUAL_CENTS : PLUS_MONTHLY_CENTS, period), locale.code) });
  // Outcome-first tier copy — label, goal line and what stops landing on the
  // family — from the registry both /pricing and the in-app upgrade modal read.
  const trialCopy = valueTier('trial');
  const basicCopy = valueTier('basic');
  const plusCopy  = valueTier('plus');

  return (
    <PageWrap>
      <Container className="pb-12 pt-8 sm:pb-16 sm:pt-10">
        {/* The hero used to share a 3-column grid with the demo card, which took
            column 1 and pushed the title into columns 2-3. With the card gone the
            grid has nothing left to align, so the hero is a plain centered block —
            no empty column, no off-centre title. Fully fluid (clamp type, no fixed
            widths). */}
        <section className="mx-auto max-w-3xl text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-300/80 sm:text-sm">
            {tr('pricingPricingContent.lessManagingLifeMoreLivingIt')}
          </p>
          <h1 className="mt-3 font-black leading-[1.05] text-[clamp(2.25rem,6vw,3.75rem)]">
            {tr('pricingPricingContent.bubalyPricing')}
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-base text-white/65 sm:mt-5 sm:text-lg">
            {tr(SINGLE_PLAN_MODE ? 'pricingSinglePlan.heroSubtitle' : 'pricingPricingContent.getFullFamilyBasicAccessFree')}
          </p>

          <div className="mt-6 flex justify-center sm:mt-7">
            <div className="inline-flex max-w-full flex-wrap items-center justify-center gap-1 rounded-full border border-white/10 bg-white/[0.04] p-1 text-sm">
              <button
                onClick={() => setPeriod('monthly')}
                className={cn('inline-flex items-center justify-center rounded-full px-5 py-2 font-bold transition coarse:min-h-11 sm:px-6', period === 'monthly' ? 'bg-violet-600 text-brand-fg' : 'text-white/65 hover:text-white')}
              >
                {tr('pricingPricingContent.monthly')}
              </button>
              <button
                onClick={() => setPeriod('yearly')}
                className={cn('inline-flex items-center justify-center rounded-full px-5 py-2 font-bold transition coarse:min-h-11 sm:px-6', period === 'yearly' ? 'bg-violet-600 text-brand-fg' : 'text-white/65 hover:text-white')}
              >
                {tr('pricingPricingContent.yearly')}
              </button>
              {yearly && (
                <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                  {tr('pricingPricingContent.saveUpTo')} {SINGLE_PLAN_MODE ? plusSavings : basicSavings}%
                </span>
              )}
            </div>
          </div>
        </section>

        {SINGLE_PLAN_MODE ? (
          <section className="mx-auto mt-10 max-w-xl sm:mt-12">
            <PlanCard
              name={SINGLE_PLAN.name}
              goal={tr('pricingSinglePlan.goal')}
              icon={<Sparkles className="h-7 w-7 text-violet-400" />}
              price={plusPrice}
              priceSub={plusPriceSub}
              perDay={plusPerDay}
              // The yearly plan is non-refundable (lib/constants/single-plan.ts).
              footnote={yearly ? tr('pricingSinglePlan.annualNoRefund') : tr('pricingValue.cancelAnytime')}
              outcomes={plusCopy.outcomes}
              cta={tr('pricingContent.startYourFreeTrial')}
              ctaHref={`/signup?plan=plus&billing=${period}`}
              featured
              prelude={tr('pricingSinglePlan.prelude')}
              featureSections={SINGLE_PLAN_FEATURES}
            />
          </section>
        ) : (
          /* Plan cards — responsive 1 / 2 / 3 columns */
          <section className="mt-10 grid gap-4 sm:mt-12 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
            <PlanCard
              name={tr(trialCopy.labelKey)}
              goal={tr(trialCopy.goalKey)}
              icon={<Zap className="h-7 w-7 text-white/60" />}
              price={tr('pricingContent.free')}
              priceSub={tr('pricingContent.familyBasicFor5Days')}
              outcomes={trialCopy.outcomes}
              cta={tr('pricingContent.startYourFreeTrial')}
              ctaHref="/signup"
              prelude={tr('pricingContent.yourFreeTrialIncludesFamily')}
              featureSections={FREE_FEATURES}
            />
  
            <PlanCard
              name={tr(basicCopy.labelKey)}
              goal={tr(basicCopy.goalKey)}
              icon={<Crown className="h-7 w-7 text-yellow-400" />}
              price={basicPrice}
              priceSub={basicPriceSub}
              perDay={basicPerDay}
              outcomes={basicCopy.outcomes}
              cta={tr('pricingContent.startFamilyBasic')}
              ctaHref={`/signup?plan=basic&billing=${period}`}
              featured
              badge="MOST POPULAR"
              prelude={tr('pricingContent.familyBasicAlsoIncludes')}
              featureSections={BASIC_FEATURES}
            />
  
            <PlanCard
              name={tr(plusCopy.labelKey)}
              goal={tr(plusCopy.goalKey)}
              icon={<Sparkles className="h-7 w-7 text-violet-400" />}
              price={plusPrice}
              priceSub={plusPriceSub}
              perDay={plusPerDay}
              footnote={tr('pricingValue.cancelAnytime')}
              outcomes={plusCopy.outcomes}
              cta={tr('pricingContent.startFamily')}
              ctaHref={`/signup?plan=plus&billing=${period}`}
              prelude={tr('pricingContent.everythingInFamilyBasicPlus')}
              featureSections={PLUS_FEATURES}
            />
          </section>
        )}

        {/* What a family can count on, beside the prices: every line is
            something the code keeps (see PROMISES). */}
        <PlanPromises />

        {/* The two paid plans in six plain rows, with the full ~60-row matrix
            closed underneath it ("See every feature"). Every feature is in the
            one plan, so one-plan mode has no difference to show. */}
        {!SINGLE_PLAN_MODE && <PlanDifference rows={planDifference} matrix={featureMatrix} />}

        {/* What you're paying for — the tier matrix and the three-source
            panel, now BELOW the plan cards: the prices are what a visitor
            comes to /pricing for, so they lead, and the supporting evidence
            (sample week, own-numbers panel, and at most two admin-published
            case studies) reads as backing for a price already seen. The pair
            moves together; each carries its own top margin, so the spacing
            holds in the new position. */}
        <PricingValueBlock handled={handledStats} sample={sampleNumbers} />
        <CaseStudyCards caseStudies={caseStudies} />

        {/* How the 5-day free trial works — the model, in plain language. */}
        <HowTrialWorks />

        {/* Differentiators — the highest-value outcomes, placed below the plan
            cards so pricing details lead the page. */}
        <WhySwitch />

        {/* Switching is the easy part — the compact band, rendered by the
            server page (it reads lib/i18n/server, which this client module
            must not) and handed in as a prop. */}
        {switching && (
          <section className="showcase-panel mt-8 p-5 sm:p-7">
            <h2 className="text-center text-2xl font-black">{tr('switching.title')}</h2>
            <p className="mx-auto mt-2 max-w-xl text-center text-sm text-white/60">{tr('switching.body')}</p>
            <div className="mt-6">{switching}</div>
          </section>
        )}

        <TrustStrip
          familiesNote={familiesNote(tr, familiesCount, locale.code)}
          privateTitle={tr('trustStrip.privateByDesign')}
          privateBody={tr('trustStrip.familyScopedAccessControls')}
          responsiveTitle={tr('trustStrip.responsiveByDesign')}
          responsiveBody={tr('trustStrip.webIosAndAndroidLayouts')}
          updatesTitle={tr('trustStrip.sharedUpdates')}
          updatesBody={tr('trustStrip.familyChangesStayInSync')}
          communityTitle={tr('trustStrip.familyCommunity')}
        />

        <p className="border-t border-white/8 pt-7 text-center text-sm text-white/55">
          {tr('pricingPricingContent.questionsVisitOur')}{' '}
          <a className="text-violet-300 hover:underline" href="/faq">{tr('pricingPricingContent.helpCenter')}</a>
          {' '}or{' '}
          <a className="text-violet-300 hover:underline" href="/contact">{tr('pricingPricingContent.contactSupport')}</a>
        </p>
      </Container>
    </PageWrap>
  );
}
