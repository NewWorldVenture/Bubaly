// Marketing bots: the shapes every other module in this folder shares.
//
// A bot is a saved configuration (what it is for, who it talks to, how often
// it runs, which free model it uses) plus a short history of its runs. It is
// stored as one `marketing_settings` row under the key `marketing_bot:<id>`, so
// adding bots needs no migration. A bot never publishes, sends or spends: every
// run writes DRAFTS into the existing marketing tables (content, social, email,
// ads), and a human approves and launches each one from the review queue and
// the channel pages.

export const BOT_KEY_PREFIX = 'marketing_bot:';

export const BOT_KINDS = [
  'director',
  'content',
  'seo',
  'aeo',
  'social',
  'email',
  'ads',
  'referral',
  'analytics',
  'custom',
] as const;
export type BotKind = (typeof BOT_KINDS)[number];

export const CADENCES = ['manual', 'daily', 'weekly'] as const;
export type Cadence = (typeof CADENCES)[number];

/** What a run writes. `report` stays on the bot; everything else is a draft row. */
export const OUTPUT_KINDS = ['blog', 'landing', 'seo_brief', 'aeo_brief', 'social', 'email', 'ad', 'report'] as const;
export type OutputKind = (typeof OUTPUT_KINDS)[number];

/** The platforms marketing_social_posts accepts that a bot may draft for. */
export const SOCIAL_PLATFORMS = ['facebook', 'instagram', 'linkedin', 'tiktok', 'x'] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

/** The platforms marketing_ad_campaigns accepts. */
export const AD_PLATFORMS = ['meta', 'google', 'linkedin', 'tiktok', 'x'] as const;
export type AdPlatform = (typeof AD_PLATFORMS)[number];

/** The free OpenRouter model Bubaly_Bot's own engine uses. */
export const DEFAULT_FREE_MODEL = 'nvidia/nemotron-3.5-super-vl:free';

export const MAX_OUTPUTS_PER_RUN = 5;
/** A planned ad's suggested budget never goes above this, whatever the bot says. */
export const MAX_AD_BUDGET_CAP_CENTS = 500_000;
/** How many runs a bot remembers. */
export const RUN_HISTORY = 20;

export type BotConfig = {
  id: string;
  name: string;
  kind: BotKind;
  /** What the bot is for, in the owner's words. */
  goal: string;
  audience: string;
  tone: string;
  /** Social platforms (social, referral) or ad platforms (ads) it drafts for. */
  platforms: string[];
  cadence: Cadence;
  /** 0 (Sunday) – 6, used when cadence is weekly. */
  weekday: number;
  model: string;
  active: boolean;
  outputsPerRun: number;
  /** Upper bound on a planned ad's suggested budget, in cents. Ads only. */
  adBudgetCapCents: number;
  /** For a custom bot: what it writes. */
  outputKind: OutputKind;
  createdAt: string;
  createdBy: string | null;
};

export type RunTrigger = 'manual' | 'schedule' | 'director';
export type RunStatus = 'ok' | 'failed' | 'skipped';

/** Why a run failed, as a code the page translates. Never provider text. */
export const RUN_ERRORS = ['not_configured', 'provider_error', 'empty_output', 'save_failed', 'grounding_failed'] as const;
export type RunError = (typeof RUN_ERRORS)[number];

export type BotRun = {
  id: string;
  trigger: RunTrigger;
  status: RunStatus;
  startedAt: string;
  finishedAt: string;
  drafts: number;
  model: string;
  error: RunError | null;
};

export type BotState = {
  config: BotConfig;
  runs: BotRun[];
  lastReport: string | null;
  lastRunAt: string | null;
  /** A brief the director left for this bot's next run. */
  pendingBrief: string | null;
  /** Set while a run holds the bot, so a second caller skips it. */
  claimedAt: string | null;
};
