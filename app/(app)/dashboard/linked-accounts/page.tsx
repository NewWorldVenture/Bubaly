import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarDays, Mail, ShieldCheck } from 'lucide-react';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServiceClient } from '@/lib/supabase/server';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { SubmitButton } from '@/components/ui/submit-button';
import { ErrorState } from '@/components/ui/states';
import { getLocaleContext, getTranslations } from '@/lib/i18n/server';
import { getAdapter } from '@/lib/sync/registry';
import { googleLinkEmailClient } from '@/lib/sync/providers/google';
import { LINK_PROVIDERS, type LinkProvider } from '@/lib/linked-accounts/purposes';
import { listLinkedAccounts, readOwnCalendar, readOwnRecentMail, type LinkedAccount } from '@/lib/linked-accounts/read';
import { setAccountKindAction, unlinkAccountAction } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('linkedAccounts.title') };
}
export const dynamic = 'force-dynamic';

const PROVIDER_NAME: Record<LinkProvider, string> = { google: 'Google', microsoft: 'Microsoft' };

const NOTICE: Record<string, { tone: 'success' | 'danger' | 'warning'; key: string }> = {
  'linked=google': { tone: 'success', key: 'linkedAccounts.notice.linked' },
  'linked=microsoft': { tone: 'success', key: 'linkedAccounts.notice.linked' },
  'partial=1': { tone: 'warning', key: 'linkedAccounts.notice.partial' },
  'unlinked=google': { tone: 'success', key: 'linkedAccounts.notice.unlinked' },
  'unlinked=microsoft': { tone: 'success', key: 'linkedAccounts.notice.unlinked' },
  'relabelled=1': { tone: 'success', key: 'linkedAccounts.notice.relabelled' },
  'error=nothing_chosen': { tone: 'warning', key: 'linkedAccounts.error.nothingChosen' },
  'error=not_configured': { tone: 'warning', key: 'linkedAccounts.error.notConfigured' },
  'error=unavailable': { tone: 'danger', key: 'linkedAccounts.error.unavailable' },
  'error=expired': { tone: 'warning', key: 'linkedAccounts.error.expired' },
  'error=cancelled': { tone: 'warning', key: 'linkedAccounts.error.cancelled' },
  'hint=test_group': { tone: 'warning', key: 'linkedAccounts.notice.testGroupHint' },
  'error=needs_admin': { tone: 'warning', key: 'linkedAccounts.error.needsAdmin' },
  'error=no_permission': { tone: 'warning', key: 'linkedAccounts.error.noPermission' },
  'error=already_synced': { tone: 'warning', key: 'linkedAccounts.error.alreadySynced' },
  'error=connected_elsewhere': { tone: 'danger', key: 'sync.accountConnectedInAnotherFamily' },
  'error=failed': { tone: 'danger', key: 'linkedAccounts.error.failed' },
  'error=unlink_failed': { tone: 'danger', key: 'linkedAccounts.error.unlinkFailed' },
  'error=update_failed': { tone: 'danger', key: 'linkedAccounts.error.updateFailed' },
  'error=not_found': { tone: 'danger', key: 'linkedAccounts.error.notFound' },
};

const TONE_CLASS = {
  success: 'border-success/30 bg-success/10',
  warning: 'border-warning/30 bg-warning/10',
  danger: 'border-danger/30 bg-danger/10',
} as const;

