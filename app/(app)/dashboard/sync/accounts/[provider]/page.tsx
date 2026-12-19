import type { Metadata } from 'next';
import Link from 'next/link';
import { CheckCircle2, XCircle, ArrowLeft, ExternalLink } from 'lucide-react';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer } from '@/lib/supabase/server';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ErrorState } from '@/components/ui/states';
import {
  CAPABILITIES, PROVIDER_LABELS, type SyncProvider, type SyncItemKind,
} from '@/lib/sync/capabilities';
import { GoogleControls } from '@/components/sync/google-controls';
import { ProviderControls } from '@/components/sync/provider-controls';
import { isProviderConfigured, getAdapter } from '@/lib/sync/registry';
import type { SyncProviderEnum } from '@/lib/database.types';
import { getTranslations } from '@/lib/i18n/server';
import { getFormat } from '@/lib/utils/format-server';
import { AppNotFound } from '@/components/app/app-not-found';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('pageTitle.syncProvider') };
}
export const dynamic = 'force-dynamic';

const VALID: SyncProvider[] = ['google', 'microsoft', 'apple'];
const KINDS: { key: SyncItemKind; label: string }[] = [
  { key: 'calendar', label: 'Calendars' },
  { key: 'reminder', label: 'Reminders' },
  { key: 'note', label: 'Notes' },
];

// Honest, provider-specific setup guidance. No fabricated "click to connect" for
// flows that require credentials/registration we don't yet have wired.
const SETUP: Record<SyncProvider, { steps: string[]; connectHref?: string; docsHref: string; authKind: string }> = {
  google: {
    authKind: 'OAuth 2.0 (offline)',
    connectHref: '/api/sync/google/auth',
    docsHref: 'https://developers.google.com/calendar',
    steps: [
      'Click Connect Google to grant Calendar + Tasks access (offline, two-way).',
      'Your primary Google calendar and default Tasks list sync both directions.',
      'Use “Sync now” to run a sync; conflicts surface for manual review.',
      'Notes: Google Keep has no public API — notes stay internal or export to a Google Doc.',
    ],
  },
  microsoft: {
    authKind: 'OAuth 2.0 (Microsoft Graph)',
    connectHref: '/api/sync/microsoft/auth',
    docsHref: 'https://learn.microsoft.com/graph/api/resources/calendar',
    steps: [
      'Click Connect Microsoft to grant Outlook Calendar + Microsoft To Do access (offline, two-way).',
      'Your default Outlook calendar and To Do list sync both directions, with delta queries.',
      'Use “Sync now” to run a sync; a scheduled background sync also runs every few hours.',
      'Notes: OneNote sync stays internal for now.',
    ],
  },
  apple: {
    authKind: 'CalDAV (app-specific password)',
    docsHref: 'https://support.apple.com/en-us/HT204397',
    steps: [
      'Create an app-specific password at appleid.apple.com → Sign-In and Security.',
      'Enter it here to enable CalDAV sync for Apple Calendar.',
      'You can also publish a public ICS feed that Apple Calendar subscribes to.',
      'Apple Notes has no public API — notes stay internal to bubaly.',
    ],
  },
  amazon: {
    authKind: 'ICS feed + Alexa account linking',
    docsHref: 'https://developer.amazon.com/docs/alexa/account-linking/account-linking-concepts.html',
    steps: [
      'Publish a bubaly calendar as an ICS feed and add it as an Alexa calendar (one-way to Alexa).',
      'There is no public API to read an Amazon calendar back into bubaly.',
      'Alexa reminder writes require a custom Alexa Skill with account linking (not yet enabled).',
    ],
  },
  internal: { authKind: 'native', docsHref: '#', steps: [] },
};

