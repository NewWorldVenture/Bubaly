import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SERVICES, limitFor, serviceById, type ServiceDef, type ServiceId } from './catalog';
import { assess, type Assessment, type Point } from './forecast';
import type { DetectedPlans, Reading } from './providers';
import { readAll } from '@/lib/supabase/read-all';

/**
 * The capacity tables (migration 20261218170000_service_capacity.sql), read and
 * written with the service-role client only. Every reader here survives the
 * migration not being applied yet: it answers empty and says so.
 */

export const HISTORY_DAYS = 30;
/** About 12 meters, two readings a day for 30 days is ~720; this leaves room. */
const HISTORY_MAX_ROWS = 5000;
export const RETENTION_DAYS = 120;

const DAY_MS = 24 * 60 * 60 * 1000;

export type SnapshotRow = { service_id: string; metric_id: string; used: number; captured_at: string };

function missingTable(message: string | undefined): boolean {
  return !!message && /does not exist|Could not find the table|schema cache/i.test(message);
}

/** Supabase answers team/enterprise; their limits here are at least Pro's. */
export function normalizePlan(serviceId: ServiceId, plan: string): string {
  if ((serviceId === 'supabase_main' || serviceId === 'supabase_bot') && (plan === 'team' || plan === 'enterprise')) return 'pro';
  return plan;
}

export async function readPlanOverrides(admin: SupabaseClient): Promise<{ plans: Partial<Record<ServiceId, string>>; ready: boolean }> {
  const { data, error } = await admin.from('service_plan_settings').select('service_id, plan');
  if (error) return { plans: {}, ready: !missingTable(error.message) };
  const plans: Partial<Record<ServiceId, string>> = {};
  for (const row of (data ?? []) as { service_id: string; plan: string }[]) {
    if (serviceById(row.service_id)) plans[row.service_id as ServiceId] = row.plan;
  }
  return { plans, ready: true };
}

/** Live detection first, then the owner's "I upgraded" press, then the catalog's default. */
export function resolvePlan(service: ServiceDef, detected: DetectedPlans, overrides: Partial<Record<ServiceId, string>>): { plan: string; source: 'live' | 'owner' | 'default' } {
  const live = detected[service.id];
  if (live) return { plan: normalizePlan(service.id, live), source: 'live' };
  const owner = overrides[service.id];
  if (owner) return { plan: owner, source: 'owner' };
  return { plan: service.defaultPlan, source: 'default' };
}

export async function setPlanOverride(admin: SupabaseClient, serviceId: ServiceId, plan: string): Promise<{ ok: boolean }> {
  const { error } = await admin
    .from('service_plan_settings')
    .upsert({ service_id: serviceId, plan, updated_at: new Date().toISOString() }, { onConflict: 'service_id' });
  return { ok: !error };
}

export async function writeSnapshots(admin: SupabaseClient, readings: Reading[], plans: Partial<Record<ServiceId, string>>): Promise<{ ok: boolean; written: number }> {
  const rows = readings
    .filter((r) => r.status === 'live' && r.used !== null)
    .map((r) => {
      const service = serviceById(r.serviceId)!;
      const metric = service.metrics.find((m) => m.id === r.metricId);
      const plan = plans[r.serviceId] ?? service.defaultPlan;
      return {
        service_id: r.serviceId,
        metric_id: r.metricId,
        used: r.used,
        usage_limit: metric ? limitFor(metric, plan) : null,
        plan,
      };
    });
  if (rows.length === 0) return { ok: true, written: 0 };
  const { error } = await admin.from('service_usage_snapshots').insert(rows);
  return { ok: !error, written: error ? 0 : rows.length };
}

export async function readHistory(admin: SupabaseClient, now = new Date()): Promise<{ rows: SnapshotRow[]; ready: boolean }> {
  const since = new Date(now.getTime() - HISTORY_DAYS * DAY_MS).toISOString();
  // Newest first, so if the cap is ever reached it is the oldest readings that
  // drop out of the trend, not today's. Turned back to oldest-first for the slope.
  const { rows, error } = await readAll<SnapshotRow>(
    (from, to) =>
      admin
        .from('service_usage_snapshots')
        .select('service_id, metric_id, used, captured_at')
        .gte('captured_at', since)
        .order('captured_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to),
    { max: HISTORY_MAX_ROWS, failOnMax: false },
  );
  if (error) return { rows: [], ready: !missingTable(error.message) };
  return { rows: rows.map((r) => ({ ...r, used: Number(r.used) })).reverse(), ready: true };
}

/** Drops readings older than the retention window. Answers how many went, or null on error. */
export async function pruneSnapshots(admin: SupabaseClient, now = new Date()): Promise<number | null> {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * DAY_MS).toISOString();
  const { error, count } = await admin
    .from('service_usage_snapshots')
    .delete({ count: 'exact' })
    .lt('captured_at', cutoff);
  return error ? null : (count ?? 0);
}

