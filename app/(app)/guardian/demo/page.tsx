import type { Metadata } from 'next';
import { requireUserContext } from '@/lib/supabase/auth';
import { refuseGuest } from '@/lib/auth/guest-scope';
import { ScreeningDemo } from '@/components/guardian/screening-demo';
import { DEMO_FAMILY, runDemoScenarios } from '@/lib/guardian/demo-scenarios';
import { FlaskConical, ArrowLeft } from 'lucide-react';
import { getLocaleContext } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/translate';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getLocaleContext();
  return { title: `${translate(messages, 'guardianDemo.title')} · ${translate(messages, 'navLabel.aiCallGuardian')}` };
}
export const dynamic = 'force-dynamic';

// The screening demo: scripted calls, texts and emails for an invented family,
// run through the real handoff rules and the real scam check. It reads and
// writes nothing — no family data, no telephony — so the only server work is
// the sign-in check every Guardian page makes.
export default async function GuardianDemoPage() {
  const ctx = await requireUserContext(); refuseGuest(ctx, '/guardian/demo');
  const { locale, messages } = await getLocaleContext();
  const t = (key: string, params?: Record<string, string | number>) => translate(messages, key, params);
  const runs = runDemoScenarios({ t, locale: locale.code });

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-6">
      <div className="flex items-center gap-3">
        <a href="/guardian" aria-label={t('guardian.aiCallGuardian')} className="rounded-lg p-1.5 text-muted hover:bg-surface transition">
          <ArrowLeft className="h-5 w-5" />
        </a>
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-purple-500/15">
          <FlaskConical className="h-5 w-5 text-purple-400" />
        </div>
        <div>
          <h1 className="text-xl font-bold leading-tight">{t('guardianDemo.title')}</h1>
          <p className="text-sm text-muted">{t('guardianDemo.subtitle')}</p>
        </div>
      </div>

      <ScreeningDemo runs={runs} family={DEMO_FAMILY} t={t} />
    </div>
  );
}