// `text` is this page's untranslated debt, counted by
// tests/i18n-ungated-surface-ratchet; new copy is worded from the catalogue
// through `key` instead of adding to it.
const STATUS_MSG: Record<string, { tone: 'success' | 'danger' } & ({ text: string } | { key: string })> = {
  'connected=1': { tone: 'success', text: 'Account connected. Run “Sync now” to pull and push your data.' },
  'disconnected=1': { tone: 'success', text: 'Account disconnected and access revoked.' },
  // Disconnected, but the grant at the provider was NOT withdrawn — no adapter,
  // no refresh token to present, or the revoke call failed. Deleting our row
  // does not withdraw a grant the provider still holds, and the member who just
  // asked to disconnect is precisely the one who needs to know that.
  'disconnected=kept': { tone: 'success', text: 'Account disconnected. We could not withdraw its access at the provider, so revoke it there too if you want the grant removed.' },
  'error=not_configured': { tone: 'danger', text: 'This provider’s OAuth is not configured on the server (missing client credentials).' },
  'error=no_encryption_key': { tone: 'danger', text: 'SYNC_TOKEN_KEY is not set, so tokens cannot be stored securely. Connection blocked.' },
  'error=state_mismatch': { tone: 'danger', text: 'Security check failed (state mismatch). Please try connecting again.' },
  'error=denied': { tone: 'danger', text: 'Authorization was cancelled or denied.' },
  'error=connect_failed': { tone: 'danger', text: 'Could not complete the connection. Please try again.' },
  'error=connected_elsewhere': { tone: 'danger', key: 'sync.accountConnectedInAnotherFamily' },
  'error=already_linked': { tone: 'danger', key: 'linkedAccounts.error.alreadyLinked' },
  // The disconnect route reports this when the account row could not be
  // deleted. It must not fall through to 'disconnected=1' above: that line
  // tells the member their access was revoked, and here it was not.
  'error=disconnect_failed': { tone: 'danger', text: 'Could not disconnect the account, so its access has NOT been revoked. Please try again.' },
};

