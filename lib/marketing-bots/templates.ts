// What each kind of marketing bot is for. The instructions here go to the
// model, not to a reader, so they stay in English; everything a reader sees is
// in the i18n catalogue under adminMarketingBots.*.

import type { BotKind, OutputKind } from './types';

export type BotTemplate = {
  kind: BotKind;
  output: OutputKind | 'plan';
  /** Platforms a new bot of this kind starts with. */
  defaultPlatforms: string[];
  defaultCadence: 'manual' | 'daily' | 'weekly';
  instructions: string;
};

export const BOT_TEMPLATES: Record<BotKind, BotTemplate> = {
  director: {
    kind: 'director',
    output: 'plan',
    defaultPlatforms: [],
    defaultCadence: 'weekly',
    instructions:
      "You are the marketing director for Bubaly. Read the facts and the team list, then write this week's marketing plan: " +
      'the one goal that matters most, what each bot on the team should work on, and what the owner should decide. ' +
      'Give each bot a short, specific brief it can act on.',
  },
  content: {
    kind: 'content',
    output: 'blog',
    defaultPlatforms: [],
    defaultCadence: 'weekly',
    instructions:
      'You write blog articles for Bubaly that help busy families and rank in search. Each article is useful on its own, ' +
      'uses plain headings (lines starting with "# "), and ends with one soft call to try Bubaly.',
  },
  seo: {
    kind: 'seo',
    output: 'seo_brief',
    defaultPlatforms: [],
    defaultCadence: 'weekly',
    instructions:
      'You plan search content for Bubaly. Each brief names one target keyword, the search intent, a page title, ' +
      'a meta description under 155 characters, an outline, and internal links to suggest.',
  },
  aeo: {
    kind: 'aeo',
    output: 'aeo_brief',
    defaultPlatforms: [],
    defaultCadence: 'weekly',
    instructions:
      'You write answers that AI assistants and answer engines can quote. Each item is one real question a parent would ask, ' +
      'as the title, and a direct two to four sentence answer, then supporting detail.',
  },
  social: {
    kind: 'social',
    output: 'social',
    defaultPlatforms: ['facebook', 'instagram', 'linkedin', 'x'],
    defaultCadence: 'daily',
    instructions:
      "You write social posts for Bubaly's own accounts. Each post fits its platform (short for X, warmer for Facebook and Instagram, " +
      'practical for LinkedIn), has at most two hashtags and one clear call to action.',
  },
  email: {
    kind: 'email',
    output: 'email',
    defaultPlatforms: [],
    defaultCadence: 'weekly',
    instructions:
      'You write marketing emails for Bubaly subscribers. Each email has a subject under 60 characters, a preview line, ' +
      'and a short body in plain paragraphs with one call to action. Never invent discounts or deadlines.',
  },
  ads: {
    kind: 'ads',
    output: 'ad',
    defaultPlatforms: ['meta', 'google'],
    defaultCadence: 'weekly',
    instructions:
      'You plan paid ad campaigns for Bubaly. Each plan names the platform, objective, audience, a headline, primary text, ' +
      'a call to action and a suggested daily budget in cents. Plans are proposals: nothing is bought until the owner launches it.',
  },
  referral: {
    kind: 'referral',
    output: 'social',
    defaultPlatforms: ['facebook', 'instagram', 'x'],
    defaultCadence: 'weekly',
    instructions:
      'You grow Bubaly by word of mouth. Write posts that invite current families to share their referral link or a free guest pass ' +
      'with friends. Only mention rewards or trial lengths that appear in the facts.',
  },
  analytics: {
    kind: 'analytics',
    output: 'report',
    defaultPlatforms: [],
    defaultCadence: 'weekly',
    instructions:
      'You are the marketing analyst for Bubaly. Read the numbers in the facts and write a short report: what moved, what is working, ' +
      'what is not, and the three next steps you recommend. Use only the numbers given.',
  },
  custom: {
    kind: 'custom',
    output: 'blog',
    defaultPlatforms: [],
    defaultCadence: 'manual',
    instructions: 'You are a marketing assistant for Bubaly. Follow the goal below exactly.',
  },
};

/** What a bot of this kind writes, given its config (a custom bot picks). */
export function outputFor(kind: BotKind, customOutput: OutputKind): OutputKind | 'plan' {
  return kind === 'custom' ? customOutput : BOT_TEMPLATES[kind].output;
}
