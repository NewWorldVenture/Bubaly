import type { Metadata } from 'next';
import Link from 'next/link';
import { Plug, ChevronRight } from 'lucide-react';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer } from '@/lib/supabase/server';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ErrorState } from '@/components/ui/states';
import {
  CAPABILITIES, PROVIDER_LABELS, isSupported, type SyncProvider, type SyncItemKind,
} from '@/lib/sync/capabilities';
import { getTranslations } from '@/lib/i18n/server';
import { getFormat } from '@/lib/utils/format-server';
import type { SyncDirection } from '@/lib/database.types';
import { readLinkedMarker } from '@/lib/linked-accounts/purposes';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('pageTitle.syncAccounts') };
}
export const dynamic = 'force-dynamic';

const PROVIDERS: SyncProvider[] = ['google', 'microsoft', 'apple'];
const KINDS: SyncItemKind[] = ['calendar', 'reminder', 'note'];

export default async function SyncAccountsPage() {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  const supabase = await createServer();

  const { fmtDate } = await getFormat(ctx.active.family.timezone || 'UTC');
  const directionLabel = {
    import: t('accounts.importOnly'),
    export: t('accounts.exportOnly'),
    two_way: t('calendarSync.twoWay').replace(/^[\s–—-]+/, ''),
    manual: null,
    disabled: null,
  } satisfies Record<SyncDirection, string | null>;

  const { data: allAccounts, error } = await supabase
    .from('sync_accounts')
    .select('provider, sync_status, sync_direction, last_synced_at, metadata')
    .eq('family_id', ctx.active.familyId)
    .eq('user_id', ctx.user.id);

  // Read-only linked accounts have their own page and never sync here.
  const accounts = (allAccounts ?? []).filter((a) => !readLinkedMarker(a.metadata));

  if (error) {
    console.error('[sync-accounts] connected-account read failed', error);
    return (
      <div className="module-page">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t('dashboardSyncAccounts.connectedAccounts')}</h1>
        <ErrorState message={t('accounts.couldNotLoadYourConnected')} />
        <Link href="/dashboard/sync/accounts" className="text-sm font-medium text-brand-text underline">{t('dashboardSyncAccounts.refreshConnectedAccounts')}</Link>
      </div>
    );
  }

  return (
    <div className="module-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t('dashboardSyncAccounts.connectedAccounts')}</h1>
        <p className="mt-1 text-sm text-muted">{t('dashboardSyncAccounts.linkAProviderToStartSyncing')}</p>
      </div>

      <Card>
        <p className="font-semibold">{t('linkedAccounts.syncPageCardTitle')}</p>
        <p className="mt-0.5 text-sm text-muted">{t('linkedAccounts.syncPageCardBody')}</p>
        <Link href="/dashboard/linked-accounts" className="focus-ring mt-2 inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-medium text-brand-text hover:underline">
          {t('linkedAccounts.syncPageCardLink')} <ChevronRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2">
        {PROVIDERS.map((p) => {
          const providerAccounts = (accounts ?? []).filter((a) => a.provider === p);
          const account = providerAccounts.length === 1 ? providerAccounts[0] : null;
          const hasAccount = providerAccounts.length > 0;
          const needsAttention = providerAccounts.some((a) =>
            ['error', 'conflict', 'unsupported', 'disabled'].includes(a.sync_status)
            || a.sync_direction === 'disabled');
          const supportedKinds = KINDS.filter((k) => isSupported(p, k));
          return (
            <Card key={p}>
              <div className="flex items-start gap-3">
                <div className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand-text"><Plug className="h-5 w-5" /></div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{PROVIDER_LABELS[p]}</p>
                    {needsAttention
                      ? <Badge tone="warning">{t('inventory.needsAttention')}</Badge>
                      : <Badge tone={hasAccount ? 'brand' : 'neutral'}>{t(hasAccount ? 'accounts.connected' : 'accounts.notConnected')}</Badge>}
                  </div>
                  {account && (
                    <p className="mt-0.5 text-xs text-muted">
                      {[
                        directionLabel[account.sync_direction],
                        account.last_synced_at
                          ? `${t('dashboardSyncAccounts.lastSynced')} ${fmtDate(account.last_synced_at, 'MMM d, yyyy h:mm a')}`
                          : t('calendarSyncPanel.notSyncedYet'),
                      ].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {supportedKinds.length === 0
                      ? <span className="text-xs text-muted">{t('accounts.noSupportedItemTypes')}</span>
                      : supportedKinds.map((k) => (
                          <Badge key={k} tone="brand" title={CAPABILITIES[p][k].limitation}>{k}</Badge>
                        ))}
                  </div>
                </div>
              </div>
              <Link href={`/dashboard/sync/accounts/${p}`} className="focus-ring mt-2 inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-medium text-brand-text hover:underline">
                {hasAccount ? t('calendar.manage') : t('dashboardSyncAccounts.setup')} <ChevronRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
