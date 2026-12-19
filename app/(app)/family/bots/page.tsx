import type { Metadata } from 'next';
import Link from 'next/link';
import { Bot, ChevronRight, Network, Sparkles } from 'lucide-react';
import { getTranslations } from '@/lib/i18n/server';
import { roleLabel } from '@/lib/constants/roles';
import { firstName } from '@/lib/utils/format';
import { PageHeader } from '@/components/app/page-header';
import { SectionCard, MiniEmpty } from '@/components/family/shell';
import { ErrorState } from '@/components/ui/states';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/utils/cn';
import { listMemberBotsAction, type MemberBotView } from '@/app/(app)/family/bot-actions';
import { BotCharacter } from '@/components/member-bots/bot-character';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('navLabel.familyBots') };
}
export const dynamic = 'force-dynamic';

// Every member's own bot, one row each. A parent sees the whole family's; any
// other member sees their own (listMemberBotsAction filters, not this page).
export default async function FamilyBotsPage() {
  const t = await getTranslations();
  const res = await listMemberBotsAction();
  if (!res.ok) return <ErrorState message={res.error} />;
  const parent = res.viewerRole === 'parent';

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('navLabel.familyBots')}
        description={parent ? t('memberBots.pageDescription') : t('memberBots.pageDescriptionSelf')}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/family/members" className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3.5 py-2 text-sm font-semibold hover:bg-elevated">
              {t('navLabel.familyMembers')}
            </Link>
            <Link href="/family/access" className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3.5 py-2 text-sm font-semibold hover:bg-elevated">
              <Network className="h-4 w-4" aria-hidden /> {t('navLabel.accessMap')}
            </Link>
          </div>
        }
      />
      <SectionCard title={parent ? t('memberBots.everyonesBots') : t('memberBots.yourBot')}>
        {res.bots.length > 0 ? (
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {res.bots.map((view) => <BotRow key={view.member.id} view={view} t={t} />)}
          </ul>
        ) : <MiniEmpty icon={Bot} text={t('memberBots.noBots')} />}
      </SectionCard>
    </div>
  );
}

type T = Awaited<ReturnType<typeof getTranslations>>;

function BotRow({ view, t }: { view: MemberBotView; t: T }) {
  const { member, bot, rights, isSelf } = view;
  const name = firstName(member.displayName);
  const manageHref = `/family/bots/${member.id}`;
  // Where "Set up" leads: the member's own setup screen for themselves, or the
  // parent's setup of a child's or teen's bot that has no login of its own.
  // A member who signs in sets their bot up themselves, so a parent is shown
  // that it waits on them instead of a button.
  const ownSetupDue = isSelf && !bot.memberSetupAt;
  const waitingOnMember = !isSelf && member.hasLogin && !bot.memberSetupAt;
  const parentSetupDue = !isSelf && !member.hasLogin && !bot.personalizedAt && rights.personal;
  const setupHref = ownSetupDue
    ? '/bot-setup?next=/family/bots'
    : parentSetupDue ? `${manageHref}?setup=1&next=/family/bots` : null;

  let status: { label: string; cls: string } | null = null;
  if (bot.retiredAt) status = { label: t('memberBots.status.retired'), cls: 'bg-elevated text-muted' };
  else if (bot.paused) status = { label: t('memberBots.status.paused'), cls: 'bg-amber-500/15 text-amber-400' };
  else if (waitingOnMember) status = { label: t('memberBots.status.waitingFor', { name }), cls: 'bg-sky-500/15 text-sky-400' };
  else if (setupHref) status = { label: t('memberBots.status.notSetUp'), cls: 'bg-brand/15 text-brand-text' };

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-border bg-surface/40 p-4">
      <div className="flex items-start gap-3">
        <BotCharacter shape={bot.shape} color={bot.color} face={bot.avatar} imageUrl={view.imageUrl} size={60} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{bot.displayName}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
            <Avatar name={member.displayName} color={member.color} size={16} />
            <span className="truncate">
              {member.displayName}{isSelf && <> {t('memberBots.you')}</>} · {roleLabel(t, member.role)}
            </span>
          </p>
        </div>
        {status && <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold', status.cls)}>{status.label}</span>}
      </div>

      <dl className="grid gap-1.5 text-xs">
        <div className="flex gap-2">
          <dt className="w-24 shrink-0 text-muted">{t('memberBots.section.tone')}</dt>
          <dd className="font-medium">{t(`memberBots.tone.${bot.tone}`)}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-24 shrink-0 text-muted">{t('memberBots.section.levelShort')}</dt>
          <dd className="font-medium">{t(`memberBots.level.${bot.permissionLevel}`)}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-24 shrink-0 text-muted">{t('memberBots.section.focus')}</dt>
          <dd className="flex flex-wrap gap-1">
            {bot.focusAreas.length > 0
              ? bot.focusAreas.map((area) => (
                <span key={area} className="rounded-full border border-border bg-surface/20 px-2 py-0.5">{t(`memberBots.focus.${area}`)}</span>
              ))
              : <span className="text-muted">{t('memberBots.noFocusYet')}</span>}
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {setupHref && !bot.retiredAt && (
          <Link href={setupHref} className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-3 py-1.5 text-sm font-semibold text-brand-fg hover:brightness-95">
            <Sparkles className="h-3.5 w-3.5" aria-hidden /> {t('memberBots.setUp')}
          </Link>
        )}
        <Link href={manageHref} aria-label={t('memberBots.manageAria', { botName: bot.displayName })}
          className="inline-flex items-center gap-1 rounded-xl border border-border px-3 py-1.5 text-sm font-semibold hover:bg-elevated">
          {t('memberBots.manage')} <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </div>
    </li>
  );
}
