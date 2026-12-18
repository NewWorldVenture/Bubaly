import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ServiceId } from './catalog';

/**
 * Live usage from each provider, read with keys that stay on the server.
 *
 * Every call here only READS. The one write (`applySupabaseCompute`) runs only
 * from the admin's confirmed Upgrade press in app/(app)/admin/growth/actions.ts.
 * A provider whose key is not set answers `not_set_up` and the screen shows a
 * link instead of a number; nothing throws.
 */

export type ReadingStatus = 'live' | 'not_set_up' | 'error';

export type Reading = {
  serviceId: ServiceId;
  metricId: string;
  used: number | null;
  status: ReadingStatus;
  /** Short machine reason when status is not live (e.g. "http_401"). Never shown raw to families. */
  detail?: string;
};

export type DetectedPlans = Partial<Record<ServiceId, string>>;

const TIMEOUT_MS = 10_000;

function env(name: string): string {
  return (process.env[name] ?? '').trim();
}

async function getJson(url: string, headers: Record<string, string>, init?: RequestInit): Promise<{ ok: true; body: unknown } | { ok: false; detail: string }> {
  try {
    const res = await fetch(url, { ...init, headers, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return { ok: false, detail: `http_${res.status}` };
    return { ok: true, body: await res.json() };
  } catch (e) {
    return { ok: false, detail: e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'network' };
  }
}

function num(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

/** The main project's ref, from its own URL (https://<ref>.supabase.co). */
export function mainSupabaseRef(): string | null {
  const m = /^https:\/\/([a-z0-9]{20})\.supabase\.co/.exec(env('NEXT_PUBLIC_SUPABASE_URL'));
  return m ? m[1] : null;
}

// ---------------------------------------------------------------- Supabase

const SUPABASE_API = 'https://api.supabase.com/v1';

function supabaseHeaders(): Record<string, string> | null {
  const token = env('SUPABASE_MANAGEMENT_TOKEN');
  return token ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } : null;
}

/** Main database and file storage size, through the locked-down admin_service_usage() function. */
async function readMainSupabase(admin: SupabaseClient): Promise<Reading[]> {
  const { data, error } = await admin.rpc('admin_service_usage');
  if (error) {
    const detail = /function .* does not exist|Could not find the function/i.test(error.message) ? 'migration_missing' : 'rpc_error';
    return [
      { serviceId: 'supabase_main', metricId: 'db_size', used: null, status: 'error', detail },
      { serviceId: 'supabase_main', metricId: 'storage_size', used: null, status: 'error', detail },
    ];
  }
  const row = obj(Array.isArray(data) ? data[0] : data);
  return [
    { serviceId: 'supabase_main', metricId: 'db_size', used: num(row.db_bytes), status: num(row.db_bytes) === null ? 'error' : 'live', detail: num(row.db_bytes) === null ? 'shape' : undefined },
    { serviceId: 'supabase_main', metricId: 'storage_size', used: num(row.storage_bytes) ?? 0, status: 'live' },
  ];
}

/** The bot's own Supabase project, read through the Management API with one fixed, read-only query. */
async function readBotSupabase(): Promise<Reading> {
  const headers = supabaseHeaders();
  const ref = env('BUBALY_BOT_SUPABASE_REF');
  const base = { serviceId: 'supabase_bot' as const, metricId: 'db_size' };
  if (!headers || !ref) return { ...base, used: null, status: 'not_set_up' };
  if (!/^[a-z0-9]{20}$/.test(ref)) return { ...base, used: null, status: 'error', detail: 'bad_ref' };
  const r = await getJson(`${SUPABASE_API}/projects/${encodeURIComponent(ref)}/database/query`, headers, {
    method: 'POST',
    body: JSON.stringify({ query: 'select pg_database_size(current_database())::bigint as bytes', read_only: true }),
  });
  if (!r.ok) return { ...base, used: null, status: 'error', detail: r.detail };
  const bytes = num(obj(Array.isArray(r.body) ? r.body[0] : r.body).bytes);
  return bytes === null ? { ...base, used: null, status: 'error', detail: 'shape' } : { ...base, used: bytes, status: 'live' };
}

/** "free", "pro", "team" or "enterprise" from the organization, or null when not readable. */
export async function readSupabaseOrgPlan(): Promise<string | null> {
  const headers = supabaseHeaders();
  const slug = env('SUPABASE_ORG_SLUG');
  if (!headers || !slug || !/^[a-z0-9-]{1,64}$/i.test(slug)) return null;
  const r = await getJson(`${SUPABASE_API}/organizations/${encodeURIComponent(slug)}`, headers);
  if (!r.ok) return null;
  const plan = obj(r.body).plan;
  return typeof plan === 'string' && plan ? plan.toLowerCase() : null;
}

/** Compute sizes in order, smallest first (Supabase's own ids). */
export const COMPUTE_ORDER = [
  'ci_micro', 'ci_small', 'ci_medium', 'ci_large', 'ci_xlarge', 'ci_2xlarge', 'ci_4xlarge', 'ci_8xlarge', 'ci_12xlarge', 'ci_16xlarge',
];

export type ComputeOffer = {
  ref: string;
  currentId: string;
  currentName: string;
  nextId: string;
  nextName: string;
  /** Monthly list price of the next size, as Supabase quotes it right now. */
  nextMonthlyUsd: number | null;
  currentMonthlyUsd: number | null;
};

function monthlyFromPrice(price: unknown): number | null {
  const p = obj(price);
  const amount = num(p.amount);
  if (amount === null) return null;
  return p.interval === 'hourly' ? Math.round(amount * 730 * 100) / 100 : amount;
}

/**
 * The next compute size up and its price, read live from Supabase. Null when
 * the token is not set, the org is on Free (Supabase refuses compute add-ons
 * there) or the project is already at the largest size.
 */
export async function readComputeOffer(ref: string): Promise<ComputeOffer | null> {
  const headers = supabaseHeaders();
  if (!headers || !/^[a-z0-9]{20}$/.test(ref)) return null;
  const r = await getJson(`${SUPABASE_API}/projects/${encodeURIComponent(ref)}/billing/addons`, headers);
  if (!r.ok) return null;
  const body = obj(r.body);
  const selected = (Array.isArray(body.selected_addons) ? body.selected_addons : []).map(obj)
    .find((a) => a.type === 'compute_instance');
  const currentVariant = obj(selected?.variant);
  const currentId = typeof currentVariant.id === 'string' ? currentVariant.id : 'ci_micro';
  const available = (Array.isArray(body.available_addons) ? body.available_addons : []).map(obj)
    .find((a) => a.type === 'compute_instance');
  const variants = (Array.isArray(available?.variants) ? available!.variants as unknown[] : []).map(obj);
  const at = COMPUTE_ORDER.indexOf(currentId);
  const next = variants
    .filter((v) => typeof v.id === 'string' && COMPUTE_ORDER.indexOf(v.id as string) > at)
    .sort((a, b) => COMPUTE_ORDER.indexOf(a.id as string) - COMPUTE_ORDER.indexOf(b.id as string))[0];
  if (!next) return null;
  return {
    ref,
    currentId,
    currentName: typeof currentVariant.name === 'string' ? currentVariant.name : currentId,
    nextId: next.id as string,
    nextName: typeof next.name === 'string' ? next.name : (next.id as string),
    nextMonthlyUsd: monthlyFromPrice(next.price),
    currentMonthlyUsd: monthlyFromPrice(currentVariant.price),
  };
}

/** Moves the project to one compute size. Only from the admin's confirmed press. */
export async function applySupabaseCompute(ref: string, variantId: string): Promise<{ ok: true } | { ok: false; detail: string }> {
  const headers = supabaseHeaders();
  if (!headers) return { ok: false, detail: 'not_set_up' };
  if (!/^[a-z0-9]{20}$/.test(ref) || !COMPUTE_ORDER.includes(variantId)) return { ok: false, detail: 'bad_input' };
  try {
    const res = await fetch(`${SUPABASE_API}/projects/${ref}/billing/addons`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ addon_type: 'compute_instance', addon_variant: variantId }),
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
    return res.ok ? { ok: true } : { ok: false, detail: `http_${res.status}` };
  } catch {
    return { ok: false, detail: 'network' };
  }
}

// ---------------------------------------------------------------- Vercel

/** Deployments in the last 24 hours across the team (Pro allows 6,000 a day). */
async function readVercel(now: Date): Promise<Reading> {
  const token = env('VERCEL_API_TOKEN');
  const team = env('VERCEL_TEAM_ID');
  const base = { serviceId: 'vercel' as const, metricId: 'deployments_today' };
  if (!token || !team) return { ...base, used: null, status: 'not_set_up' };
  const headers = { Authorization: `Bearer ${token}` };
  const since = now.getTime() - 24 * 60 * 60 * 1000;
  let count = 0;
  let until: number | null = null;
  for (let page = 0; page < 30; page++) {
    const q = new URLSearchParams({ teamId: team, since: String(since), limit: '100' });
    if (until) q.set('until', String(until));
    const r = await getJson(`https://api.vercel.com/v6/deployments?${q}`, headers);
    if (!r.ok) return { ...base, used: null, status: 'error', detail: r.detail };
    const body = obj(r.body);
    const list = Array.isArray(body.deployments) ? body.deployments : [];
    count += list.length;
    const next = num(obj(body.pagination).next);
    if (!next || list.length === 0) break;
    until = next;
  }
  return { ...base, used: count, status: 'live' };
}

// ---------------------------------------------------------------- GitHub

/** GitHub Actions minutes used this calendar month on the owner's account. */
async function readGithub(now: Date): Promise<Reading> {
  const token = env('GITHUB_BILLING_TOKEN');
  const user = env('GITHUB_BILLING_USER');
  const base = { serviceId: 'github' as const, metricId: 'actions_minutes' };
  if (!token || !user) return { ...base, used: null, status: 'not_set_up' };
  if (!/^[A-Za-z0-9-]{1,39}$/.test(user)) return { ...base, used: null, status: 'error', detail: 'bad_user' };
  const q = new URLSearchParams({ year: String(now.getUTCFullYear()), month: String(now.getUTCMonth() + 1) });
  const r = await getJson(`https://api.github.com/users/${encodeURIComponent(user)}/settings/billing/usage/summary?${q}`, {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  });
  if (!r.ok) return { ...base, used: null, status: 'error', detail: r.detail };
  const items = obj(r.body).usageItems;
  if (!Array.isArray(items)) return { ...base, used: null, status: 'error', detail: 'shape' };
  let minutes = 0;
  for (const raw of items) {
    const it = obj(raw);
    if (String(it.product).toLowerCase() !== 'actions') continue;
    if (!/minute/i.test(String(it.unitType))) continue;
    minutes += num(it.grossQuantity) ?? 0;
  }
  return { ...base, used: Math.round(minutes), status: 'live' };
}

// ---------------------------------------------------------------- OpenRouter

/** Free-model requests used today, and whether the key is still on the free tier. */
async function readOpenRouter(): Promise<{ reading: Reading; plan: string | null }> {
  const key = env('OPENROUTER_API_KEY');
  const base = { serviceId: 'openrouter' as const, metricId: 'free_requests_today' };
  if (!key) return { reading: { ...base, used: null, status: 'not_set_up' }, plan: null };
  const r = await getJson('https://openrouter.ai/api/v1/key', { Authorization: `Bearer ${key}` });
  if (!r.ok) return { reading: { ...base, used: null, status: 'error', detail: r.detail }, plan: null };
  const data = obj(obj(r.body).data);
  const plan = data.is_free_tier === true ? 'free' : data.is_free_tier === false ? 'credits' : null;
  const daily = obj(data.free_model_daily_requests);
  const used = num(daily.used);
  return {
    reading: used === null ? { ...base, used: null, status: 'error', detail: 'shape' } : { ...base, used, status: 'live' },
    plan,
  };
}

// ---------------------------------------------------------------- all

export async function readAllUsage(admin: SupabaseClient, now = new Date()): Promise<{ readings: Reading[]; detected: DetectedPlans }> {
  const [main, bot, vercel, github, openrouter, orgPlan] = await Promise.all([
    readMainSupabase(admin),
    readBotSupabase(),
    readVercel(now),
    readGithub(now),
    readOpenRouter(),
    readSupabaseOrgPlan(),
  ]);
  const detected: DetectedPlans = {};
  if (orgPlan) {
    detected.supabase_main = orgPlan;
    detected.supabase_bot = orgPlan;
  }
  if (openrouter.plan) detected.openrouter = openrouter.plan;
  return { readings: [...main, bot, vercel, github, openrouter.reading], detected };
}
