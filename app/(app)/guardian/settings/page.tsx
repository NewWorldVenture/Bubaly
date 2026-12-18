import type { Metadata } from 'next';
import { requireUserContext } from '@/lib/supabase/auth';
import { refuseGuest } from '@/lib/auth/guest-scope';
import { settle } from '@/lib/supabase/settle';
import { createServer } from '@/lib/supabase/server';
import { RoutingSettings } from '@/components/guardian/routing-settings';
import { GuardianNumberForm } from '@/components/guardian/guardian-number-form';
import { ScreeningPreferences } from '@/components/guardian/screening-preferences';
import type { ScreeningFamily, ScreeningMember, ScreeningStage } from '@/components/guardian/screening-preferences';
import { isManager } from '@/lib/constants/roles';
import { ErrorState } from '@/components/ui/states';
import type { RoutingProfile, RoutingProfileSource } from '@/lib/guardian/routing-form';
import { Settings, ArrowLeft } from 'lucide-react';
import { isTwilioConfigured } from '@/lib/guardian/twilio';
import { getTranslations } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: `${t('navLabel.settings')} · ${t('navLabel.aiCallGuardian')}` };
}
export const dynamic = 'force-dynamic';

export default async function GuardianSettingsPage() {
  const t = await getTranslations();
  const ctx = await requireUserContext(); refuseGuest(ctx, '/guardian/settings');
  const familyId = ctx.active.familyId;
  const memberId = ctx.active.member.id;
  const supabase = await createServer();

  // Both settled: the guardian-tables read was not, so a transport failure —
  // DNS, TCP, TLS, a timed-out fetch — rejected the batch and took the page to
  // the error boundary rather than degrading. See lib/supabase/settle.ts. The
  // error itself is kept, because the branch below turns on it.
  const role = ctx.active.role;
  const manages = isManager(role);
  const [{ data: profile, error: profileError }, { data: member }, familyMembersRead, familyProfilesRead] = await Promise.all([
    // Same cast, same erasure — see the note in guardian/contacts.
    settle<{ data: Record<string, unknown> | null; error: { message: string } | null }>(supabase.from('guardian_member_profiles')
      .select('*')
      .eq('family_id', familyId)
      .eq('member_id', memberId)
      .maybeSingle()),

    settle(supabase
      .from('family_members')
      .select('id, display_name')
      .eq('id', memberId)
      .maybeSingle()),

    // A manager also sees, and sets, everyone else's screening controls. Only
    // read for a manager: nobody else is shown them.
    manages
      ? settle<{ data: unknown; error: unknown }>(supabase.from('family_members')
        .select('id, display_name, role, is_active')
        .eq('family_id', familyId)
        .eq('is_active', true))
      : null,
    manages
      ? settle<{ data: unknown; error: unknown }>(supabase.from('guardian_member_profiles')
        .select('member_id, known_contacts_reach_directly, teen_unknown_callers_may_connect')
        .eq('family_id', familyId))
      : null,
  ]);

  const twilioEnabled = isTwilioConfigured();
  const guardianPhone = (profile as { guardian_phone?: string } | null)?.guardian_phone ?? null;
  const memberName = (member as { display_name?: string } | null)?.display_name ?? null;

  const Header = () => (
    <div className="flex items-center gap-3">
      <a href="/guardian" aria-label={t('guardian.aiCallGuardian')} className="rounded-lg p-1.5 text-muted hover:bg-surface transition">
        <ArrowLeft className="h-5 w-5" />
      </a>
      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand/15">
        <Settings className="h-5 w-5 text-brand-text" />
      </div>
      <div>
        <h1 className="text-xl font-bold leading-tight">{t('guardianSettings.guardianSettings')}</h1>
        <p className="text-sm text-muted">For {memberName ?? 'you'}</p>
      </div>
    </div>
  );

  // A failed profile read is not a member without a profile, and the difference
  // is the whole page. Dropping the error rendered every form below seeded from
  // the factory defaults — an unassigned guardian number and the default routing
  // — and Save then upserted those defaults over the family's real settings. So
  // say the read failed and render nothing that can be saved.
  if (profileError) {
    console.error('[guardian/settings] guardian_member_profiles read failed', { familyId, memberId, error: profileError });
    return (
      <div className="mx-auto max-w-2xl space-y-6 px-4 py-6">
        <Header />
        <ErrorState message={t('guardianSettings.couldnTLoadYourGuardianSettings')} />
      </div>
    );
  }

  const ownProfile = profile as { known_contacts_reach_directly?: boolean } | null;
  const screeningSelf = {
    stage: screeningStage(role),
    // No row yet is the column default: known contacts reach them directly.
    knownContactsReachDirectly: ownProfile?.known_contacts_reach_directly !== false,
    guardianPhone,
  };
  const screeningFamily = manages ? familyScreening(memberId, familyMembersRead, familyProfilesRead) : null;

  const profileSource: RoutingProfileSource = profile
    ? { status: 'ok', profile: profile as unknown as RoutingProfile }
    : { status: 'absent' };

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-6">
      <Header />

      {/* Guardian number — self-serve assignment */}
      <GuardianNumberForm
        memberId={memberId}
        initialPhone={guardianPhone}
        twilioEnabled={twilioEnabled}
      />

      <ScreeningPreferences self={screeningSelf} family={screeningFamily} />

      {/* ENV vars checklist */}
      <div className="rounded-2xl border border-border bg-surface/40 p-4 space-y-2">
        <h3 className="text-sm font-semibold">{t('guardianSettings.configuration')}</h3>
        <div className="space-y-1.5">
          {[
            { key: 'TWILIO_ACCOUNT_SID', set: !!process.env.TWILIO_ACCOUNT_SID },
            { key: 'TWILIO_AUTH_TOKEN', set: !!process.env.TWILIO_AUTH_TOKEN },
            { key: 'TWILIO_PHONE_NUMBER', set: !!process.env.TWILIO_PHONE_NUMBER },
            { key: 'ANTHROPIC_API_KEY or OPENAI_API_KEY', set: !!(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY) },
          ].map((item) => (
            <div key={item.key} className="flex items-center gap-2 text-xs">
              <span className={item.set ? 'text-emerald-400' : 'text-red-400'}>{item.set ? '✓' : '✗'}</span>
              <code className="text-muted">{item.key}</code>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted pt-1">
          {t('guardianSettings.twilioRoutesCallsToBubalyAn')}
        </p>
      </div>

      <RoutingSettings
        profile={profileSource}
        member={{ id: memberId, display_name: memberName ?? 'You' }}
      />
    </div>
  );
}

function screeningStage(role: string | null | undefined): ScreeningStage {
  if (role === 'child') return 'child';
  if (role === 'teen') return 'teen';
  return 'adult';
}

/**
 * Everyone in the family but the viewer (and guests, who have no Guardian
 * line), with their screening controls. Either read failing is a failed read,
 * not a family of nobody, and not a family on the defaults: a toggle shown on a
 * value the server never sent would be saved over the real one.
 */
function familyScreening(
  selfId: string,
  membersRead: { data: unknown; error: unknown } | null,
  profilesRead: { data: unknown; error: unknown } | null,
): ScreeningFamily {
  if (!membersRead || !profilesRead || membersRead.error || profilesRead.error
    || !Array.isArray(membersRead.data) || !Array.isArray(profilesRead.data)) {
    if (membersRead?.error || profilesRead?.error) {
      console.error('[guardian/settings] family screening read failed', { members: membersRead?.error, profiles: profilesRead?.error });
    }
    return { status: 'failed' };
  }
  type Row = { id?: unknown; display_name?: unknown; role?: unknown; is_active?: unknown };
  type ProfileRow = { member_id?: unknown; known_contacts_reach_directly?: unknown; teen_unknown_callers_may_connect?: unknown };
  const profiles = new Map((profilesRead.data as ProfileRow[]).map((p) => [p.member_id, p]));
  const members: ScreeningMember[] = (membersRead.data as Row[])
    .filter((m) => typeof m.id === 'string' && m.id !== selfId && m.is_active !== false && m.role !== 'guest')
    .map((m) => {
      const p = profiles.get(m.id);
      return {
        id: m.id as string,
        name: typeof m.display_name === 'string' && m.display_name ? m.display_name : '—',
        stage: screeningStage(typeof m.role === 'string' ? m.role : null),
        knownContactsReachDirectly: p?.known_contacts_reach_directly !== false,
        teenUnknownCallersMayConnect: p?.teen_unknown_callers_may_connect === true,
      };
    });
  return { status: 'ok', members };
}