export type MetricView = {
  serviceId: ServiceId;
  metricId: string;
  labelKey: string;
  unit: string;
  plan: string;
  status: Reading['status'] | 'from_history';
  detail?: string;
  capturedAt: string | null;
  assessment: Assessment | null;
};

/**
 * One verdict per metric: from a fresh reading when there is one, otherwise
 * from the newest stored reading (so the banner works without calling any
 * provider). History before `now` feeds the trend.
 */
export function buildViews(input: {
  readings: Reading[] | null;
  history: SnapshotRow[];
  plans: Partial<Record<ServiceId, string>>;
  now: Date;
}): MetricView[] {
  const views: MetricView[] = [];
  for (const service of SERVICES) {
    const plan = input.plans[service.id] ?? service.defaultPlan;
    for (const metric of service.metrics) {
      const points: Point[] = input.history
        .filter((h) => h.service_id === service.id && h.metric_id === metric.id)
        .map((h) => ({ at: new Date(h.captured_at), used: h.used }));
      const fresh = input.readings?.find((r) => r.serviceId === service.id && r.metricId === metric.id);
      let used: number | null = null;
      let capturedAt: string | null = null;
      let status: MetricView['status'] = fresh?.status ?? 'from_history';
      if (fresh && fresh.status === 'live' && fresh.used !== null) {
        used = fresh.used;
        capturedAt = input.now.toISOString();
      } else {
        const last = points[points.length - 1];
        // A daily count from yesterday says nothing about today.
        const stale = metric.kind === 'daily' && last && input.now.getTime() - last.at.getTime() > DAY_MS;
        if (last && !stale) {
          used = last.used;
          capturedAt = last.at.toISOString();
          if (!fresh) status = 'from_history';
        }
      }
      const history = capturedAt ? points.filter((p) => p.at.getTime() < new Date(capturedAt!).getTime()) : points;
      views.push({
        serviceId: service.id,
        metricId: metric.id,
        labelKey: metric.labelKey,
        unit: metric.unit,
        plan,
        status,
        detail: fresh?.detail,
        capturedAt,
        assessment: used === null ? null : assess({
          kind: metric.kind,
          used,
          limit: limitFor(metric, plan),
          now: capturedAt ? new Date(capturedAt) : input.now,
          history,
        }),
      });
    }
  }
  return views;
}

// ------------------------------------------------------------ alert state

export type AlertStateRow = { alert_key: string; level: 'ok' | 'watch' | 'act'; last_sent_at: string };

export async function readAlertState(admin: SupabaseClient): Promise<{ rows: Map<string, AlertStateRow>; ready: boolean }> {
  const { data, error } = await admin.from('service_alert_state').select('alert_key, level, last_sent_at');
  if (error) return { rows: new Map(), ready: false };
  return { rows: new Map(((data ?? []) as AlertStateRow[]).map((r) => [r.alert_key, r])), ready: true };
}

/**
 * Claims the right to send one alert. The row's previous last_sent_at is the
 * compare-and-swap guard, so of two runs that read the same state, one claims
 * and the other matches no row and stays quiet.
 */
export async function claimAlert(
  admin: SupabaseClient,
  key: string,
  level: 'watch' | 'act',
  prev: AlertStateRow | undefined,
  now: Date,
): Promise<boolean> {
  if (!prev) {
    const { data, error } = await admin
      .from('service_alert_state')
      .upsert({ alert_key: key, level, last_sent_at: now.toISOString() }, { onConflict: 'alert_key', ignoreDuplicates: true })
      .select('alert_key');
    return !error && (data ?? []).length === 1;
  }
  const { data, error } = await admin
    .from('service_alert_state')
    .update({ level, last_sent_at: now.toISOString() })
    .eq('alert_key', key)
    .eq('last_sent_at', prev.last_sent_at)
    .select('alert_key');
  return !error && (data ?? []).length === 1;
}

/** A metric back under its thresholds clears its record, so the next rise alerts again. */
export async function clearAlert(admin: SupabaseClient, key: string): Promise<boolean> {
  const { error, count } = await admin
    .from('service_alert_state')
    .update({ level: 'ok' }, { count: 'exact' })
    .eq('alert_key', key)
    .neq('level', 'ok');
  return !error && (count ?? 0) > 0;
}
