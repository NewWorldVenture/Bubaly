// app/(app)/dashboard/helpers/page.tsx — helper passes, the parents' side.
//
// A babysitter, a grandparent, a tutor or a house sitter is not a family
// member. A parent gives them a HELPER PASS here: a time-limited link to one
// card of household information and to the family's Chief of Staff, which
// answers from that card only. This page makes passes, shows the link once,
// lists what is upcoming, active and over, and shows each pass's log: when it
// was opened, what the helper asked, any emergency, their shift notes, and the
// questions waiting for an answer.
//
// Managers only (parents and adults), as RLS on the three tables already says.
// Reached from Trust → Access & Sharing; deliberately not in the sidebar.
import type { Metadata } from 'next';
import { ShieldCheck } from 'lucide-react';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer } from '@/lib/supabase/server';
import { settleAll, describeReadError } from '@/lib/supabase/settle';
import { isManager } from '@/lib/constants/roles';
import { getTranslations } from '@/lib/i18n/server';
import { PageHeader } from '@/components/app/page-header';
import { ErrorState } from '@/components/ui/states';
import { HelperPassManager, type ManagedPass } from '@/components/helpers/helper-pass-manager';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('helpers.pageTitleParents') };
}
export const dynamic = 'force-dynamic';

const PASS_LIMIT = 50;

export default async function HelperPassesPage() {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  const familyId = ctx.active.familyId;

  if (!isManager(ctx.active.role)) {
    return (
      <div className="space-y-5">
        <PageHeader title={t('helpers.pageTitleParents')} description={t('helpers.pageDescription')} />
        <p className="flex items-start gap-2 rounded-2xl border border-border bg-surface/40 p-4 text-sm text-muted">
          <ShieldCheck className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden /> {t('helpers.onlyParentsCanManage')}
        </p>
      </div>
    );
  }

  const supabase = await createServer();
  const [membersRes, passesRes] = await settleAll([
    supabase.from('family_members').select('id, display_name, role').eq('family_id', familyId).eq('is_active', true).order('display_name'),
    supabase
      .from('helper_passes')
      .select('id, template, helper_name, helper_contact, covered_member_ids, sections, starts_at, ends_at, code_word, parent_note, created_at, revoked_at, ended_by_helper_at, last_opened_at')
      .eq('family_id', familyId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(PASS_LIMIT),
  ]);
  if (membersRes.error || passesRes.error) {
    console.error('[dashboard/helpers] read failed', { members: describeReadError(membersRes.error), passes: describeReadError(passesRes.error) });
    return <ErrorState message={t('helpers.couldNotLoad')} />;
  }
  const passes = passesRes.data ?? [];
  const ids = passes.map((p) => p.id);

  const [eventsRes, questionsRes] = ids.length === 0
    ? [{ data: [], error: null }, { data: [], error: null }]
    : await settleAll([
      supabase
        .from('helper_pass_events')
        .select('id, pass_id, kind, topic, detail, created_at')
        .eq('family_id', familyId)
        .in('pass_id', ids)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(500),
      supabase
        .from('helper_pass_questions')
        .select('id, pass_id, question, answer, answered_at, created_at')
        .eq('family_id', familyId)
        .in('pass_id', ids)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(300),
    ]);
  if (eventsRes.error || questionsRes.error) {
    console.error('[dashboard/helpers] activity read failed', { events: describeReadError(eventsRes.error), questions: describeReadError(questionsRes.error) });
    return <ErrorState message={t('helpers.couldNotLoad')} />;
  }

  const members = membersRes.data ?? [];
  const nameById = new Map(members.map((m) => [m.id, m.display_name]));
  const managed: ManagedPass[] = passes.map((p) => ({
    id: p.id,
    template: p.template,
    helperName: p.helper_name,
    helperContact: p.helper_contact,
    children: p.covered_member_ids.map((id) => nameById.get(id)).filter((n): n is string => !!n),
    sections: p.sections,
    startsAt: p.starts_at,
    endsAt: p.ends_at,
    hasCodeWord: !!p.code_word,
    parentNote: p.parent_note,
    createdAt: p.created_at,
    revokedAt: p.revoked_at,
    endedByHelperAt: p.ended_by_helper_at,
    lastOpenedAt: p.last_opened_at,
    events: (eventsRes.data ?? []).filter((e) => e.pass_id === p.id)
      .map((e) => ({ id: e.id, kind: e.kind, topic: e.topic, detail: e.detail, at: e.created_at })),
    questions: (questionsRes.data ?? []).filter((q) => q.pass_id === p.id)
      .map((q) => ({ id: q.id, question: q.question, answer: q.answer, answeredAt: q.answered_at, createdAt: q.created_at })),
  }));

  const kids = members
    .filter((m) => m.role === 'teen' || m.role === 'child')
    .map((m) => ({ id: m.id, name: m.display_name }));

  return (
    <div className="space-y-5">
      <PageHeader title={t('helpers.pageTitleParents')} description={t('helpers.pageDescription')} />
      <HelperPassManager kids={kids} passes={managed} nowIso={new Date().toISOString()} />
    </div>
  );
}