/** A day in the reader's locale; the renewal date only needs the day. */
function formatDay(iso: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function checkLinks(owner: { userId: string; familyId: string }, accounts: LinkedAccount[]) {
  const now = new Date();
  const week = new Date(now.getTime() + 7 * 24 * 3600 * 1000);
  const admin = createServiceClient();
  const [calendar, mail] = await Promise.all([
    accounts.some((a) => a.purposes.includes('calendar'))
      ? readOwnCalendar(admin, owner, { from: now, to: week }).catch(() => null) : Promise.resolve(undefined),
    accounts.some((a) => a.purposes.includes('email'))
      ? readOwnRecentMail(admin, owner, { sinceHours: 24, max: 50 }).catch(() => null) : Promise.resolve(undefined),
  ]);
  const reconnect = new Set<string>();
  for (const result of [calendar, mail]) for (const f of result?.failures ?? []) reconnect.add(f.accountEmail);
  return { calendar, mail, reconnect: [...reconnect] };
}

export default async function LinkedAccountsPage({ searchParams }: { searchParams: SearchParams }) {
  const t = await getTranslations();
  const { locale } = await getLocaleContext();
  const ctx = await requireUserContext();
  const params = await searchParams;
  const owner = { userId: ctx.user.id, familyId: ctx.active.familyId };

  let accounts: LinkedAccount[];
  try {
    accounts = await listLinkedAccounts(createServiceClient(), owner);
  } catch {
    console.error('[linked-accounts] list failed');
    return (
      <div className="module-page">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t('linkedAccounts.title')}</h1>
        <ErrorState message={t('linkedAccounts.error.couldNotLoad')} />
      </div>
    );
  }

  const notices = Object.entries(params)
    .map(([k, v]) => NOTICE[`${k}=${Array.isArray(v) ? v[0] : v}`])
    .filter((n): n is NonNullable<typeof n> => !!n);
  if (params.unlinked === 'microsoft' || (params.unlinked === 'google' && params.revoked === '0')) {
    notices.push({ tone: 'warning', key: params.unlinked === 'microsoft' ? 'linkedAccounts.notice.removeMicrosoftConsent' : 'linkedAccounts.notice.removeGoogleAccess' });
  }

  const shouldCheck = accounts.length > 0 && (params.check === '1' || typeof params.linked === 'string');
  const check = shouldCheck ? await checkLinks(owner, accounts) : null;
  const configured = Object.fromEntries(LINK_PROVIDERS.map((p) => [p, !!getAdapter(p)?.isConfigured()])) as Record<LinkProvider, boolean>;
  const googleEmailTestGroup = !!googleLinkEmailClient();

  return (
    <div className="module-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t('linkedAccounts.title')}</h1>
        <p className="mt-1 text-sm text-muted">{t('linkedAccounts.intro')}</p>
      </div>

      {notices.map((n) => (
        <p key={n.key} role="status" className={`rounded-lg border px-3 py-2 text-sm ${TONE_CLASS[n.tone]}`}>{t(n.key)}</p>
      ))}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {LINK_PROVIDERS.map((p) => (
          <Card key={p}>
            <form action={`/api/linked-accounts/${p}/start`} method="get" className="space-y-3">
              <p className="font-semibold">{t(p === 'google' ? 'linkedAccounts.linkGoogle' : 'linkedAccounts.linkMicrosoft')}</p>
              <p className="text-xs text-muted">{t(p === 'google' ? 'linkedAccounts.googleHint' : 'linkedAccounts.microsoftHint')}</p>
              <fieldset className="space-y-2" disabled={!configured[p]}>
                <legend className="sr-only">{t('linkedAccounts.whatToShare')}</legend>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" name="calendar" value="1" defaultChecked className="h-4 w-4" />
                  <CalendarDays aria-hidden="true" className="h-4 w-4 text-muted" /> {t('linkedAccounts.purpose.calendar')}
                </label>
                {p === 'google' && !googleEmailTestGroup
                  ? <p className="flex min-h-11 items-center gap-2 text-sm text-muted">
                      <Mail aria-hidden="true" className="h-4 w-4" /> {t('linkedAccounts.gmailNotOpenYet')}
                    </p>
                  : <label className="flex min-h-11 items-center gap-2 text-sm">
                      <input type="checkbox" name="email" value="1" defaultChecked className="h-4 w-4" />
                      <Mail aria-hidden="true" className="h-4 w-4 text-muted" /> {t('linkedAccounts.purpose.email')}
                    </label>}
              </fieldset>
              {p === 'google' && googleEmailTestGroup && configured[p] && (
                <p className="text-xs text-muted">{t('linkedAccounts.googleEmailTestGroup')}</p>
              )}
              {configured[p]
                ? <SubmitButton className="focus-ring inline-flex min-h-11 items-center rounded-md bg-brand px-4 text-sm font-semibold text-white" pendingLabel={t('linkedAccounts.opening')}>
                    {t('linkedAccounts.continueWith', { provider: PROVIDER_NAME[p] })}
                  </SubmitButton>
                : <p className="text-sm text-muted">{t('linkedAccounts.notSetUpYet')}</p>}
            </form>
          </Card>
        ))}
      </div>

      <section className="space-y-3" aria-labelledby="linked-list">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="linked-list" className="text-lg font-semibold">{t('linkedAccounts.yourAccounts')}</h2>
          {accounts.length > 0 && (
            <Link href="/dashboard/linked-accounts?check=1" className="focus-ring inline-flex min-h-11 items-center text-sm font-medium text-brand-text hover:underline">
              {t('linkedAccounts.checkItWorks')}
            </Link>
          )}
        </div>

        {check && (
          <Card>
            <ul className="space-y-1 text-sm">
              {check.calendar !== undefined && (
                <li>{check.calendar ? t('linkedAccounts.check.calendar', { count: check.calendar.items.length }) : t('linkedAccounts.check.calendarFailed')}</li>
              )}
              {check.mail !== undefined && (
                <li>{check.mail ? t('linkedAccounts.check.mail', { count: check.mail.items.length }) : t('linkedAccounts.check.mailFailed')}</li>
              )}
              {check.reconnect.map((email) => (
                <li key={email} className="text-warning">{t('linkedAccounts.check.reconnect', { email })}</li>
              ))}
            </ul>
          </Card>
        )}

        {accounts.length === 0
          ? <p className="text-sm text-muted">{t('linkedAccounts.none')}</p>
          : accounts.map((a) => (
              <Card key={a.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="break-all font-semibold">{a.email}</p>
                      <Badge tone="neutral">{PROVIDER_NAME[a.provider]}</Badge>
                      <Badge tone={a.kind === 'work' ? 'accent' : 'brand'}>{t(a.kind === 'work' ? 'linkedAccounts.kind.work' : 'linkedAccounts.kind.personal')}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {a.purposes.map((p) => t(p === 'calendar' ? 'linkedAccounts.purpose.calendar' : 'linkedAccounts.purpose.email')).join(' · ')}
                    </p>
                    {a.renewBy && (
                      <p className={`mt-1 text-xs ${Date.parse(a.renewBy) < Date.now() ? 'text-warning' : 'text-muted'}`}>
                        {t(Date.parse(a.renewBy) < Date.now() ? 'linkedAccounts.renewNeeded' : 'linkedAccounts.renewBy', { date: formatDay(a.renewBy, locale.code) })}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {a.renewBy && (
                      <form action={`/api/linked-accounts/${a.provider}/start`} method="get">
                        {a.purposes.map((p) => <input key={p} type="hidden" name={p} value="1" />)}
                        <SubmitButton className="focus-ring inline-flex min-h-11 items-center rounded-md border border-border px-3 text-sm" pendingLabel={t('linkedAccounts.opening')}>
                          {t('linkedAccounts.renew')}
                        </SubmitButton>
                      </form>
                    )}
                    <form action={setAccountKindAction}>
                      <input type="hidden" name="accountId" value={a.id} />
                      <input type="hidden" name="kind" value={a.kind === 'work' ? 'personal' : 'work'} />
                      <SubmitButton className="focus-ring inline-flex min-h-11 items-center rounded-md border border-border px-3 text-sm">
                        {t(a.kind === 'work' ? 'linkedAccounts.markPersonal' : 'linkedAccounts.markWork')}
                      </SubmitButton>
                    </form>
                    <form action={unlinkAccountAction}>
                      <input type="hidden" name="accountId" value={a.id} />
                      <SubmitButton className="focus-ring inline-flex min-h-11 items-center rounded-md border border-danger/40 px-3 text-sm text-danger" pendingLabel={t('linkedAccounts.unlinking')}>
                        {t('linkedAccounts.unlink')}
                      </SubmitButton>
                    </form>
                  </div>
                </div>
              </Card>
            ))}
      </section>

      <Card>
        <div className="flex gap-3">
          <ShieldCheck aria-hidden="true" className="h-5 w-5 shrink-0 text-success" />
          <div className="space-y-1 text-sm">
            <p>{t('linkedAccounts.privacy')}</p>
            <p className="text-muted">{t('linkedAccounts.workHelp')}</p>
          </div>
        </div>
      </Card>
    </div>
  );
}
