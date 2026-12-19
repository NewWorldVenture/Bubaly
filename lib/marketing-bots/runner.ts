import 'server-only';

// Running a marketing bot: claim it, gather the facts it may use, ask a free
// model, and save what comes back as drafts. Nothing here publishes, sends or
// spends. Content lands in the pipeline at "review", social posts and emails as
// drafts, ad plans as "planned" with no spend, each tagged with the bot and run
// that wrote it, so the review queue can find it and a person decides.

import { randomUUID } from 'node:crypto';
import type { Json } from '@/lib/database.types';
import { getMarketingCustomersWithError, summarizeCustomers } from '@/lib/marketing/customers';
import { BASIC_MONTHLY_CENTS, PLUS_MONTHLY_CENTS } from '@/lib/constants/plans';
import { isSinglePlanMode, singlePlanAnnualCents, singlePlanMonthlyCents } from '@/lib/constants/single-plan';
import { readAll } from '@/lib/supabase/read-all';
import { settle, settleAll } from '@/lib/supabase/settle';
import { callFreeModel } from './openrouter';
import { parseBotOutput, type Draft } from './drafts';
import { buildBotPrompt, type GroundingFacts } from './prompt';
import { getBot, listBots, writeBot, writeBotIfUnchanged, type DB, type StoredBot } from './store';
import { outputFor } from './templates';
import { isClaimed, isDue, withRun } from './validate';
import type { BotRun, BotState, RunError, RunTrigger } from './types';

export const SITE_URL = 'https://bubaly.com';
export const GENERATED_BY = 'marketing_bot';

export type RunOutcome = {
  botId: string;
  status: 'ok' | 'failed' | 'skipped';
  drafts: number;
  error: RunError | null;
};

const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function dollars(cents: number): string {
  return USD.format(cents / 100);
}

/** The plans a bot may quote: the one plan when it is switched on, else the tiers. */
export function pricingFacts(): string[] {
  const monthly = singlePlanMonthlyCents();
  const annual = singlePlanAnnualCents();
  if (isSinglePlanMode() && monthly !== null && annual !== null) {
    return [`one Bubaly plan: ${dollars(monthly)} a month, or ${dollars(annual)} a year`];
  }
  return ['a free plan', `Basic ${dollars(BASIC_MONTHLY_CENTS)} a month`, `Plus ${dollars(PLUS_MONTHLY_CENTS)} a month`];
}

async function countRows(query: PromiseLike<{ count: number | null; error: unknown }>): Promise<number | null> {
  const { count, error } = await query;
  return error ? null : count ?? 0;
}

/** Every fact a bot may cite. A read that fails leaves its fact out, never a guess. */
export async function gatherFacts(supabase: DB, state: BotState, team: StoredBot[], now: Date): Promise<GroundingFacts> {
  const wantsStats = state.config.kind === 'analytics' || state.config.kind === 'director';
  const customersRead = await getMarketingCustomersWithError(supabase)
    .catch((error: unknown) => ({ customers: [], error, truncated: false }));
  const [voiceRead, rulesRead, contentRead] = await settleAll([
    supabase.from('marketing_settings').select('value').eq('key', 'brand_voice').maybeSingle(),
    supabase.from('marketing_brand_rules').select('name, instructions').eq('active', true).order('rule_key').limit(20),
    supabase.from('marketing_content_items').select('title').is('deleted_at', null).order('created_at', { ascending: false }).limit(30),
  ]);
  const codes = await countRows(settle(supabase.from('referral_codes').select('id', { count: 'exact', head: true })));
  const referrals = await countRows(settle(supabase.from('referrals').select('id', { count: 'exact', head: true })));

  const customers = customersRead.error ? null : summarizeCustomers(customersRead.customers);
  const voiceValue = voiceRead.data?.value;
  const brandVoice = voiceValue && typeof voiceValue === 'object' && !Array.isArray(voiceValue) && typeof (voiceValue as Record<string, unknown>).text === 'string'
    ? String((voiceValue as Record<string, unknown>).text)
    : null;

  const channelStats: string[] = [];
  if (wantsStats) channelStats.push(...(await channelFigures(supabase)));

  return {
    today: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now),
    siteUrl: SITE_URL,
    pricing: pricingFacts(),
    customers: customers && { total: customers.total, paying: customers.paying, newThisMonth: customers.newThisMonth, lapsed: customers.lapsed },
    referral: codes !== null && referrals !== null ? { codes, referrals } : null,
    channelStats,
    brandVoice,
    brandRules: (rulesRead.data ?? []).map((r) => `${r.name}: ${r.instructions}`),
    recentTitles: (contentRead.data ?? []).map((r) => r.title),
    team: team
      .filter((b) => b.state.config.id !== state.config.id && b.state.config.kind !== 'director' && b.state.config.active)
      .map((b) => ({ id: b.state.config.id, name: b.state.config.name, kind: b.state.config.kind, goal: b.state.config.goal })),
  };
}

