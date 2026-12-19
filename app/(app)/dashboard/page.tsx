import { getTranslations } from '@/lib/i18n/server';
import type { Metadata } from 'next';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer } from '@/lib/supabase/server';
import { isDashboardView, type DashboardView } from '@/lib/constants/dashboards';
import { FamilyDashboard } from '@/components/dashboard/family-dashboard';
import { PersonalDashboard } from '@/components/dashboard/personal-dashboard';
import { AiHomeDashboard } from '@/components/dashboard/ai-home-dashboard';
import { LinkAccountsPrompt } from '@/components/linked-accounts/link-accounts-prompt';
import { WidgetBoundary } from '@/components/ui/widget-boundary';

import { BotFirstHome } from '@/components/dashboard/bot-first-home';
import { resolveFeatureEntitlement } from '@/lib/server/feature-entitlement';
import { BOT_FIRST_ASSISTANT_ROUTE, BOT_FIRST_HOME_ENABLED, BOT_FIRST_LEGACY_VIEW, shouldShowBotFirstHome } from '@/lib/dashboard/bot-first-home';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('dashboard.home') };
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const ctx = await requireUserContext();
  const { view: viewParam } = await searchParams;

  // ?view=personal or ?view=family shows the legacy dashboards.
  // Default (no view param) → new AI-first home.
  if (isDashboardView(viewParam)) {
    return viewParam === 'family' ? <FamilyDashboard ctx={ctx} /> : <PersonalDashboard ctx={ctx} />;
  }

  if (viewParam === BOT_FIRST_LEGACY_VIEW) return <AiHomeDashboard ctx={ctx} />;

  // Check saved preference — if it's explicitly set to family, show family dashboard.
  const supabase = await createServer();
  const { data: prefs, error: prefsError } = await supabase
    .from('user_preferences')
    .select('default_dashboard')
    .eq('user_id', ctx.user.id)
    .maybeSingle();
  // A preference read that fails is not a dashboard that failed. This lookup
  // only answers "did they pin the family view?", and the honest answer when
  // the row cannot be read is "we don't know" — which is the same as "no", and
  // lands them on the default home. Returning an error page here meant an
  // unreachable user_preferences table (or one flaky read against a database
  // reporting CONNECT_TIMEOUT) cost the user their entire dashboard over a
  // setting most of them never touched.
  if (prefsError) {
    console.warn('[dashboard-home] preference read failed — defaulting to AI home', prefsError.message);
  }

  const savedView: DashboardView | null = isDashboardView(prefs?.default_dashboard) ? (prefs!.default_dashboard as DashboardView) : null;
  if (savedView === 'family') return <FamilyDashboard ctx={ctx} />;

  // Rendering an interactive home requires entitlement even for an admin
  // who can view the standalone assistant through its existing preview route.
  if (await shouldShowBotFirstHome({
    enabled: BOT_FIRST_HOME_ENABLED,
    requestedView: viewParam,
    role: ctx.active.role,
    preferenceKnown: !prefsError,
    checkAssistantAccess: async () =>
      (await resolveFeatureEntitlement(supabase, ctx.active.familyId, BOT_FIRST_ASSISTANT_ROUTE)).allowed,
  })) return <BotFirstHome legacyBase="/dashboard" />;

  // Default and fallback: unchanged AI-first overview, with the one-tap
  // calendar and email linking card above it until something is linked.
  return (
    <>
      {ctx.active.role !== 'guest' && (
        <div className="mx-auto w-full max-w-6xl px-4 pt-4 sm:px-6">
          <WidgetBoundary label="link-accounts"><LinkAccountsPrompt userId={ctx.user.id} familyId={ctx.active.familyId} email={ctx.user.email} /></WidgetBoundary>
        </div>
      )}
      <AiHomeDashboard ctx={ctx} />
    </>
  );
}
