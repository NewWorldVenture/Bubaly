'use server';

// Marketing bots: create, edit, pause, remove and run them, and decide on what
// they drafted. Every action passes requireMarketingAdmin before it reads or
// writes anything. Running a bot writes drafts only; approving a draft marks it
// approved and nothing more, so publishing, sending and launching ads stay on
// the channel pages, one item at a time.

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMarketingAdmin, logMarketingAudit, marketingActionFailure } from '@/lib/marketing/admin';
import { refuseInput } from '@/lib/actions/refusal';
import { getTranslations } from '@/lib/i18n/server';
import { getBot, insertBot, removeBot, writeBotIfUnchanged } from '@/lib/marketing-bots/store';
import { activeBots, runBot, runBots } from '@/lib/marketing-bots/runner';
import { decideDraft, REVIEW_TABLES, type ReviewTable } from '@/lib/marketing-bots/review';
import { isBotId, newBotState, parseBotConfig, type ConfigInput } from '@/lib/marketing-bots/validate';
import { BOT_TEMPLATES } from '@/lib/marketing-bots/templates';
import type { BotKind } from '@/lib/marketing-bots/types';

const BOTS_PATH = '/admin/marketing/bots';
/** A manual team run stays inside the page's five-minute limit. */
const TEAM_BUDGET_MS = 200_000;

function s(fd: FormData, k: string): string | null {
  const v = String(fd.get(k) ?? '').trim();
  return v === '' ? null : v;
}

function configInput(fd: FormData): ConfigInput {
  return {
    name: s(fd, 'name'),
    kind: s(fd, 'kind'),
    goal: s(fd, 'goal'),
    audience: s(fd, 'audience'),
    tone: s(fd, 'tone'),
    platforms: fd.getAll('platforms').map(String),
    cadence: s(fd, 'cadence'),
    weekday: s(fd, 'weekday'),
    model: s(fd, 'model'),
    active: fd.get('active') === 'on',
    outputsPerRun: s(fd, 'outputs_per_run'),
    adBudgetCapDollars: s(fd, 'ad_budget_cap'),
    outputKind: s(fd, 'output_kind'),
  };
}

async function refuseConfig(problem: string): Promise<never> {
  const t = await getTranslations();
  const message =
    problem === 'name_required' ? t('adminMarketingBots.problemName')
    : problem === 'model_not_free' ? t('adminMarketingBots.problemModel')
    : t('adminMarketingBots.problemInvalid');
  refuseInput(message);
}

function botIdFrom(fd: FormData): string {
  const id = s(fd, 'id') ?? '';
  if (!isBotId(id)) refuseInput('Unknown bot.');
  return id;
}

export async function createBotAction(formData: FormData): Promise<void> {
  const { supabase, actorId, actorEmail } = await requireMarketingAdmin();
  const parsed = parseBotConfig(configInput(formData), { id: randomUUID(), now: new Date().toISOString(), actorId });
  if (!parsed.ok) await refuseConfig(parsed.problem);
  const config = parsed.ok ? parsed.config : null;
  if (!config) return;
  const { data, error } = await insertBot(supabase, newBotState(config), actorId);
  if (error || !data) marketingActionFailure('create the marketing bot', error ?? new Error('No marketing bot was created'));
  await logMarketingAudit(supabase, { actorId, actorEmail, action: 'marketing_bot.create', resource: 'marketing_bot', resourceId: config.id, metadata: { kind: config.kind, cadence: config.cadence, model: config.model } });
  revalidatePath(BOTS_PATH);
  redirect(`${BOTS_PATH}/${config.id}?notice=created`);
}

