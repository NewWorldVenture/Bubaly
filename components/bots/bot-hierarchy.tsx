import Link from 'next/link';
import { Bot, GitBranch, ShieldCheck, UserRound } from 'lucide-react';
import { AGENTS } from '@/lib/agents/roster';
import { toolDomainLabel } from '@/lib/ai/tool-domains';

export function BotHierarchy({ t }: { t: (key: string) => string }) {
  const specialists = AGENTS.filter(({ id }) => id !== 'chief_of_staff');
  return (
    <>
      <section aria-labelledby="family-structure" className="rounded-2xl border border-border bg-surface p-4 sm:p-6">
        <h2 id="family-structure" className="text-lg font-semibold">{t('botCatalog.hierarchy')}</h2>
        <ol className="mt-4 space-y-3">
          <li className="flex items-center gap-2 text-sm font-medium">
            <ShieldCheck aria-hidden="true" className="h-5 w-5 shrink-0 text-brand-text" /> {t('botCatalog.administrator')}
          </li>
          <li className="ml-2 space-y-3 border-l border-border pl-4 sm:pl-6">
            <details className="rounded-xl border border-brand/40 bg-brand/10 p-3">
              <summary className="focus-ring cursor-pointer rounded text-sm font-semibold">
                {toolDomainLabel('chief_of_staff', t)}
              </summary>
              <p className="mt-2 text-sm text-muted">{t('botCatalog.chiefDetail')}</p>
            </details>
            <h3 className="flex items-center gap-2 text-sm font-medium text-muted">
              <GitBranch aria-hidden="true" className="h-4 w-4 shrink-0" /> {t('botCatalog.reports')}
            </h3>
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {specialists.map(({ id }) => (
                <li key={id} className="min-w-0">
                  <details className="h-full rounded-xl border border-border p-3">
                    <summary className="focus-ring cursor-pointer rounded text-sm font-semibold">
                      {toolDomainLabel(id, t)}
                    </summary>
                    <p className="mt-2 text-sm text-muted">{t('botCatalog.specialistDetail')}</p>
                  </details>
                </li>
              ))}
            </ul>
          </li>
        </ol>
      </section>

      <section aria-labelledby="personal-bots" className="rounded-2xl border border-border bg-surface p-4 sm:p-6">
        <h2 id="personal-bots" className="flex items-center gap-2 text-lg font-semibold">
          <UserRound aria-hidden="true" className="h-5 w-5 shrink-0 text-brand-text" /> {t('botCatalog.personal')}
        </h2>
        <p className="mt-2 text-sm text-muted">{t('botCatalog.privacy')}</p>
      </section>
    </>
  );
}


type CatalogHref = '/admin/ai-activity' | '/dashboard/agents';

export function BotCatalogLink({ href, t }: { href: CatalogHref; t: (key: string) => string }) {
  return (
    <Link href={`${href}?view=bots`} className="focus-ring inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-brand-text hover:underline">
      {t('botCatalog.title')}
    </Link>
  );
}

export function BotCatalog({ backHref, t }: { backHref: CatalogHref; t: (key: string) => string }) {
  return (
    <div className="module-page mx-auto max-w-5xl space-y-6">
      <header>
        <Link href={backHref} className="focus-ring inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-brand-text hover:underline">
          {t('botCatalog.back')}
        </Link>
        <h1 className="flex min-w-0 items-center gap-2 text-2xl font-bold tracking-tight sm:text-3xl">
          <Bot aria-hidden="true" className="h-6 w-6 shrink-0 text-brand-text" /> {t('botCatalog.title')}
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">{t('botCatalog.notice')}</p>
      </header>
      <BotHierarchy t={t} />
    </div>
  );
}
