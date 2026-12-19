// Pure checks for marketing bot configs and stored state. No I/O, so the rules
// are tested directly (tests/marketing-bots.test.ts).

import { BOT_TEMPLATES } from './templates';
import {
  AD_PLATFORMS,
  BOT_KEY_PREFIX,
  BOT_KINDS,
  CADENCES,
  DEFAULT_FREE_MODEL,
  MAX_AD_BUDGET_CAP_CENTS,
  MAX_OUTPUTS_PER_RUN,
  OUTPUT_KINDS,
  RUN_ERRORS,
  RUN_HISTORY,
  SOCIAL_PLATFORMS,
  type BotConfig,
  type BotKind,
  type BotRun,
  type BotState,
  type Cadence,
  type OutputKind,
} from './types';

/** How long a claim holds before another caller may take the bot over. */
export const CLAIM_TTL_MS = 10 * 60 * 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Only OpenRouter's free variants: an id like `vendor/model:free`. Anything else
 * could bill the account, and the owner asked for free services only.
 */
export function isFreeModel(model: string): boolean {
  return /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*:free$/i.test(model) && model.length <= 120;
}

export function isBotId(id: string): boolean {
  return UUID.test(id);
}

export function botKey(id: string): string {
  return `${BOT_KEY_PREFIX}${id}`;
}

export function botIdFromKey(key: string): string | null {
  if (!key.startsWith(BOT_KEY_PREFIX)) return null;
  const id = key.slice(BOT_KEY_PREFIX.length);
  return isBotId(id) ? id : null;
}

export type ConfigInput = {
  name?: string | null;
  kind?: string | null;
  goal?: string | null;
  audience?: string | null;
  tone?: string | null;
  platforms?: string[] | null;
  cadence?: string | null;
  weekday?: string | number | null;
  model?: string | null;
  active?: boolean | null;
  outputsPerRun?: string | number | null;
  adBudgetCapDollars?: string | number | null;
  outputKind?: string | null;
};

export type ConfigProblem =
  | 'name_required'
  | 'kind_invalid'
  | 'model_not_free'
  | 'cadence_invalid'
  | 'output_invalid';

