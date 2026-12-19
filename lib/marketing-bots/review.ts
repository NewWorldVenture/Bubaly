import 'server-only';

// The review queue: every draft a bot wrote that nobody has approved or
// discarded yet. Approving does not publish, send or buy anything. It marks the
// draft as approved (content moves to "approved" in the pipeline) and the
// person then publishes, schedules, sends or launches it from that channel's own
// page, which is where each of those steps already asks.

import type { Json } from '@/lib/database.types';
import { settleAll } from '@/lib/supabase/settle';
import { GENERATED_BY } from './runner';
import type { DB } from './store';

export const REVIEW_TABLES = ['content', 'social', 'email', 'ad'] as const;
export type ReviewTable = (typeof REVIEW_TABLES)[number];

export type PendingDraft = {
  table: ReviewTable;
  id: string;
  botId: string | null;
  botName: string | null;
  title: string;
  detail: string;
  body: string;
  platform: string | null;
  suggestedDailyBudgetCents: number | null;
  createdAt: string;
};

const LIMIT = 50;

function meta(value: Json | null): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function bot(m: Record<string, unknown>): { botId: string | null; botName: string | null } {
  return {
    botId: typeof m.bot_id === 'string' ? m.bot_id : null,
    botName: typeof m.bot_name === 'string' ? m.bot_name : null,
  };
}

export async function listPendingDrafts(supabase: DB): Promise<{ drafts: PendingDraft[]; error: unknown | null }> {
  const [content, social, email, ads] = await settleAll([
    supabase.from('marketing_content_items').select('id, title, kind, body, metadata, created_at')
      .is('deleted_at', null).eq('status', 'review')
      .filter('metadata->>generated_by', 'eq', GENERATED_BY).filter('metadata->>review', 'eq', 'pending')
      .order('created_at', { ascending: false }).limit(LIMIT),
    supabase.from('marketing_social_posts').select('id, platform, content, link, metadata, created_at')
      .is('deleted_at', null).eq('status', 'draft')
      .filter('metadata->>generated_by', 'eq', GENERATED_BY).filter('metadata->>review', 'eq', 'pending')
      .order('created_at', { ascending: false }).limit(LIMIT),
    supabase.from('marketing_email_campaigns').select('id, subject, preview_text, body_html, metadata, created_at')
      .is('deleted_at', null).eq('status', 'draft')
      .filter('metadata->>generated_by', 'eq', GENERATED_BY).filter('metadata->>review', 'eq', 'pending')
      .order('created_at', { ascending: false }).limit(LIMIT),
    supabase.from('marketing_ad_campaigns').select('id, platform, name, objective, metadata, created_at')
      .is('deleted_at', null).eq('status', 'planned')
      .filter('metadata->>generated_by', 'eq', GENERATED_BY).filter('metadata->>review', 'eq', 'pending')
      .order('created_at', { ascending: false }).limit(LIMIT),
  ]);
  const error = content.error ?? social.error ?? email.error ?? ads.error;
  if (error) return { drafts: [], error };

  const drafts: PendingDraft[] = [
    ...(content.data ?? []).map((r) => {
      const m = meta(r.metadata);
      return { table: 'content' as const, id: r.id, ...bot(m), title: r.title, detail: r.kind, body: r.body ?? '', platform: null, suggestedDailyBudgetCents: null, createdAt: r.created_at };
    }),
    ...(social.data ?? []).map((r) => {
      const m = meta(r.metadata);
      return { table: 'social' as const, id: r.id, ...bot(m), title: r.content.slice(0, 80), detail: r.link ?? '', body: r.content, platform: r.platform, suggestedDailyBudgetCents: null, createdAt: r.created_at };
    }),
    ...(email.data ?? []).map((r) => {
      const m = meta(r.metadata);
      return { table: 'email' as const, id: r.id, ...bot(m), title: r.subject, detail: r.preview_text ?? '', body: htmlToText(r.body_html), platform: null, suggestedDailyBudgetCents: null, createdAt: r.created_at };
    }),
    ...(ads.data ?? []).map((r) => {
      const m = meta(r.metadata);
      const copy = meta((m.copy ?? null) as Json | null);
      const lines = ['headline', 'primaryText', 'callToAction', 'audience']
        .map((k) => (typeof copy[k] === 'string' && copy[k] ? String(copy[k]) : ''))
        .filter(Boolean);
      const budget = typeof m.suggested_daily_budget_cents === 'number' ? m.suggested_daily_budget_cents : null;
      return { table: 'ad' as const, id: r.id, ...bot(m), title: r.name, detail: r.objective ?? '', body: lines.join('\n\n'), platform: r.platform, suggestedDailyBudgetCents: budget, createdAt: r.created_at };
    }),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { drafts, error: null };
}

/** Our own escaped paragraphs back to text, for reading in the queue. */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .trim();
}

