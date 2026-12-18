'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getTranslations } from '@/lib/i18n/server';
import { createServiceClient } from '@/lib/supabase/server';
import { superAdminGate } from '@/lib/auth/super-admin-gate';
import { logAudit } from '@/lib/server/audit';
import { knownPlans, serviceById, type ServiceId } from '@/lib/admin/service-capacity/catalog';
import { loadCapacity, supabaseRefFor } from '@/lib/admin/service-capacity/collect';
import { applySupabaseCompute, readComputeOffer } from '@/lib/admin/service-capacity/providers';
import { setPlanOverride } from '@/lib/admin/service-capacity/store';

/**
 * Services & Growth actions. Super-admin only, every one re-checked here.
 *
 * Nothing in this file buys anything on its own. The one call that changes a
 * paid plan (`applySupabaseComputeAction`) runs only on the admin's Upgrade
 * press after a confirm that showed the exact size and monthly price, and it
 * re-reads that size and price from Supabase first: if either moved, it stops
 * and asks again. Every press is written to the audit log.
 */

type Result = { ok: true; message?: string } | { ok: false; error: string };

const PATH = '/admin/growth';

async function gate(): Promise<{ ok: true; actorId: string } | { ok: false; error: string }> {
  const t = await getTranslations();
  const g = await superAdminGate();
  if (g.status !== 'allowed') {
    return { ok: false, error: g.status === 'unavailable' ? t('ai.accountContextIsTemporarilyUnavailable') : t('actions.notAuthorized') };
  }
  return { ok: true, actorId: g.user.id };
}

function serviceClient(): SupabaseClient {
  return createServiceClient() as unknown as SupabaseClient;
}

export async function refreshUsageAction(): Promise<Result> {
  const g = await gate();
  if (!g.ok) return g;
  const t = await getTranslations();
  try {
    await loadCapacity(serviceClient(), { live: true, store: 'force' });
  } catch {
    return { ok: false, error: t('serviceGrowth.actionFailed') };
  }
  revalidatePath(PATH);
  return { ok: true, message: t('serviceGrowth.refreshed') };
}

/** Records that the admin opened a provider's billing page. The page itself opens in the browser. */
export async function logUpgradeLinkAction(serviceId: string, toPlan: string): Promise<Result> {
  const g = await gate();
  if (!g.ok) return g;
  const t = await getTranslations();
  const service = serviceById(serviceId);
  if (!service) return { ok: false, error: t('actions.unknownService') };
  await logAudit(createServiceClient(), {
    familyId: null,
    actorId: g.actorId,
    action: 'service_upgrade.billing_page_opened',
    resource: 'service_capacity',
    resourceId: service.id,
    metadata: { service_id: service.id, to_plan: knownPlans(service).includes(toPlan) ? toPlan : null, url: service.upgrade.url },
  });
  return { ok: true };
}

/** After paying on the provider's own site: the limits here follow the new plan. */
export async function markUpgradedAction(serviceId: string, plan: string): Promise<Result> {
  const g = await gate();
  if (!g.ok) return g;
  const t = await getTranslations();
  const service = serviceById(serviceId);
  if (!service) return { ok: false, error: t('actions.unknownService') };
  if (!knownPlans(service).includes(plan)) return { ok: false, error: t('serviceGrowth.actionFailed') };
  const admin = serviceClient();
  const saved = await setPlanOverride(admin, service.id as ServiceId, plan);
  if (!saved.ok) return { ok: false, error: t('serviceGrowth.needsDatabaseUpdate') };
  await logAudit(createServiceClient(), {
    familyId: null,
    actorId: g.actorId,
    action: 'service_upgrade.marked_upgraded',
    resource: 'service_capacity',
    resourceId: service.id,
    metadata: { service_id: service.id, plan },
  });
  revalidatePath(PATH);
  revalidatePath('/admin', 'layout');
  return { ok: true, message: t('serviceGrowth.markedDone') };
}

/**
 * The one-click upgrade: moves a Supabase project to the next compute size.
 * `expectedNextId` and `expectedMonthlyUsd` are what the confirm showed.
 */
export async function applySupabaseComputeAction(
  serviceId: string,
  expectedNextId: string,
  expectedMonthlyUsd: number | null,
): Promise<Result> {
  const g = await gate();
  if (!g.ok) return g;
  const t = await getTranslations();
  if (serviceId !== 'supabase_main' && serviceId !== 'supabase_bot') return { ok: false, error: t('actions.unknownService') };
  const ref = supabaseRefFor(serviceId);
  if (!ref) return { ok: false, error: t('serviceGrowth.notSetUpShort') };

  const offer = await readComputeOffer(ref);
  if (!offer || offer.nextId !== expectedNextId || offer.nextMonthlyUsd !== expectedMonthlyUsd) {
    revalidatePath(PATH);
    return { ok: false, error: t('serviceGrowth.computeChanged') };
  }

  const audit = createServiceClient();
  await logAudit(audit, {
    familyId: null,
    actorId: g.actorId,
    action: 'service_upgrade.requested',
    resource: 'service_capacity',
    resourceId: serviceId,
    metadata: { service_id: serviceId, from: offer.currentId, to: offer.nextId, monthly_usd: offer.nextMonthlyUsd },
  });
  const applied = await applySupabaseCompute(ref, offer.nextId);
  await logAudit(audit, {
    familyId: null,
    actorId: g.actorId,
    action: applied.ok ? 'service_upgrade.applied' : 'service_upgrade.failed',
    resource: 'service_capacity',
    resourceId: serviceId,
    metadata: { service_id: serviceId, to: offer.nextId, detail: applied.ok ? null : applied.detail },
  });
  revalidatePath(PATH);
  return applied.ok
    ? { ok: true, message: t('serviceGrowth.computeDone') }
    : { ok: false, error: t('serviceGrowth.computeFailed', { detail: applied.detail }) };
}
