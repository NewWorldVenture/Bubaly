import type { Metadata } from 'next';
import { Bot, GitBranch, ShieldCheck, UserRound } from 'lucide-react';
import { requireSuperAdminPage } from '@/lib/auth/super-admin-page';
import { AGENTS } from '@/lib/agents/roster';
import { toolDomainLabel } from '@/lib/ai/tool-domains';
import { getTranslations } from '@/lib/i18n/server';

export const metadata: Metadata = { title: 'Admin · Bubaly Bots', robots: { index: false } };
export const dynamic = 'force-dynamic';

export default async function AdminBubalyBotsPage() {
  await requireSuperAdminPage();
  const t = await getTranslations();
  const specialists = AGENTS.filter(({ id }) => id !== 'chief_of_staff');

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight sm:text-3xl">
          <Bot aria-hidden="true" className="h-6 w-6 shrink-0 text-brand-text" /> Bubaly Bots
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Explore the blueprint for a family’s bot team. This is a role catalog, not an inventory of live bots.
          Editing and recreation are unavailable until the runtime is connected.
        </p>
      </header>

      <section aria-labelledby="family-structure" className="rounded-2xl border border-border bg-surface p-4 sm:p-6">
        <h2 id="family-structure" className="text-lg font-semibold">Family bot hierarchy</h2>
        <ol className="mt-4 space-y-3">
          <li className="flex items-center gap-2 text-sm font-medium">
            <ShieldCheck aria-hidden="true" className="h-5 w-5 shrink-0 text-brand-text" /> Family Administrator
          </li>
          <li className="ml-2 space-y-3 border-l border-border pl-4 sm:pl-6">
            <details className="rounded-xl border border-brand/40 bg-brand/10 p-3">
              <summary className="focus-ring cursor-pointer rounded text-sm font-semibold">
                {toolDomainLabel('chief_of_staff', t)}
              </summary>
              <p className="mt-2 text-sm text-muted">Coordinates household role bots and returns one result to the family.</p>
            </details>
            <h3 className="flex items-center gap-2 text-sm font-medium text-muted">
              <GitBranch aria-hidden="true" className="h-4 w-4 shrink-0" /> Reports to Chief of Staff
            </h3>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {specialists.map(({ id, role }) => (
                <li key={id} className="min-w-0">
                  <details className="h-full rounded-xl border border-border p-3">
                    <summary className="focus-ring cursor-pointer rounded text-sm font-semibold">
                      {toolDomainLabel(id, t)}
                    </summary>
                    <p className="mt-2 text-sm text-muted">{role}</p>
                  </details>
                </li>
              ))}
            </ul>
          </li>
        </ol>
      </section>

      <section aria-labelledby="personal-bots" className="rounded-2xl border border-border bg-surface p-4 sm:p-6">
        <h2 id="personal-bots" className="flex items-center gap-2 text-lg font-semibold">
          <UserRound aria-hidden="true" className="h-5 w-5 shrink-0 text-brand-text" /> Personal bots
        </h2>
        <p className="mt-2 text-sm text-muted">Each account’s personal bot is separate from the family reporting line. Private conversations do not appear here.</p>
      </section>
    </div>
  );
}
