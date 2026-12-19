// Turn what a model answered into draft rows. Pure, and deliberately suspicious:
// a free model's JSON is often wrapped in prose or a code fence, sometimes cut
// off, and it does not always keep to the platforms or the budget it was given.
// Every field is clamped, every link is held to bubaly.com, and a suggested ad
// budget never exceeds the cap the owner set on the bot.

import type { BotConfig, OutputKind } from './types';

export type ContentDraft = { table: 'content'; kind: 'blog' | 'landing' | 'seo_brief' | 'aeo_brief'; title: string; body: string };
export type SocialDraft = { table: 'social'; platform: string; content: string; link: string | null };
export type EmailDraft = { table: 'email'; subject: string; preview: string; bodyHtml: string };
export type AdDraft = {
  table: 'ad';
  platform: string;
  name: string;
  objective: string;
  dailyBudgetCents: number;
  copy: { audience: string; headline: string; primaryText: string; callToAction: string };
};
export type Draft = ContentDraft | SocialDraft | EmailDraft | AdDraft;

export type ParsedOutput = {
  drafts: Draft[];
  report: string | null;
  briefs: { botId: string; brief: string }[];
};

const LIMITS = { title: 200, body: 20_000, social: 2_200, subject: 150, preview: 200, email: 20_000, report: 20_000, short: 300 } as const;

function text(value: unknown, max: number): string {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max)
    : '';
}

/** The first balanced JSON object in a reply, ignoring fences and prose around it. */
export function extractJson(reply: string): unknown | null {
  const start = reply.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < reply.length; i += 1) {
    const c = reply[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(reply.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** Only links to Bubaly's own site survive. */
export function safeBubalyLink(value: unknown): string | null {
  const raw = text(value, 500);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase();
    if (host !== 'bubaly.com' && !host.endsWith('.bubaly.com')) return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Plain paragraphs to email HTML. The model's text is escaped; it never writes markup. */
export function paragraphsToHtml(body: string): string {
  return body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

function items(json: unknown): Record<string, unknown>[] {
  if (!json || typeof json !== 'object') return [];
  const list = (json as Record<string, unknown>).items;
  return Array.isArray(list) ? list.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object' && !Array.isArray(x)) : [];
}

function pickPlatform(value: unknown, allowed: string[]): string | null {
  const p = text(value, 20).toLowerCase();
  if (allowed.includes(p)) return p;
  if ((p === 'twitter' || p === 'x.com') && allowed.includes('x')) return 'x';
  if ((p === 'facebook' || p === 'instagram') && allowed.includes('meta')) return 'meta';
  return allowed[0] ?? null;
}

/** A reply that was not JSON still carries one usable article, titled by its first line. */
function fallbackArticle(reply: string): { title: string; body: string } | null {
  const body = text(reply.replace(/^```[a-z]*\s*|```\s*$/gi, ''), LIMITS.body);
  if (!body) return null;
  const first = body.split('\n').find((l) => l.trim()) ?? '';
  const title = text(first.replace(/^#+\s*/, ''), LIMITS.title);
  return title ? { title, body } : null;
}

export function parseBotOutput(
  output: OutputKind | 'plan',
  reply: string,
  config: Pick<BotConfig, 'outputsPerRun' | 'platforms' | 'adBudgetCapCents'>,
  teamIds: string[] = [],
): ParsedOutput {
  const json = extractJson(reply);
  const max = config.outputsPerRun;
  const result: ParsedOutput = { drafts: [], report: null, briefs: [] };

  if (output === 'plan' || output === 'report') {
    const report = json && typeof json === 'object' ? text((json as Record<string, unknown>).report, LIMITS.report) : '';
    result.report = report || text(reply, LIMITS.report) || null;
    if (output === 'plan' && json && typeof json === 'object') {
      const briefs = (json as Record<string, unknown>).briefs;
      const seen = new Set<string>();
      for (const b of Array.isArray(briefs) ? briefs : []) {
        if (!b || typeof b !== 'object') continue;
        const botId = text((b as Record<string, unknown>).bot, 60);
        const brief = text((b as Record<string, unknown>).brief, 1500);
        if (!brief || !teamIds.includes(botId) || seen.has(botId)) continue;
        seen.add(botId);
        result.briefs.push({ botId, brief });
      }
    }
    return result;
  }

  if (output === 'social') {
    for (const it of items(json).slice(0, max)) {
      const content = text(it.content, LIMITS.social);
      const platform = pickPlatform(it.platform, config.platforms);
      if (content && platform) result.drafts.push({ table: 'social', platform, content, link: safeBubalyLink(it.link) });
    }
    return result;
  }

  if (output === 'email') {
    for (const it of items(json).slice(0, max)) {
      const subject = text(it.subject, LIMITS.subject);
      const body = text(it.body, LIMITS.email);
      if (subject && body) result.drafts.push({ table: 'email', subject, preview: text(it.preview, LIMITS.preview), bodyHtml: paragraphsToHtml(body) });
    }
    return result;
  }

  if (output === 'ad') {
    for (const it of items(json).slice(0, max)) {
      const name = text(it.name, LIMITS.title) || text(it.headline, LIMITS.title);
      const platform = pickPlatform(it.platform, config.platforms);
      if (!name || !platform) continue;
      const asked = typeof it.dailyBudgetCents === 'number' && Number.isFinite(it.dailyBudgetCents) ? Math.trunc(it.dailyBudgetCents) : 0;
      result.drafts.push({
        table: 'ad',
        platform,
        name,
        objective: text(it.objective, 60) || 'awareness',
        dailyBudgetCents: Math.min(Math.max(0, asked), config.adBudgetCapCents),
        copy: {
          audience: text(it.audience, LIMITS.short),
          headline: text(it.headline, LIMITS.short),
          primaryText: text(it.primaryText, LIMITS.social),
          callToAction: text(it.callToAction, 60),
        },
      });
    }
    return result;
  }

  // Articles, landing copy and briefs.
  const parsed = items(json)
    .slice(0, max)
    .map((it) => ({ title: text(it.title, LIMITS.title), body: text(it.body, LIMITS.body) }))
    .filter((it) => it.title && it.body);
  const articles = parsed.length || json ? parsed : [fallbackArticle(reply)].filter((a): a is { title: string; body: string } => a !== null);
  for (const a of articles) result.drafts.push({ table: 'content', kind: output, title: a.title, body: a.body });
  return result;
}
