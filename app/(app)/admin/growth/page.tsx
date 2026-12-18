import type { Metadata } from 'next';
import type { SupabaseClient } from '@supabase/supabase-js';
import { BellRing, KeyRound } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ServiceCard, type ServiceCardProps } from '@/components/admin/service-growth/service-card';
import { RefreshUsageButton } from '@/components/admin/service-growth/refresh-button';
import { createServiceClient } from '@/lib/supabase/server';
import { getTranslations } from '@/lib/i18n/server';
import { getFormat } from '@/lib/utils/format-server';
import { SERVICES } from '@/lib/admin/service-capacity/catalog';
import { loadCapacity } from '@/lib/admin/service-capacity/collect';
import { worstLevel, levelRank } from '@/lib/admin/service-capacity/forecast';
import { fmtUsd } from '@/lib/admin/service-capacity/format';
import { noteText, planName, priceText, valueText, type T } from '@/lib/admin/service-capacity/present';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('serviceGrowth.title'), robots: { index: false } };
}
export const dynamic = 'force-dynamic';

const TIME_ZONE = 'America/New_York';

/**
 * Admin → Services & Growth. Every outside service Bubaly runs on, how close
 * each is to its limit, and one button per service to upgrade it. The admin
 * layout already admits super admins only; the actions check again.
 */
export default async function AdminGrowthPage() {
  const t = (await getTranslations()) as T;
  const fmt = await getFormat(TIME_ZONE);
  const admin = createServiceClient() as unknown as SupabaseClient;
  const capacity = await loadCapacity(admin, { live: true, store: 'if_stale', offers: true });

  const cards: ServiceCardProps[] = SERVICES.map((service) => {
    const plan = capacity.plans[service.id] ?? service.defaultPlan;
    const source = capacity.planSources[service.id];
    const views = capacity.views.filter((v) => v.serviceId === service.id);
    const step = service.upgrade.next[plan] ?? null;
    const compute = capacity.computeOffers[service.id] ?? null;
    return {
      serviceId: service.id,
      name: service.name,
      role: t(service.roleKey),
      planLabel: t('serviceGrowth.planIs', { plan: planName(t, plan) }),
      planNote: source === 'live'
        ? t('serviceGrowth.planFromProvider', { service: service.name })
        : source === 'owner' ? t('serviceGrowth.planFromOwner') : null,
      level: worstLevel(views.map((v) => v.assessment?.level ?? 'ok')),
      metrics: views.map((v) => ({
        id: v.metricId,
        label: t(v.labelKey),
        value: valueText(t, fmt, v),
        fraction: v.assessment?.fraction ?? null,
        level: v.assessment?.level ?? 'ok',
        note: noteText(t, fmt, v, service, capacity.storageReady),
      })),
      upgrade: step ? {
        url: service.upgrade.url,
        toPlan: step.toPlan,
        toPlanLabel: t(step.toPlanKey),
        price: priceText(t, step),
        gain: t(step.gainKey),
      } : null,
      compute: compute ? {
        currentName: compute.currentName,
        nextId: compute.nextId,
        nextName: compute.nextName,
        nextMonthlyUsd: compute.nextMonthlyUsd,
        price: compute.nextMonthlyUsd !== null
          ? t('serviceGrowth.priceMonthly', { price: fmtUsd(compute.nextMonthlyUsd) })
          : t('serviceGrowth.priceByUse'),
      } : null,
      canMark: capacity.storageReady,
      billingUrl: service.upgrade.url,
    };
  });

  // The services that need the owner first, then the rest in catalog order.
  const ordered = [...cards].sort((a, b) => levelRank(b.level) - levelRank(a.level));
  const needYou = cards.filter((c) => c.level !== 'ok').length;

  const envVars = [...new Set(SERVICES.flatMap((s) => s.envVars))];
  const envRows = envVars.map((name) => ({ name, set: !!(process.env[name] ?? '').trim() }));

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-12">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">{t('serviceGrowth.title')}</h1>
          <p className="max-w-2xl text-sm text-muted">{t('serviceGrowth.subtitle')}</p>
        </div>
        <RefreshUsageButton />
      </header>

      <Card className="flex items-center gap-3 p-4">
        <Badge tone={needYou > 0 ? 'danger' : 'success'}>
          {needYou > 0 ? t('serviceGrowth.needYou', { count: needYou }) : t('serviceGrowth.allGood')}
        </Badge>
        <p className="text-sm text-muted">{t('serviceGrowth.nothingAutomatic')}</p>
      </Card>

      {!capacity.storageReady ? (
        <Card className="border-warning/40 p-4 text-sm">{t('serviceGrowth.needsDatabaseUpdateLong')}</Card>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        {ordered.map((card) => <ServiceCard key={card.serviceId} {...card} />)}
      </div>

      <Card className="space-y-2 p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold"><BellRing className="h-4 w-4" /> {t('serviceGrowth.alertsTitle')}</h2>
        <p className="text-sm text-muted">{t('serviceGrowth.alertsBody')}</p>
      </Card>

      <Card className="space-y-3 p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold"><KeyRound className="h-4 w-4" /> {t('serviceGrowth.setupTitle')}</h2>
        <p className="text-sm text-muted">{t('serviceGrowth.setupBody')}</p>
        <ul className="divide-y divide-border/60">
          {envRows.map((row) => (
            <li key={row.name} className="flex items-center justify-between gap-3 py-2">
              <code className="break-all text-xs">{row.name}</code>
              <Badge tone={row.set ? 'success' : 'neutral'}>{row.set ? t('serviceGrowth.envSet') : t('serviceGrowth.envMissing')}</Badge>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