export async function updateBotAction(formData: FormData): Promise<void> {
  const { supabase, actorId, actorEmail } = await requireMarketingAdmin();
  const id = botIdFrom(formData);
  const { bot, error } = await getBot(supabase, id);
  if (error || !bot) marketingActionFailure('find the marketing bot', error ?? new Error('Marketing bot not found.'));
  if (!bot) return;
  const parsed = parseBotConfig({ ...configInput(formData), kind: bot.state.config.kind }, { id, now: new Date().toISOString(), actorId, previous: bot.state.config });
  if (!parsed.ok) await refuseConfig(parsed.problem);
  if (!parsed.ok) return;
  const written = await writeBotIfUnchanged(supabase, { ...bot.state, config: parsed.config }, bot.updatedAt, actorId);
  if (written.error || !written.updatedAt) marketingActionFailure('save the marketing bot', written.error ?? new Error('Marketing bot was not saved; it changed while you were editing. Reload and try again.'));
  await logMarketingAudit(supabase, { actorId, actorEmail, action: 'marketing_bot.update', resource: 'marketing_bot', resourceId: id, metadata: { cadence: parsed.config.cadence, active: parsed.config.active, model: parsed.config.model } });
  revalidatePath(BOTS_PATH);
  revalidatePath(`${BOTS_PATH}/${id}`);
  redirect(`${BOTS_PATH}/${id}?notice=saved`);
}

export async function setBotActiveAction(formData: FormData): Promise<void> {
  const { supabase, actorId, actorEmail } = await requireMarketingAdmin();
  const id = botIdFrom(formData);
  const active = formData.get('active') === 'true';
  const { bot, error } = await getBot(supabase, id);
  if (error || !bot) marketingActionFailure('find the marketing bot', error ?? new Error('Marketing bot not found.'));
  if (!bot) return;
  const written = await writeBotIfUnchanged(supabase, { ...bot.state, config: { ...bot.state.config, active } }, bot.updatedAt, actorId);
  if (written.error || !written.updatedAt) marketingActionFailure('update the marketing bot', written.error ?? new Error('Marketing bot was not saved.'));
  await logMarketingAudit(supabase, { actorId, actorEmail, action: active ? 'marketing_bot.resume' : 'marketing_bot.pause', resource: 'marketing_bot', resourceId: id });
  revalidatePath(BOTS_PATH);
  revalidatePath(`${BOTS_PATH}/${id}`);
}

export async function removeBotAction(formData: FormData): Promise<void> {
  const { supabase, actorId, actorEmail } = await requireMarketingAdmin();
  const id = botIdFrom(formData);
  if (formData.get('confirm') !== 'on') refuseInput('Tick the box to confirm removing this bot.');
  const { data, error } = await removeBot(supabase, id);
  if (error || !data) marketingActionFailure('remove the marketing bot', error ?? new Error('Marketing bot not found.'));
  await logMarketingAudit(supabase, { actorId, actorEmail, action: 'marketing_bot.remove', resource: 'marketing_bot', resourceId: id });
  revalidatePath(BOTS_PATH);
  redirect(`${BOTS_PATH}?notice=removed`);
}

/** Run one bot now. It writes drafts and nothing else. */
export async function runBotNowAction(formData: FormData): Promise<void> {
  const { supabase, actorId, actorEmail } = await requireMarketingAdmin();
  const id = botIdFrom(formData);
  const outcome = await runBot(supabase, id, { trigger: 'manual', actorId });
  await logMarketingAudit(supabase, { actorId, actorEmail, action: 'marketing_bot.run', resource: 'marketing_bot', resourceId: id, metadata: { status: outcome.status, drafts: outcome.drafts, error: outcome.error } });
  revalidatePath(BOTS_PATH);
  revalidatePath(`${BOTS_PATH}/review`);
  revalidatePath(`${BOTS_PATH}/${id}`);
  redirect(`${BOTS_PATH}/${id}?ran=${outcome.status}`);
}

/** Run every active bot now, the director first. */
export async function runTeamNowAction(): Promise<void> {
  const { supabase, actorId, actorEmail } = await requireMarketingAdmin();
  const summary = await runBots(supabase, (bots) => activeBots(bots), { trigger: 'manual', actorId, budgetMs: TEAM_BUDGET_MS });
  if (summary.error) marketingActionFailure('read the marketing bots', summary.error);
  const ok = summary.ran.filter((r) => r.status === 'ok').length;
  const drafts = summary.ran.reduce((n, r) => n + r.drafts, 0);
  await logMarketingAudit(supabase, { actorId, actorEmail, action: 'marketing_bot.run_team', resource: 'marketing_bot', metadata: { considered: summary.considered, ok, drafts, deferred: summary.deferred } });
  revalidatePath(BOTS_PATH);
  revalidatePath(`${BOTS_PATH}/review`);
  redirect(`${BOTS_PATH}?team=${ok}-${summary.ran.length}-${drafts}-${summary.deferred}`);
}