export default async function SyncProviderPage({
  params, searchParams,
}: {
  params: Promise<{ provider: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const t = await getTranslations();
  const { provider: raw } = await params;
  const sp = await searchParams;
  const provider = raw as SyncProvider;
  if (!VALID.includes(provider)) return <AppNotFound backHref="/dashboard/sync" />;

  const statusKey = Object.keys(STATUS_MSG).find((k) => {
    const [key, val] = k.split('=');
    return sp[key] === val;
  });
  const banner = statusKey ? STATUS_MSG[statusKey] : null;

  const ctx = await requireUserContext();
  // "Last synced" is rendered in the FAMILY's zone and locale; a bare
  // `toLocaleString()` on the server was the host's zone in the host's locale.
  const { fmtDate } = await getFormat(ctx.active.family.timezone || 'UTC');
  const supabase = await createServer();
  // The VIEWER's accounts. This had no user_id filter, and sync_accounts is
  // readable family-wide, so a spouse's Google connection showed here as
  // "Connected" — with a Sync now that then answered "not connected" — and two
  // connected members made maybeSingle fail the page. One person may also hold
  // two accounts of a provider (personal and work); all of them are theirs.
  const { data: accounts, error } = await supabase
    .from('sync_accounts')
    .select('id, display_name, external_id, sync_status, last_synced_at')
    .eq('family_id', ctx.active.familyId)
    .eq('provider', provider)
    .eq('user_id', ctx.user.id)
    .order('last_synced_at', { ascending: false, nullsFirst: false });
  const account = accounts?.[0] ?? null;

  if (error) {
    console.error('[sync-provider] provider account read failed', error);
    return (
      <div className="module-page">
        <Link href="/dashboard/sync/accounts" className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
          <ArrowLeft className="h-4 w-4" /> {t('dashboardSyncAccounts.allAccounts')}
        </Link>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{PROVIDER_LABELS[provider]}</h1>
        <ErrorState message={t('accounts.couldNotLoadThisProvider')} />
        <a href={`/dashboard/sync/accounts/${provider}`} className="text-sm font-medium text-brand-text underline">{t('dashboardSyncAccounts.refreshProviderAccount')}</a>
      </div>
    );
  }

  const setup = SETUP[provider];
  const caps = CAPABILITIES[provider];

  return (
    <div className="module-page">
      <Link href="/dashboard/sync/accounts" className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
        <ArrowLeft className="h-4 w-4" /> {t('dashboardSyncAccounts.allAccounts')}
      </Link>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{PROVIDER_LABELS[provider]}</h1>
          <p className="mt-1 text-sm text-muted">Auth: {setup.authKind}</p>
        </div>
        {account ? <Badge tone="success">{t('dashboardSyncAccounts.connected')} {account.sync_status}</Badge> : <Badge tone="neutral">{t('dashboardSyncAccounts.notConnected')}</Badge>}
      </div>

      {banner && (
        <div className={`rounded-xl border p-3 text-sm ${banner.tone === 'success' ? 'border-success/25 bg-success/10 text-success' : 'border-danger/25 bg-danger/10 text-danger'}`}>
          {'key' in banner ? t(banner.key) : banner.text}
        </div>
      )}

      {account && getAdapter(provider as SyncProviderEnum) && (
        <Card>
          <h2 className="mb-3 text-base font-semibold">{t('dashboardSyncAccounts.sync')}</h2>
          {(accounts?.length ?? 0) > 1 && (
            <p className="mb-2 text-xs text-muted">{accounts!.map((a) => a.display_name ?? a.external_id).join(' · ')}</p>
          )}
          {account.last_synced_at && (
            <p className="mb-3 text-xs text-muted">{t('dashboardSyncAccounts.lastSynced')} {fmtDate(account.last_synced_at, 'MMM d, yyyy h:mm a')}</p>
          )}
          {provider === 'google' ? <GoogleControls /> : <ProviderControls provider={provider} />}
          <p className="mt-3 text-xs text-muted">
            {t('dashboardSyncAccounts.aBackgroundSyncAlsoRunsAutomatically')}
          </p>
        </Card>
      )}

      <Card>
        <h2 className="mb-3 text-base font-semibold">{t('dashboardSyncAccounts.capabilities')}</h2>
        <div className="space-y-2">
          {KINDS.map(({ key, label }) => {
            const c = caps[key];
            const ok = c.read || c.write;
            return (
              <div key={key} className="flex items-start gap-3 rounded-xl border border-border bg-surface/40 p-3">
                {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-muted" />}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium">{label}</p>
                    {c.read && c.write && <Badge tone="success">Two-way</Badge>}
                    {c.write && !c.read && <Badge tone="accent">{t('accounts.exportOnly')}</Badge>}
                    {c.read && !c.write && <Badge tone="brand">{t('accounts.importOnly')}</Badge>}
                    {!c.read && !c.write && <Badge tone="neutral">{t('accounts.notSupported')}</Badge>}
                  </div>
                  {c.limitation && <p className="mt-0.5 text-xs text-muted">{c.limitation}</p>}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card>
        <h2 className="mb-3 text-base font-semibold">{t('dashboardSyncAccounts.setup')}</h2>
        <ol className="space-y-2">
          {setup.steps.map((step, i) => (
            <li key={i} className="flex gap-3 text-sm">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand/15 text-xs font-semibold text-brand-text">{i + 1}</span>
              <span className="text-muted">{step}</span>
            </li>
          ))}
        </ol>
        {/* Honest key-gating: only show Connect when the flow will actually work.
            The registry knows whether this provider's OAuth keys are set. */}
        {setup.connectHref && getAdapter(provider as SyncProviderEnum) && !isProviderConfigured(provider as SyncProviderEnum) && (
          <div className="mt-4 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-sm text-amber-500">
            {PROVIDER_LABELS[provider]} {t('dashboardSyncAccounts.syncIsFullyBuiltButWaiting')}
            {provider === 'google' ? ' (GOOGLE_SYNC_CLIENT_ID / SECRET)' : provider === 'microsoft' ? ' (MICROSOFT_SYNC_CLIENT_ID / SECRET)' : ''}{t('dashboardSyncAccounts.onceAnAdminAddsThemConnect')}
          </div>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          {setup.connectHref && (!getAdapter(provider as SyncProviderEnum) || isProviderConfigured(provider as SyncProviderEnum)) && (
            // A plain <a>, never <Link>: connectHref is a route handler that
            // mints an OAuth state, sets its cookie and redirects to the
            // provider. <Link> prefetched it whenever the button was on screen,
            // so merely opening this page overwrote the state and cleared the
            // calendar-onboarding continuation, and a click went through an
            // RSC fetch that fails cross-origin before falling back.
            <a href={setup.connectHref} className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand px-4 text-sm font-medium text-brand-fg shadow-glow transition hover:brightness-95 coarse:min-h-11">
              {t('dashboardSyncAccounts.connect')} {PROVIDER_LABELS[provider]}
            </a>
          )}
          <a href={setup.docsHref} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center gap-2 rounded-xl border border-border px-4 text-sm font-medium transition hover:bg-elevated coarse:min-h-11">
            {t('dashboardSyncAccounts.providerDocs')} <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </Card>
    </div>
  );
}
