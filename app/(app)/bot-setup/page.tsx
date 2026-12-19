import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from '@/lib/i18n/server';
import { titleWithoutDoubledBrand } from '@/lib/marketing/seo';
import { safeInternalRedirect } from '@/lib/auth/redirect';
import { ErrorState } from '@/components/ui/states';
import { BotEditorScreen } from '@/components/member-bots/bot-editor';
import { getMyBotAction } from '@/app/(app)/family/bot-actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  // "Set up your Bubaly" ends in the brand the template would add again.
  return { title: titleWithoutDoubledBrand(t('memberBots.setup.metaTitle')) };
}
export const dynamic = 'force-dynamic';

// The signed-in member's own first-time setup of their bot. Every member has
// one from the moment they join (the database makes it); this is where they
// name it and make it theirs. It stands on its own, without the app's sidebar,
// like the rest of a first visit: there is one thing to do here.
//
// getMyBotAction signs the visitor in first (requireUserContext), so a link to
// this page is safe to send to anyone in the family.
export default async function BotSetupPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const t = await getTranslations();
  const { next } = await searchParams;
  // From the address bar, so held to the sign-in redirect's rule.
  const nextHref = safeInternalRedirect(typeof next === 'string' ? next : null, '/dashboard');
  const res = await getMyBotAction();

  return (
    <main id="main-content" className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 px-4 py-10">
      <header className="space-y-2 text-center">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t('memberBots.setup.heading')}</h1>
        <p className="text-sm text-muted sm:text-base">{t('memberBots.setup.intro')}</p>
      </header>
      {!res.ok ? (
        <div className="space-y-4 text-center">
          <ErrorState message={t('memberBots.couldNotLoad')} />
          <Link href="/dashboard" className="text-sm font-semibold text-brand-text hover:underline">{t('memberBots.setup.goHome')}</Link>
        </div>
      ) : res.needsSetup ? (
        <BotEditorScreen initial={res.view} mode="setup" next={nextHref} />
      ) : (
        <>
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-surface/40 p-4 text-center sm:flex-row sm:justify-between sm:text-left">
            <p className="text-sm font-medium">{t('memberBots.setup.allSet')}</p>
            <Link href={nextHref} className="shrink-0 text-sm font-semibold text-brand-text hover:underline">{t('memberBots.continue')}</Link>
          </div>
          <BotEditorScreen initial={res.view} mode="edit" next={nextHref} />
        </>
      )}
    </main>
  );
}
