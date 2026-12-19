import type { Metadata } from 'next';
import Link from 'next/link';
import { formatDistanceToNow } from 'date-fns';
import { PenSquare, Sparkles, Wand2 } from 'lucide-react';
import { requireSocialPage } from '@/lib/social/access';
import { SOCIAL_SURFACES } from '@/lib/social/roles';
import { settle } from '@/lib/supabase/settle';
import { createServer } from '@/lib/supabase/server';
import { getPosts } from '@/lib/social/queries';
import { AI_KIND_LABELS, type AiGenerationKind } from '@/lib/social/ai-kinds';
import { PostsList } from '@/components/social/posts-list';
import { Card } from '@/components/ui/card';
import { getTranslations } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: `${t('dashboardSocialContentStudio.contentStudio')} · ${t('pageTitle.social')}` };
}
export const dynamic = 'force-dynamic';

export default async function ContentStudioPage() {
  const tr = await getTranslations();
  const { ctx, access } = await requireSocialPage(SOCIAL_SURFACES.pipeline);
  const familyId = ctx.active.familyId;
  const supabase = await createServer();
  const canCompose = SOCIAL_SURFACES.compose.some((p) => access.can(p));

  const [drafts, { data: generations }, { data: templates }] = await Promise.all([
    getPosts(familyId, ['draft']),
    // The caller's own generations, and not what they asked for: the list
    // renders the kind and the time alone, and the prompt was every member's
    // topic (up to 2,000 characters), read family-wide.
    settle(supabase.from('social_ai_generations').select('id, kind, model, status, created_at').eq('family_id', familyId).eq('user_id', ctx.user.id).order('created_at', { ascending: false }).limit(8)),
    settle(supabase.from('social_content_templates').select('id, name, kind').eq('family_id', familyId).is('deleted_at', null).limit(8)),
  ]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold">{tr('dashboardSocialContentStudio.contentStudio')}</h2>
          <p className="text-xs text-muted">{tr('dashboardSocialContentStudio.draftOnceGenerateWithAiTailor')}</p>
        </div>
        {canCompose && (
          <Link href="/dashboard/social/content-studio/new" className="inline-flex h-9 items-center gap-2 rounded-lg bg-brand px-3 text-sm font-medium text-brand-fg coarse:min-h-11">
            <PenSquare className="h-4 w-4" /> {tr('dashboardSocialContentStudio.newPost')}
          </Link>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <div>
            <h3 className="mb-2 text-sm font-semibold">{tr('dashboardSocialContentStudio.yourDrafts')}</h3>
            <PostsList posts={drafts} emptyLabel={tr('contentStudio.noDraftsYet')} />
          </div>
        </div>

        <div className="space-y-4">
          <Card>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Sparkles className="h-4 w-4 text-brand-text" /> {tr('dashboardSocialContentStudio.recentAiGenerations')}</h3>
            {(generations ?? []).length === 0 ? (
              <p className="text-xs text-muted">{tr('dashboardSocialContentStudio.aiGenerationHistoryWillAppearHere')}</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {(generations ?? []).map((g) => (
                  <li key={g.id} className="flex items-center justify-between gap-2 border-b border-border/50 pb-1.5">
                    <span className="truncate">{AI_KIND_LABELS[g.kind as AiGenerationKind] ?? g.kind}</span>
                    <span className="shrink-0 text-xs text-muted">{formatDistanceToNow(new Date(g.created_at))} ago</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Wand2 className="h-4 w-4 text-accent" /> {tr('dashboardSocialContentStudio.templates')}</h3>
            {(templates ?? []).length === 0 ? (
              <p className="text-xs text-muted">{tr('dashboardSocialContentStudio.noSavedTemplatesYet')}</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {(templates ?? []).map((t) => (
                  <li key={t.id} className="flex items-center justify-between">
                    <span>{t.name}</span>
                    <span className="text-xs capitalize text-muted">{t.kind}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