/** A paged read in the { data, error } shape, with a rejection turned into an error. */
async function statusRead<T>(read: () => PromiseLike<{ rows: T[]; error: unknown }>): Promise<{ data: T[] | null; error: unknown }> {
  try {
    const r = await read();
    return r.error ? { data: null, error: r.error } : { data: r.rows, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

/** The channel numbers the analyst and director report on. */
async function channelFigures(supabase: DB): Promise<string[]> {
  const lines: string[] = [];
  // One capped, paged read at a time: a failed or oversized read leaves its line out.
  const content = await statusRead(() => readAll((from, to) =>
    supabase.from('marketing_content_items').select('status').is('deleted_at', null).order('id').range(from, to), { max: 5000 }));
  const social = await statusRead(() => readAll((from, to) =>
    supabase.from('marketing_social_posts').select('status').is('deleted_at', null).order('id').range(from, to), { max: 5000 }));
  const email = await statusRead(() => readAll((from, to) =>
    supabase.from('marketing_email_campaigns').select('status, recipients, opens, clicks, unsubscribes').is('deleted_at', null).order('id').range(from, to), { max: 5000 }));
  const ads = await statusRead(() => readAll((from, to) =>
    supabase.from('marketing_ad_campaigns').select('status, spend_cents, impressions, clicks, conversions').is('deleted_at', null).order('id').range(from, to), { max: 5000 }));
  const tally = (rows: { status: string }[] | null) => {
    const by: Record<string, number> = {};
    for (const r of rows ?? []) by[r.status] = (by[r.status] ?? 0) + 1;
    return Object.entries(by).map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
  };
  if (!content.error) lines.push(`Content items by status: ${tally(content.data)}`);
  if (!social.error) lines.push(`Social posts by status: ${tally(social.data)}`);
  if (!email.error) {
    const sent = (email.data ?? []).filter((e) => e.status === 'sent');
    const sum = (k: 'recipients' | 'opens' | 'clicks' | 'unsubscribes') => sent.reduce((n, e) => n + (e[k] ?? 0), 0);
    lines.push(`Email campaigns sent: ${sent.length}; recipients ${sum('recipients')}, opens ${sum('opens')}, clicks ${sum('clicks')}, unsubscribes ${sum('unsubscribes')}`);
  }
  if (!ads.error) {
    const rows = ads.data ?? [];
    const sum = (k: 'spend_cents' | 'impressions' | 'clicks' | 'conversions') => rows.reduce((n, a) => n + (a[k] ?? 0), 0);
    lines.push(`Ad campaigns: ${tally(rows)}; spend ${dollars(sum('spend_cents'))}, impressions ${sum('impressions')}, clicks ${sum('clicks')}, conversions ${sum('conversions')}`);
  }
  return lines;
}

function draftMetadata(state: BotState, runId: string, model: string, extra: Record<string, unknown> = {}): Json {
  return {
    generated_by: GENERATED_BY,
    bot_id: state.config.id,
    bot_name: state.config.name,
    run_id: runId,
    model,
    review: 'pending',
    ...extra,
  } as unknown as Json;
}

async function fromName(supabase: DB): Promise<string | null> {
  const { data } = await supabase.from('marketing_settings').select('value').eq('key', 'from_name').maybeSingle();
  const v = data?.value;
  return v && typeof v === 'object' && !Array.isArray(v) && typeof (v as Record<string, unknown>).text === 'string'
    ? String((v as Record<string, unknown>).text).slice(0, 120) || null
    : null;
}

/** Save each draft; returns how many landed. One failed insert does not stop the rest. */
async function saveDrafts(supabase: DB, state: BotState, runId: string, model: string, drafts: Draft[], actorId: string | null): Promise<number> {
  let saved = 0;
  const sender = drafts.some((d) => d.table === 'email') ? await fromName(supabase) : null;
  for (const d of drafts) {
    const metadata = (extra: Record<string, unknown> = {}) => draftMetadata(state, runId, model, extra);
    let error: unknown = null;
    if (d.table === 'content') {
      ({ error } = await supabase.from('marketing_content_items').insert({
        title: d.title, kind: d.kind, body: d.body, status: 'review', metadata: metadata(), created_by: actorId, updated_by: actorId,
      }));
    } else if (d.table === 'social') {
      ({ error } = await supabase.from('marketing_social_posts').insert({
        platform: d.platform, content: d.content, link: d.link, status: 'draft', metadata: metadata(), created_by: actorId,
      }));
    } else if (d.table === 'email') {
      ({ error } = await supabase.from('marketing_email_campaigns').insert({
        subject: d.subject, preview_text: d.preview || null, body_html: d.bodyHtml, from_name: sender, status: 'draft', metadata: metadata(), created_by: actorId,
      }));
    } else {
      // A plan, not a purchase: no budget is committed and nothing is spent.
      ({ error } = await supabase.from('marketing_ad_campaigns').insert({
        platform: d.platform, name: d.name, objective: d.objective, budget_cents: 0, spend_cents: 0, status: 'planned',
        metadata: metadata({ suggested_daily_budget_cents: d.dailyBudgetCents, copy: d.copy }), created_by: actorId,
      }));
    }
    if (error) console.error('[marketing-bots] draft insert failed', d.table, error);
    else saved += 1;
  }
  return saved;
}

/**
 * Run one bot. Idempotent under concurrency: the bot is claimed with a
 * compare-and-set first, and a caller that loses the claim returns `skipped`
 * without calling the model or writing a draft.
 */
export async function runBot(
  supabase: DB,
  id: string,
  options: { trigger: RunTrigger; actorId: string | null; now?: Date; team?: StoredBot[] },
): Promise<RunOutcome> {
  const now = options.now ?? new Date();
  const { bot, error } = await getBot(supabase, id);
  if (error || !bot) return { botId: id, status: 'failed', drafts: 0, error: 'grounding_failed' };
  if (isClaimed(bot.state, now)) return { botId: id, status: 'skipped', drafts: 0, error: null };

  const startedAt = now.toISOString();
  const claimed = await writeBotIfUnchanged(supabase, { ...bot.state, claimedAt: startedAt }, bot.updatedAt, options.actorId);
  if (claimed.error || !claimed.updatedAt) return { botId: id, status: 'skipped', drafts: 0, error: null };

  const state = bot.state;
  const runId = randomUUID();
  const finish = async (run: Omit<BotRun, 'id' | 'trigger' | 'startedAt' | 'finishedAt'>, extra: Partial<Pick<BotState, 'lastReport' | 'pendingBrief'>> = {}) => {
    const full: BotRun = { ...run, id: runId, trigger: options.trigger, startedAt, finishedAt: new Date().toISOString() };
    const { error: writeError } = await writeBot(supabase, withRun(state, full, extra), options.actorId);
    if (writeError) console.error('[marketing-bots] run record failed', writeError);
    return { botId: id, status: full.status, drafts: full.drafts, error: full.error } satisfies RunOutcome;
  };

  try {
    const team = options.team ?? (await listBots(supabase)).bots;
    const facts = await gatherFacts(supabase, state, team, now);
    const prompt = buildBotPrompt(state.config, facts, state.pendingBrief);
    const reply = await callFreeModel({ model: state.config.model, ...prompt });
    if (!reply.ok) return finish({ status: 'failed', drafts: 0, model: state.config.model, error: reply.error });

    const output = outputFor(state.config.kind, state.config.outputKind);
    const parsed = parseBotOutput(output, reply.text, state.config, facts.team.map((m) => m.id));
    const saved = await saveDrafts(supabase, state, runId, reply.model, parsed.drafts, options.actorId);

    if (output === 'plan') {
      for (const { botId, brief } of parsed.briefs) await leaveBrief(supabase, botId, brief, options.actorId);
    }
    const nothing = parsed.drafts.length === 0 && !parsed.report;
    if (nothing) return finish({ status: 'failed', drafts: 0, model: reply.model, error: 'empty_output' });
    if (parsed.drafts.length > 0 && saved === 0) return finish({ status: 'failed', drafts: 0, model: reply.model, error: 'save_failed' });
    return finish(
      { status: 'ok', drafts: saved, model: reply.model, error: null },
      { lastReport: parsed.report ?? state.lastReport, pendingBrief: null },
    );
  } catch (e) {
    console.error('[marketing-bots] run failed', e instanceof Error ? e.name : 'unknown');
    return finish({ status: 'failed', drafts: 0, model: state.config.model, error: 'provider_error' });
  }
}

/** The director's brief for another bot, kept for that bot's next run. */
async function leaveBrief(supabase: DB, botId: string, brief: string, actorId: string | null): Promise<void> {
  const { bot } = await getBot(supabase, botId);
  if (!bot || bot.state.config.kind === 'director') return;
  const { error } = await writeBotIfUnchanged(supabase, { ...bot.state, pendingBrief: brief }, bot.updatedAt, actorId);
  if (error) console.error('[marketing-bots] brief not saved', error);
}

/**
 * Run a set of bots, directors first so their briefs reach this round, and stop
 * starting new runs once `budgetMs` has passed (each model call can take up to
 * ninety seconds, and the caller's request has a hard limit).
 */
export async function runBots(
  supabase: DB,
  pick: (bots: StoredBot[], now: Date) => StoredBot[],
  options: { trigger: RunTrigger; actorId: string | null; budgetMs: number; now?: Date },
): Promise<{ considered: number; ran: RunOutcome[]; deferred: number; error: unknown | null }> {
  const started = Date.now();
  const now = options.now ?? new Date();
  const { bots, error } = await listBots(supabase);
  if (error) return { considered: 0, ran: [], deferred: 0, error };
  const chosen = pick(bots, now).sort((a, b) => {
    const da = a.state.config.kind === 'director' ? 0 : 1;
    const db = b.state.config.kind === 'director' ? 0 : 1;
    return da - db || (a.state.lastRunAt ?? '').localeCompare(b.state.lastRunAt ?? '');
  });
  const ran: RunOutcome[] = [];
  let deferred = 0;
  for (const bot of chosen) {
    if (Date.now() - started > options.budgetMs) {
      deferred += 1;
      continue;
    }
    ran.push(await runBot(supabase, bot.state.config.id, { trigger: options.trigger, actorId: options.actorId, now, team: bots }));
  }
  return { considered: chosen.length, ran, deferred, error: null };
}

/** The scheduled round: every active bot whose cadence says it is due. */
export function dueBots(bots: StoredBot[], now: Date): StoredBot[] {
  return bots.filter((b) => isDue(b.state, now));
}

/** "Run the team now": every active bot, whatever its cadence. */
export function activeBots(bots: StoredBot[]): StoredBot[] {
  return bots.filter((b) => b.state.config.active);
}