const STARTER_TEAM: BotKind[] = ['director', 'content', 'seo', 'aeo', 'social', 'email', 'ads', 'referral', 'analytics'];

/** One bot of each kind with its defaults, so the owner starts from a working team. */
export async function addStarterTeamAction(): Promise<void> {
  const { supabase, actorId, actorEmail } = await requireMarketingAdmin();
  const t = await getTranslations();
  const names: Record<BotKind, string> = {
    director: t('adminMarketingBots.starterDirector'),
    content: t('adminMarketingBots.starterContent'),
    seo: t('adminMarketingBots.starterSeo'),
    aeo: t('adminMarketingBots.starterAeo'),
    social: t('adminMarketingBots.starterSocial'),
    email: t('adminMarketingBots.starterEmail'),
    ads: t('adminMarketingBots.starterAds'),
    referral: t('adminMarketingBots.starterReferral'),
    analytics: t('adminMarketingBots.starterAnalytics'),
    custom: t('adminMarketingBots.kindCustom'),
  };
  let created = 0;
  for (const kind of STARTER_TEAM) {
    const parsed = parseBotConfig(
      { name: names[kind], kind, cadence: BOT_TEMPLATES[kind].defaultCadence, weekday: 1, active: true, outputsPerRun: 3, adBudgetCapDollars: 20 },
      { id: randomUUID(), now: new Date(Date.now() + created).toISOString(), actorId },
    );
    if (!parsed.ok) continue;
    const { data, error } = await insertBot(supabase, newBotState(parsed.config), actorId);
    if (error) console.error('[marketing-bots] starter bot not created', kind, error);
    if (data) created += 1;
  }
  if (created === 0) marketingActionFailure('create the starter team', new Error('No marketing bot was created'));
  await logMarketingAudit(supabase, { actorId, actorEmail, action: 'marketing_bot.starter_team', resource: 'marketing_bot', metadata: { created } });
  revalidatePath(BOTS_PATH);
  redirect(`${BOTS_PATH}?notice=starter`);
}

function reviewTarget(fd: FormData): { table: ReviewTable; id: string } {
  const table = s(fd, 'table') ?? '';
  const id = s(fd, 'draft_id') ?? '';
  if (!(REVIEW_TABLES as readonly string[]).includes(table) || !/^[0-9a-f-]{36}$/i.test(id)) refuseInput('Unknown draft.');
  return { table: table as ReviewTable, id };
}

async function decide(
  gate: Awaited<ReturnType<typeof requireMarketingAdmin>>,
  formData: FormData,
  decision: 'approved' | 'discarded',
): Promise<void> {
  const { supabase, actorId, actorEmail } = gate;
  const { table, id } = reviewTarget(formData);
  const result = await decideDraft(supabase, table, id, decision, actorId);
  if (result.error) marketingActionFailure('update the draft', result.error);
  if (result.ok) {
    await logMarketingAudit(supabase, { actorId, actorEmail, action: `marketing_bot.draft_${decision}`, resource: table, resourceId: id });
  }
  revalidatePath(`${BOTS_PATH}/review`);
  revalidatePath(BOTS_PATH);
}

/** Approve a draft. It is not published, sent or launched; that happens on its channel page. */
export async function approveDraftAction(formData: FormData): Promise<void> {
  const gate = await requireMarketingAdmin();
  await decide(gate, formData, 'approved');
}

export async function discardDraftAction(formData: FormData): Promise<void> {
  const gate = await requireMarketingAdmin();
  await decide(gate, formData, 'discarded');
}