function clean(value: string | null | undefined, max: number): string {
  return (value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
}

function intIn(value: string | number | null | undefined, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function isKind(value: string): value is BotKind {
  return (BOT_KINDS as readonly string[]).includes(value);
}

function platformsFor(kind: BotKind, requested: string[]): string[] {
  const allowed: readonly string[] = kind === 'ads' ? AD_PLATFORMS : kind === 'social' || kind === 'referral' ? SOCIAL_PLATFORMS : [];
  if (allowed.length === 0) return [];
  const picked = [...new Set(requested.filter((p) => allowed.includes(p)))];
  return picked.length ? picked : BOT_TEMPLATES[kind].defaultPlatforms;
}

/**
 * Build a config from form input. `previous` keeps the identity fields of an
 * edited bot; a new bot gets `id`, `now` and `actorId`.
 */
export function parseBotConfig(
  input: ConfigInput,
  identity: { id: string; now: string; actorId: string | null; previous?: BotConfig | null },
): { ok: true; config: BotConfig } | { ok: false; problem: ConfigProblem } {
  const name = clean(input.name, 80);
  if (!name) return { ok: false, problem: 'name_required' };
  const kindRaw = clean(input.kind, 20) || identity.previous?.kind || '';
  if (!isKind(kindRaw)) return { ok: false, problem: 'kind_invalid' };
  const kind = kindRaw;
  const model = clean(input.model, 120) || DEFAULT_FREE_MODEL;
  if (!isFreeModel(model)) return { ok: false, problem: 'model_not_free' };
  const cadenceRaw = clean(input.cadence, 10) || BOT_TEMPLATES[kind].defaultCadence;
  if (!(CADENCES as readonly string[]).includes(cadenceRaw)) return { ok: false, problem: 'cadence_invalid' };
  const outputRaw = clean(input.outputKind, 20) || 'blog';
  if (!(OUTPUT_KINDS as readonly string[]).includes(outputRaw)) return { ok: false, problem: 'output_invalid' };
  const capDollars = intIn(input.adBudgetCapDollars, 0, MAX_AD_BUDGET_CAP_CENTS / 100, 50);

  return {
    ok: true,
    config: {
      id: identity.previous?.id ?? identity.id,
      name,
      kind,
      goal: clean(input.goal, 1200),
      audience: clean(input.audience, 400),
      tone: clean(input.tone, 200),
      platforms: platformsFor(kind, input.platforms ?? []),
      cadence: cadenceRaw as Cadence,
      weekday: intIn(input.weekday, 0, 6, 1),
      model,
      active: input.active ?? true,
      outputsPerRun: intIn(input.outputsPerRun, 1, MAX_OUTPUTS_PER_RUN, 3),
      adBudgetCapCents: kind === 'ads' ? capDollars * 100 : 0,
      outputKind: outputRaw as OutputKind,
      createdAt: identity.previous?.createdAt ?? identity.now,
      createdBy: identity.previous?.createdBy ?? identity.actorId,
    },
  };
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function readRun(value: unknown): BotRun | null {
  if (!value || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  const id = str(r.id);
  const startedAt = str(r.startedAt);
  if (!id || !startedAt) return null;
  const status = r.status === 'ok' || r.status === 'failed' || r.status === 'skipped' ? r.status : 'failed';
  const trigger = r.trigger === 'schedule' || r.trigger === 'director' ? r.trigger : 'manual';
  const error = (RUN_ERRORS as readonly string[]).includes(String(r.error)) ? (r.error as BotRun['error']) : null;
  return {
    id,
    trigger,
    status,
    startedAt,
    finishedAt: str(r.finishedAt) ?? startedAt,
    drafts: typeof r.drafts === 'number' && Number.isFinite(r.drafts) ? Math.max(0, Math.trunc(r.drafts)) : 0,
    model: str(r.model) ?? '',
    error,
  };
}

/**
 * Read a stored bot. Tolerant: a field an older version did not write gets its
 * default, and anything that cannot be a bot reads as null rather than throwing.
 */
export function readBotState(key: string, value: unknown): BotState | null {
  const id = botIdFromKey(key);
  if (!id || !value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const c = (v.config && typeof v.config === 'object' ? v.config : {}) as Record<string, unknown>;
  const parsed = parseBotConfig(
    {
      name: str(c.name),
      kind: str(c.kind),
      goal: str(c.goal),
      audience: str(c.audience),
      tone: str(c.tone),
      platforms: Array.isArray(c.platforms) ? c.platforms.filter((p): p is string => typeof p === 'string') : [],
      cadence: str(c.cadence),
      weekday: typeof c.weekday === 'number' ? c.weekday : null,
      model: str(c.model),
      active: c.active !== false,
      outputsPerRun: typeof c.outputsPerRun === 'number' ? c.outputsPerRun : null,
      adBudgetCapDollars: typeof c.adBudgetCapCents === 'number' ? Math.floor(c.adBudgetCapCents / 100) : null,
      outputKind: str(c.outputKind),
    },
    { id, now: str(c.createdAt) ?? new Date(0).toISOString(), actorId: str(c.createdBy) },
  );
  if (!parsed.ok) return null;
  const runs = Array.isArray(v.runs) ? v.runs.map(readRun).filter((r): r is BotRun => r !== null).slice(0, RUN_HISTORY) : [];
  return {
    config: { ...parsed.config, id },
    runs,
    lastReport: str(v.lastReport),
    lastRunAt: str(v.lastRunAt),
    pendingBrief: str(v.pendingBrief),
    claimedAt: str(v.claimedAt),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a scheduled run should start now. A little under the cadence, so a
 * daily cron that fires a few minutes early still counts the day.
 */
export function isDue(state: BotState, now: Date): boolean {
  const { config } = state;
  if (!config.active || config.cadence === 'manual') return false;
  const last = state.lastRunAt ? Date.parse(state.lastRunAt) : Number.NaN;
  const since = Number.isFinite(last) ? now.getTime() - last : Number.POSITIVE_INFINITY;
  if (config.cadence === 'daily') return since >= 20 * 60 * 60 * 1000;
  return now.getUTCDay() === config.weekday && since >= 6 * DAY_MS;
}

/** Whether another caller holds the bot right now. */
export function isClaimed(state: BotState, now: Date): boolean {
  if (!state.claimedAt) return false;
  const at = Date.parse(state.claimedAt);
  return Number.isFinite(at) && now.getTime() - at < CLAIM_TTL_MS;
}

/** A finished run joins the front of the history, which keeps its last RUN_HISTORY. */
export function withRun(state: BotState, run: BotRun, extra: Partial<Pick<BotState, 'lastReport' | 'pendingBrief'>> = {}): BotState {
  return {
    ...state,
    ...extra,
    runs: [run, ...state.runs].slice(0, RUN_HISTORY),
    lastRunAt: run.status === 'skipped' ? state.lastRunAt : run.startedAt,
    claimedAt: null,
  };
}

/** The stored form of a bot. */
export function toStoredValue(state: BotState): Record<string, unknown> {
  return {
    config: state.config,
    runs: state.runs,
    lastReport: state.lastReport,
    lastRunAt: state.lastRunAt,
    pendingBrief: state.pendingBrief,
    claimedAt: state.claimedAt,
  };
}

/** A new bot of a kind, with its template's defaults, for the create form. */
export function newBotState(config: BotConfig): BotState {
  return { config, runs: [], lastReport: null, lastRunAt: null, pendingBrief: null, claimedAt: null };
}