async function readMetadata(supabase: DB, table: ReviewTable, id: string): Promise<{ metadata: Json | null; found: boolean; error: unknown }> {
  const read =
    table === 'content' ? await supabase.from('marketing_content_items').select('metadata').eq('id', id).is('deleted_at', null).maybeSingle()
    : table === 'social' ? await supabase.from('marketing_social_posts').select('metadata').eq('id', id).is('deleted_at', null).maybeSingle()
    : table === 'email' ? await supabase.from('marketing_email_campaigns').select('metadata').eq('id', id).is('deleted_at', null).maybeSingle()
    : await supabase.from('marketing_ad_campaigns').select('metadata').eq('id', id).is('deleted_at', null).maybeSingle();
  return { metadata: read.data?.metadata ?? null, found: Boolean(read.data), error: read.error };
}

/**
 * Mark one bot draft approved or discarded. Only a draft a bot wrote and nobody
 * has decided on yet matches; anything else returns false. The update repeats
 * the "still pending" condition, so two clicks cannot both decide it.
 */
export async function decideDraft(
  supabase: DB,
  table: ReviewTable,
  id: string,
  decision: 'approved' | 'discarded',
  actorId: string,
): Promise<{ ok: boolean; error: unknown | null }> {
  const current = await readMetadata(supabase, table, id);
  if (current.error) return { ok: false, error: current.error };
  const m = meta(current.metadata);
  if (!current.found || m.generated_by !== GENERATED_BY || m.review !== 'pending') return { ok: false, error: null };
  const at = new Date().toISOString();
  const metadata = { ...m, review: decision, reviewed_by: actorId, reviewed_at: at } as unknown as Json;
  const archive = decision === 'discarded' ? { deleted_at: at } : {};

  const result =
    table === 'content'
      ? await supabase.from('marketing_content_items')
          .update({ metadata, updated_by: actorId, ...(decision === 'approved' ? { status: 'approved' } : archive) })
          .eq('id', id).is('deleted_at', null).filter('metadata->>review', 'eq', 'pending').select('id').maybeSingle()
      : table === 'social'
        ? await supabase.from('marketing_social_posts')
            .update({ metadata, ...archive })
            .eq('id', id).is('deleted_at', null).filter('metadata->>review', 'eq', 'pending').select('id').maybeSingle()
        : table === 'email'
          ? await supabase.from('marketing_email_campaigns')
              .update({ metadata, ...archive })
              .eq('id', id).is('deleted_at', null).filter('metadata->>review', 'eq', 'pending').select('id').maybeSingle()
          : await supabase.from('marketing_ad_campaigns')
              .update({ metadata, ...archive })
              .eq('id', id).is('deleted_at', null).filter('metadata->>review', 'eq', 'pending').select('id').maybeSingle();
  if (result.error) return { ok: false, error: result.error };
  return { ok: Boolean(result.data), error: null };
}

/** Where a person finishes an approved draft. */
export const CHANNEL_PAGE: Record<ReviewTable, string> = {
  content: '/admin/marketing/content',
  social: '/admin/marketing/social',
  email: '/admin/marketing/email',
  ad: '/admin/marketing/ads',
};
