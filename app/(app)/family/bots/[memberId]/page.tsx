import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { getTranslations } from '@/lib/i18n/server';
import { safeInternalRedirect } from '@/lib/auth/redirect';
import { firstName } from '@/lib/utils/format';
import { isUuid } from '@/lib/utils/validation';
import { PageHeader } from '@/components/app/page-header';
import { ErrorState } from '@/components/ui/states';
import { BotEditorScreen } from '@/components/member-bots/bot-editor';
import { getMemberBotAction } from '@/app/(app)/family/bot-actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('navLabel.familyBots') };
}
export const dynamic = 'force-dynamic';

// One member's bot: its editor, or (?setup=1) the first-time setup a parent
// walks through for a child or teen who has no login of their own. Whether the
// viewer may open it at all is getMemberBotAction's answer (the member
// themselves or a parent), and every control on it is the policy's.
export default async function MemberBotPage({
  params,
  searchParams,
}: {
  params: Promise<{ memberId: string }>;
  searchParams: Promise<{ setup?: string; next?: string }>;
}) {
  const t = await getTranslations();
  const { memberId } = await params;
  const { setup, next } = await searchParams;
  const back = (
    <Link href="/family/bots" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-text hover:underline">
      <ArrowLeft className="h-4 w-4" aria-hidden /> {t('memberBots.backToBots')}
    </Link>
  );
  // Not a member id at all: answered as the action answers one it cannot find,
  // before a read that would fail on it.
  if (!isUuid(memberId)) return <div className="space-y-4">{back}<ErrorState message={t('memberBots.notFound')} /></div>;

  const res = await getMemberBotAction(memberId);
  if (!res.ok) return <div className="space-y-4">{back}<ErrorState message={res.error} /></div>;
  const { view } = res;
  const mode = setup === '1' && !view.bot.retiredAt ? 'setup' : 'edit';
  // `next` arrives in the address bar, so it is held to the same rule as a
  // sign-in redirect: a path on this site, or the bots page.
  const nextHref = safeInternalRedirect(typeof next === 'string' ? next : null, '/family/bots');
  const name = firstName(view.member.displayName);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {back}
      <PageHeader
        title={mode === 'setup'
          ? t('memberBots.setupTitle', { name })
          : view.isSelf ? t('memberBots.yourBot') : t('memberBots.editTitle', { name })}
        description={mode === 'setup' ? t('memberBots.setupDescription', { name }) : t('memberBots.editDescription')}
      />
      <BotEditorScreen initial={view} mode={mode} next={nextHref} />
    </div>
  );
}
