import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, Circle, Import, Sparkles } from 'lucide-react';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServiceClient } from '@/lib/supabase/server';
import { PageHeader } from '@/components/app/page-header';
import { SectionCard, ScoreRing } from '@/components/family/shell';
import { resolveCompleteness } from '@/lib/server/onboarding-progress';
import { CompleteSetupForm } from '@/components/onboarding/complete-setup';
import { getTranslations } from '@/lib/i18n/server';
import { ErrorState } from '@/components/ui/states';
import { isManager } from '@/lib/constants/roles';
import { MIGRATE_FROM_ONBOARDING } from '@/lib/onboarding/flow';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations())('completeSetupCopy.title') };
}
export const dynamic = 'force-dynamic';

const MISSING_COPY: Record<string, string> = {
  name: 'completeSetupCopy.missingName', questionnaire: 'completeSetupCopy.missingQuestionnaire',
  goals: 'completeSetupCopy.missingGoals', value: 'completeSetupCopy.missingCalendar',
  members: 'onboardingCopy.membersTitle', pin: 'completeSetupCopy.missingPin',
};

/**
 * The re-onboarding / "finish setting up" surface. Every signed-in account has a
 * family (auto-provisioned if they skipped the wizard), so this ALWAYS renders —
 * showing a live completeness score, the concrete pieces still to do, and the
 * questionnaire so the auto-provisioned / reset cohort can finish. Writes go
 * through the existing, tested saveFamilyDetailsAction (upserts family_onboarding
 * for the CURRENT family — never creates a second one).
 */
export default async function CompleteSetupPage() {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  const admin = createServiceClient();
  const familyId = ctx.active.familyId;

  const { result, progress, readFailures } = await resolveCompleteness(admin, ctx.user.id, familyId);
  // A score built on reads that did not answer is not this account's score:
  // the progress card says it could not check instead of showing one.
  const completenessUnknown = (readFailures?.length ?? 0) > 0;
  // The household questionnaire is the family's, and the action behind it
  // refuses anyone but a parent or adult (saveFamilyDetailsAction); a child,
  // teen, caregiver or guest is told so rather than shown a form that fails.
  const mayAnswer = isManager(ctx.active.role);

  // Pre-fill the questionnaire from any existing family_onboarding row.
  //
  // The error was dropped here, and that made this the most expensive false
  // empty in the app rather than a cosmetic one. `saveFamilyDetailsAction`
  // (app/onboarding/actions.ts) is an `upsert` on `onConflict: 'family_id'`
  // that performs NO read of its own — so it has nothing to merge with and no
  // read error to notice. A refused read here therefore showed a family with
  // three children and four chosen goals a form reading "1 adult, 0 children,
  // no goals", and whatever they submitted from that screen overwrote the real
  // row. It then propagated: the same action pushes the household shape into
  // the CRM through the service role and fires the onboarding automation.
  //
  // So this one does not get a banner-and-carry-on like the display pages. The
  // form is the destructive part, and a form pre-filled with fabricated
  // defaults is worse than no form: it invites exactly the submission that
  // causes the loss. When the prefill cannot be read, the form is withheld and
  // the reason is shown. Audit C1-S9-22. The reason is main's translated
  // ErrorState, not an English `table: postgres reason` line (merge with main,
  // Audit C1-S9-89); the Postgres detail goes to the server log.
  let initial = { adults: 1, children: 0, childAges: [] as number[], goals: [] as string[], referralSource: '' };
  const { data: fo, error: foError } = await admin
    .from('family_onboarding')
    .select('household_adults, household_children, child_ages, goals, referral_source')
    .eq('family_id', familyId)
    .maybeSingle();
  if (foError) console.error('[dashboard/setup] family_onboarding read failed', foError);
  if (fo) {
    initial = {
      adults: fo.household_adults ?? 1,
      children: fo.household_children ?? 0,
      childAges: Array.isArray(fo.child_ages) ? fo.child_ages : [],
      goals: Array.isArray(fo.goals) ? fo.goals : [],
      referralSource: fo.referral_source ?? '',
    };
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={t(result.needsReset ? 'completeSetupCopy.headlineReset'
          : result.isComplete ? 'completeSetupCopy.headlineComplete'
          : result.needsSetup ? 'completeSetupCopy.headlineNeedsSetup'
          : 'completeSetupCopy.headlineRemaining')}
        description={t('setup.finishAFewDetailsSo')}
      />

      <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
        <div className="space-y-5">
          <SectionCard title={t('dashboardSetup.setupProgress')}>
            {completenessUnknown ? <ErrorState message={t('dashboardSetup.couldNotCheckYourSetup')} /> : (
            <div className="flex flex-col items-center gap-4">
              <ScoreRing pct={result.score} label={t(result.isComplete ? 'completeSetupCopy.scoreComplete' : 'completeSetupCopy.scoreSetup')} />
              <p className="text-center text-xs text-muted">
                {result.isComplete
                  ? t('completeSetupCopy.profileComplete')
                  : progress?.source === 'auto_provision'
                    ? t('completeSetupCopy.skippedSetup')
                    : t('completeSetupCopy.fewThingsLeft')}
              </p>
            </div>
            )}
          </SectionCard>

          <SectionCard title={t('dashboardSetup.whatsLeft')}>
            {result.missing.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" /> {t('dashboardSetup.nothingLeftYoureAllSet')}
              </p>
            ) : (
              <ul className="space-y-2">
                {result.missing.map((m) => (
                  <li key={m.key}>
                    <Link href={m.href}
                      className="flex items-center gap-2.5 rounded-xl border border-border bg-bg/40 px-3 py-2.5 text-sm transition hover:border-brand/40">
                      <Circle className="h-4 w-4 shrink-0 text-muted" />
                      <span className="flex-1 font-medium">{MISSING_COPY[m.key] ? t(MISSING_COPY[m.key]) : m.label}</span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>

          {/* The wizard's "Coming from another app?" entry, for a family that
              finished later: the same importer, reached from here. */}
          <SectionCard title={t('onboardingCopy.comingFromAnotherApp')}>
            <p className="text-xs text-muted">{t('dashboardSetup.bringItAcross')}</p>
            <Link href={MIGRATE_FROM_ONBOARDING}
              className="mt-3 flex min-h-11 items-center gap-2 rounded-xl border border-border bg-bg/40 px-3 py-2.5 text-sm font-medium transition hover:border-brand/40">
              <Import className="h-4 w-4 shrink-0 text-brand-text" />
              <span className="flex-1">{t('onboardingCopy.bringMyThingsOver')}</span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted" />
            </Link>
          </SectionCard>
        </div>

        <SectionCard
          title={t('onboardingCopy.aboutTitle')}
          description={t('setup.tellUsYourHouseholdMakeup')}
        >
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-brand/30 bg-brand/5 px-3 py-2.5 text-xs text-muted">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-brand-text" />
            <span>{t('dashboardSetup.savedToYourExistingFamily')} <span className="font-medium text-fg">{ctx.active.family.name}</span>.</span>
          </div>
          {mayAnswer ? (
            <>{foError
              ? <ErrorState message={t('dashboardSetup.couldNotLoadYourAnswers')} />
              : <CompleteSetupForm familyId={familyId} initial={initial} />}</>
          ) : <p className="text-sm text-muted">{t('dashboardSetup.onlyAManagerCanAnswer')}</p>}
        </SectionCard>
      </div>
    </div>
  );
}
