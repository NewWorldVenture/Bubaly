import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SERVICES, type ServiceId } from './catalog';
import { mainSupabaseRef, readAllUsage, readComputeOffer, type ComputeOffer, type Reading } from './providers';
import {
  buildViews, readHistory, readPlanOverrides, resolvePlan, writeSnapshots, type MetricView,
} from './store';

/** A fresh reading is stored at most this often from page views; the cron stores one a day. */
export const STORE_GAP_MS = 3 * 60 * 60 * 1000;

export type Capacity = {
  views: MetricView[];
  plans: Partial<Record<ServiceId, string>>;
  planSources: Partial<Record<ServiceId, 'live' | 'owner' | 'default'>>;
  readings: Reading[] | null;
  /** False until the capacity migration is applied: no history, no "I upgraded". */
  storageReady: boolean;
  computeOffers: Partial<Record<ServiceId, ComputeOffer>>;
};

/**
 * Everything the screen, the banner and the cron need.
 *
 * `live: false` calls no provider and works from stored readings only (the
 * banner on every admin page). `store` writes the fresh readings, but not more
 * often than `storeGapMs` per metric unless forced.
 */
export async function loadCapacity(
  admin: SupabaseClient,
  opts: { live: boolean; store?: 'force' | 'if_stale' | 'never'; offers?: boolean; now?: Date },
): Promise<Capacity> {
  const now = opts.now ?? new Date();
  const [overrides, history, usage] = await Promise.all([
    readPlanOverrides(admin),
    readHistory(admin, now),
    opts.live ? readAllUsage(admin, now) : Promise.resolve(null),
  ]);

  const plans: Partial<Record<ServiceId, string>> = {};
  const planSources: Capacity['planSources'] = {};
  for (const service of SERVICES) {
    const resolved = resolvePlan(service, usage?.detected ?? {}, overrides.plans);
    plans[service.id] = resolved.plan;
    planSources[service.id] = resolved.source;
  }

  const storageReady = overrides.ready && history.ready;
  if (usage && storageReady && opts.store && opts.store !== 'never') {
    const toStore = opts.store === 'force'
      ? usage.readings
      : usage.readings.filter((r) => {
        const last = [...history.rows].reverse().find((h) => h.service_id === r.serviceId && h.metric_id === r.metricId);
        return !last || now.getTime() - new Date(last.captured_at).getTime() >= STORE_GAP_MS;
      });
    await writeSnapshots(admin, toStore, plans);
  }

  const computeOffers: Capacity['computeOffers'] = {};
  if (opts.offers) {
    const mainRef = mainSupabaseRef();
    const botRef = (process.env.BUBALY_BOT_SUPABASE_REF ?? '').trim();
    const [mainOffer, botOffer] = await Promise.all([
      mainRef && plans.supabase_main !== 'free' ? readComputeOffer(mainRef) : Promise.resolve(null),
      botRef && plans.supabase_bot !== 'free' ? readComputeOffer(botRef) : Promise.resolve(null),
    ]);
    if (mainOffer) computeOffers.supabase_main = mainOffer;
    if (botOffer) computeOffers.supabase_bot = botOffer;
  }

  return {
    views: buildViews({ readings: usage?.readings ?? null, history: history.rows, plans, now }),
    plans,
    planSources,
    readings: usage?.readings ?? null,
    storageReady,
    computeOffers,
  };
}

/** The project ref a Supabase service's Upgrade press acts on. */
export function supabaseRefFor(serviceId: ServiceId): string | null {
  if (serviceId === 'supabase_main') return mainSupabaseRef();
  if (serviceId === 'supabase_bot') return (process.env.BUBALY_BOT_SUPABASE_REF ?? '').trim() || null;
  return null;
}
