import type { Metadata } from 'next';
import Link from 'next/link';
import { Bot, Network, UsersRound, Settings, Cake } from 'lucide-react';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer } from '@/lib/supabase/server';
import { isManager, roleLabel, type MemberRole } from '@/lib/constants/roles';
import { PageHeader } from '@/components/app/page-header';
import { SectionCard, MiniEmpty } from '@/components/family/shell';
import { ErrorState } from '@/components/ui/states';
import { Avatar } from '@/components/ui/avatar';
import { fmtDate } from '@/lib/utils/format';
import { getTranslations } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('navLabel.familyMembers') };
}
export const dynamic = 'force-dynamic';

export default async function FamilyMembersPage() {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  const supabase = await createServer();
  const manager = isManager(ctx.active.role);

  const { data: members, error: membersError } = await supabase
    .from('family_members')
    .select('*')
    .eq('family_id', ctx.active.familyId)
    .eq('is_active', true)
    .order('created_at');

  // "No members yet." is LOGICALLY UNREACHABLE on a successful read, which is why
  // this guard matters more than a usual one. requireUserContext() resolves
  // ctx.active from a family_members row for THIS caller with is_active = true
  // (lib/supabase/auth.ts:118-126), provisioning and re-resolving when there is
  // none — so by the time this body runs the caller is an active member of
  // ctx.active.familyId. A correct read of the same table, same family, same
  // filter therefore returns at least one row, always. The empty branch could
  // only ever fire on `data === null`: the error nothing was reading. A parent
  // whose read is refused was being told their household is empty.
  if (membersError) {
    console.error('[family/members] member read failed', membersError);
    return <ErrorState message={t('familyMembers.couldNotLoadYourFamily')} />;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('familyMembers.familyMembers')}
        description={t('familyMembers.everyoneIn', { name: ctx.active.family.name })}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {/* Everyone has a bot of their own, so everyone gets the way to it;
                /family/bots shows a parent the whole family's, anyone else theirs. */}
            <Link href="/family/bots" className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3.5 py-2 text-sm font-semibold hover:bg-elevated">
              <Bot className="h-4 w-4" /> {t('navLabel.familyBots')}
            </Link>
            <Link href="/family/access" className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3.5 py-2 text-sm font-semibold hover:bg-elevated">
              <Network className="h-4 w-4" /> {t('navLabel.accessMap')}
            </Link>
            {manager && (
              <Link href="/dashboard/settings#members" className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-3.5 py-2 text-sm font-semibold text-white">
                <Settings className="h-4 w-4" /> {t('familyMembers.manageInvite')}
              </Link>
            )}
          </div>
        }
      />

      <SectionCard title={t('familyMembers.members')}>
        {members && members.length > 0 ? (
          <ul className="grid max-h-[40rem] gap-3 overflow-y-auto sm:grid-cols-2">
            {members.map((m) => (
              <li key={m.id} className="flex items-center gap-3 rounded-xl border border-border bg-surface/40 p-3">
                <Avatar name={m.display_name} color={m.color} size={44} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{m.display_name}{m.user_id === ctx.user.id && <span className="ml-1 text-xs text-muted">(you)</span>}</p>
                  <p className="text-xs text-muted">{roleLabel(t, m.role)}</p>
                  {m.birthday && <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted"><Cake className="h-3 w-3" /> {fmtDate(m.birthday, 'MMM d')}</p>}
                </div>
              </li>
            ))}
          </ul>
        ) : <MiniEmpty icon={UsersRound} text={t('members.noMembersYet')} />}
      </SectionCard>
    </div>
  );
}
