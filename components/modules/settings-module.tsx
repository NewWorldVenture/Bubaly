'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
// FileJson is the privacy export's; Gift and X are the referral panel's. Both
// sets are still rendered, so the icon import is a union.
import { Users, Mail, Trash2, Plus, Check, Pencil, User, Lock, RefreshCw, Compass, Bot, FileJson, Gift, X } from 'lucide-react';
import { DEFAULT_REFERRAL_CONFIG, type ReferralConfig } from '@/lib/referrals/core';
import { useFormat } from '@/components/i18n/use-format';
import { useApp } from '@/components/app/app-context';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { PageHeader } from '@/components/app/page-header';
import { AiInsight } from '@/components/ai/ai-insight';
import { AISettingsPanel } from '@/components/settings/ai-settings';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar } from '@/components/ui/avatar';
import { AvatarPicker } from '@/components/ui/avatar-picker';
import { PhoneInput } from '@/components/ui/phone-input';
import { guessDialCodeFromPhone, extractLocalNumber, COUNTRY_DIAL_CODES } from '@/lib/utils/phone';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select } from '@/components/ui/input';
import { ROLE_LABEL_KEYS, assignableMemberRoles, isAdmin, isManager, roleLabel, rolesForAKidLogin } from '@/lib/constants/roles';
import { settle } from '@/lib/supabase/settle';
import {
  DASHBOARD_VIEWS, dashboardLabel, dashboardIcon, DASHBOARD_DESCRIPTION_KEYS, type DashboardView,
} from '@/lib/constants/dashboards';
import { setDefaultDashboardAction, updateMyProfileAction } from '@/app/(app)/actions';
import { removeFamilyMemberAction, updateFamilyMemberAction } from '@/app/(app)/family/member-actions';
import { PendingInvites } from '@/components/family/pending-invites';
import { splitFullName } from '@/lib/onboarding/profile';
import { cn } from '@/lib/utils/cn';
import { CalendarSyncPanel } from '@/components/dashboard/calendar-sync-panel';
import { AppLockSettings } from '@/components/settings/app-lock-settings';
import { SecurityPanel } from '@/components/settings/security-panel';
import { PrivacyCenter } from '@/components/settings/privacy-center';
import { NavigationChoices } from '@/components/settings/navigation-choices';
import { NotificationEmailPreference } from '@/components/settings/notification-email-preference';
import { InviteForm } from '@/components/family/invite-form';
import type { Tables } from '@/lib/database.types';
import type { MemberRole } from '@/lib/database.types';
import { navLabel } from '@/lib/i18n/nav-label';
import { useTranslations } from '@/components/i18n/locale-provider';

const SETTINGS_TABS = [
  { id: 'profile', labelKey: 'settingsModule.tabProfile', icon: User },
  { id: 'family', labelKey: 'settingsModule.tabFamily', icon: Users },
  { id: 'ai', labelKey: 'settingsModule.tabAi', icon: Bot },
  { id: 'navigation', labelKey: 'settingsModule.tabNavigation', icon: Compass },
  { id: 'notifications', labelKey: 'notifications.notifications', icon: Mail },
  { id: 'calendar', labelKey: 'settingsModule.tabCalendar', icon: RefreshCw },
  { id: 'security', labelKey: 'settingsModule.tabSecurity', icon: Lock },
  { id: 'privacy', labelKey: 'settingsModule.tabPrivacy', icon: FileJson },
] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number]['id'];

// Map legacy/deep-link hashes (#members, #app-lock, #families, #sync) onto tabs
// so existing links keep working, and round-trip the active tab through the URL
// hash so it survives the window.location.reload() that some save actions do.
const TAB_BY_HASH: Record<string, SettingsTab> = {
  profile: 'profile', dashboard: 'profile',
  family: 'family', members: 'family', families: 'family',
  ai: 'ai', bubaly: 'ai', autonomy: 'ai',
  navigation: 'navigation', 'navigation-choices': 'navigation', sidebar: 'navigation',
  notifications: 'notifications',
  calendar: 'calendar', sync: 'calendar',
  security: 'security', 'app-lock': 'security', 'two-step': 'security',
  privacy: 'privacy', 'privacy-center': 'privacy', export: 'privacy',
};
const HASH_BY_TAB: Record<SettingsTab, string> = {
  profile: 'profile', family: 'members', ai: 'ai', navigation: 'navigation', notifications: 'notifications', calendar: 'calendar', security: 'app-lock', privacy: 'privacy',
};

export function SettingsModule({ referralConfig }: { referralConfig?: ReferralConfig } = {}) {
  const t = useTranslations();
  const { fmtMoney } = useFormat();
  const { family, members, refreshMembers, role, userId, userEmail, defaultDashboard } = useApp();
  const admin = isAdmin(role);
  const { success, error: toastError } = useToast();
  const [inviteOpen, setInviteOpen] = useState(false);
  // Bumped after an invite is sent, so the pending list shows it.
  const [pendingInvitesKey, setPendingInvitesKey] = useState(0);
  // M39 — after a member invite goes out, offer the next natural ask: another
  // family. Amounts come from the referral config the page resolved (defaults
  // otherwise), never typed here.
  const [showReferralCta, setShowReferralCta] = useState(false);
  const referral = referralConfig ?? DEFAULT_REFERRAL_CONFIG;
  const [editMember, setEditMember] = useState<Tables<'family_members'> | null>(null);
  const [savingFamily, setSavingFamily] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [dashboardView, setDashboardView] = useState<DashboardView>(defaultDashboard);
  const [savingDashboard, setSavingDashboard] = useState(false);
  const [tab, setTab] = useState<SettingsTab>('profile');

  // Seed the active tab from the URL hash on mount (deep links + reload survival).
  useEffect(() => {
    const h = window.location.hash.replace(/^#/, '').toLowerCase();
    if (h && TAB_BY_HASH[h]) setTab(TAB_BY_HASH[h]);
  }, []);

  function changeTab(next: SettingsTab) {
    setTab(next);
    // replaceState (not a navigation) keeps the tab in the URL without scrolling
    // or adding history entries, and persists it across save-triggered reloads.
    window.history.replaceState(null, '', `#${HASH_BY_TAB[next]}`);
  }

  const selfMember = members.find((m) => m.user_id === userId);

  // Account profile (name + phone) live in `profiles`, not in useApp() — load it
  // once so the form prefills the values captured during onboarding.
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [profileError, setProfileError] = useState(false);
  const [profileReloadKey, setProfileReloadKey] = useState(0);
  const [profileForm, setProfileForm] = useState({ firstName: '', lastName: '', phone: '', avatarUrl: '' });
  useEffect(() => {
    let active = true;
    (async () => {
      const supabase = createClient();
      const { data, error } = await supabase.from('profiles').select('full_name, phone, avatar_url').eq('id', userId).maybeSingle();
      if (!active) return;
      // A dropped read error here is destructive: the form would prefill a BLANK
      // phone/avatar, and saveUserProfile writes `phone`/`avatar_url` unconditionally
      // — so a Save after a transient read failure silently WIPES the user's real
      // phone number and avatar. On error, keep the form disabled (Save gated on
      // profileLoaded) and surface a retry instead of presenting blanks as truth.
      if (error) {
        setProfileError(true);
        setProfileLoaded(false);
        return;
      }
      const { firstName, lastName } = splitFullName(data?.full_name ?? selfMember?.display_name ?? '');
      setProfileForm({ firstName, lastName, phone: data?.phone ?? '', avatarUrl: data?.avatar_url ?? '' });
      setProfileError(false);
      setProfileLoaded(true);
    })();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, profileReloadKey]);

  // Pre-select the country dial code from the stored E.164 number (PhoneInput
  // falls back to its own locale guess when there's no saved number).
  const savedDialCode = guessDialCodeFromPhone(profileForm.phone);
  const savedCountryCode = COUNTRY_DIAL_CODES.find((c) => c.dialCode === savedDialCode)?.code;

  async function chooseDashboard(view: DashboardView) {
    if (view === dashboardView || savingDashboard) return;
    const previous = dashboardView;
    setDashboardView(view);
    setSavingDashboard(true);
    // A rejected action (the network dropped) is answered like a refusal. Left
    // uncaught it kept the unsaved choice ticked and both buttons disabled.
    const res = await setDefaultDashboardAction(view).catch(() => null);
    setSavingDashboard(false);
    if (!res?.ok) {
      setDashboardView(previous);
      return toastError(res ? res.error ?? 'Could not update dashboard' : t('errors.thatChangeWasNotSaved'));
    }
    success(t('settingsModule.defaultDashboardUpdated'));
  }

  async function saveProfile(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Never write when the profile never loaded — the form holds blanks, not the
    // user's saved values, so a submit here would wipe phone/avatar (see load effect).
    if (!profileLoaded) return;
    setSavingProfile(true);
    // Caught for the same reason as the dashboard choice above: a rejected
    // action left Save spinning for good, with nothing said.
    const res = await updateMyProfileAction(profileForm).catch(() => null);
    setSavingProfile(false);
    if (!res) return toastError(t('errors.thatChangeWasNotSaved'));
    if (!res.ok) return toastError(res.error ?? 'Could not update profile');
    success(t('settingsModule.profileUpdated'));
    // The save also renames this user's member row (saveUserProfile), and the
    // roster is state nothing else refreshes, so the Family tab kept the old name.
    void refreshMembers();
  }

  async function saveFamilyName(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const name = String(form.get('name') ?? '').trim();
    if (!name) return toastError(t('settingsModule.nameIsRequired'));
    setSavingFamily(true);
    const supabase = createClient();
    const { data: rows, error } = await supabase.from('families').update({ name }).eq('id', family.id).select('id');
    setSavingFamily(false);
    if (error) return toastError(describeDbError(error));
    if (wroteNoRows(rows)) return toastError(t('errors.thatChangeWasNotSaved'));
    success(t('settingsModule.familyNameUpdated'));
    // `family` comes from the server layout and nothing here refreshes it, so
    // the box fell back to the old name on returning to this tab and the
    // sidebar kept it. Reloaded as the member saves below are; the URL hash
    // keeps this tab open.
    window.location.reload();
  }

  async function removeMember(memberId: string) {
    if (!confirm(t('settingsModule.removeThisMemberFromThe'))) return;
    // See family-module: manager-gated, and RLS filters the UPDATE rather than
    // refusing it, so a removal a non-manager attempted was reported as done.
    // The `window.location.reload()` below made that especially convincing — the
    // member came back, with no message saying why. The server action also
    // switches off a removed child's PIN login and forgets their location
    // (their last position and location history leave with them).
    const res = await removeFamilyMemberAction({ memberId }).catch(() => null);
    if (!res) return toastError(t('errors.thatChangeWasNotSaved'));
    if (!res.ok) return toastError(res.error);
    // Said instead of the reload, and as an error: the member is gone, but
    // their login is still live and someone has to know. The reload was the
    // only roster refresh here (family_members is not published), so each
    // warning re-reads the list itself, or the removed member stays on it.
    if (res.loginRevocation === 'failed') { toastError(t('familyModule.removedButLoginStillActive')); void refreshMembers(); return; }
    // Likewise a last position that could not be cleared: it may still be on
    // the family map, and nothing scheduled clears it (the retention sweep
    // that would is held, pending the owner's decision).
    if (!res.locationForgotten) { toastError(t('familyModule.removedButLocationStillVisible')); void refreshMembers(); return; }
    // And a pending invite to them that could not be revoked would let them
    // straight back in; the Pending invites list below can revoke it by hand.
    if (!res.invitesRevoked) { toastError(t('familyModule.removedButInviteStillOpen')); void refreshMembers(); return; }
    // And their bot, which could not be confirmed paused and retired, may
    // still be running for someone who has left.
    if (!res.botRetired) { toastError(t('familyModule.removedButBotStillActive')); void refreshMembers(); return; }
    success(t('settingsModule.memberRemoved'));
    window.location.reload();
  }

  const activeMembers = members.filter((m) => m.is_active);

  return (
    <div className="module-page">
      <PageHeader title={t('settings.settings')} description={t('settingsModule.manageYourProfileFamilyAnd')} action={<AiInsight kind="settings" />} />

      {/* Tab switcher */}
      <div className="tab-bar" role="tablist" aria-label={t('settings.settingsSections')}>
        {SETTINGS_TABS.map(({ id, labelKey, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => changeTab(id)}
            className={cn('tab-item inline-flex items-center gap-1.5', tab === id ? 'tab-item-active' : 'tab-item-inactive')}
          >
            <Icon className="h-4 w-4" />
            {t(labelKey)}
          </button>
        ))}
      </div>

      {/* Profile tab */}
      {tab === 'profile' && (<>
      {/* Profile */}
      <Card>
        <h2 className="mb-4 text-base font-semibold">{t('settings.yourProfile')}</h2>
        {profileError && (
          <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger">
            <span className="min-w-0 flex-1">{t('settings.couldntLoadYourProfileEditingIs')}</span>
            <button
              type="button"
              onClick={() => { setProfileError(false); setProfileReloadKey((k) => k + 1); }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-danger/40 px-3 py-1.5 font-medium hover:bg-danger/10"
            >
              <RefreshCw className="h-3.5 w-3.5" /> {t('settings.tryAgain')}
            </button>
          </div>
        )}
        <form onSubmit={saveProfile} className="space-y-4">
          {profileLoaded && (
            <AvatarPicker
              defaultValue={profileForm.avatarUrl}
              displayName={`${profileForm.firstName} ${profileForm.lastName}`.trim()}
              onChange={(url) => setProfileForm((f) => ({ ...f, avatarUrl: url }))}
            />
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t('settings.firstName')} required>
              {(id) => (
                <Input id={id} value={profileForm.firstName}
                  onChange={(e) => setProfileForm((f) => ({ ...f, firstName: e.target.value }))}
                  placeholder={t('settings.jordan')} disabled={!profileLoaded} />
              )}
            </Field>
            <Field label={t('settings.lastName')} required>
              {(id) => (
                <Input id={id} value={profileForm.lastName}
                  onChange={(e) => setProfileForm((f) => ({ ...f, lastName: e.target.value }))}
                  placeholder={t('settings.rivera')} disabled={!profileLoaded} />
              )}
            </Field>
            <Field label={t('settings.contactPhone')} hint={t('settingsModule.optional')}>
              {() => (
                profileLoaded ? (
                  <PhoneInput
                    defaultDialCode={savedDialCode}
                    defaultCountryCode={savedCountryCode}
                    defaultLocalNumber={extractLocalNumber(profileForm.phone, savedDialCode)}
                    onChange={(e164) => setProfileForm((f) => ({ ...f, phone: e164 }))}
                  />
                ) : (
                  <Input type="tel" inputMode="tel" value={profileForm.phone}
                    placeholder="(555) 123-4567" disabled />
                )
              )}
            </Field>
            <Field label={t('settings.email')} hint={t('settingsModule.managedByYourSignIn')}>
              {(id) => <Input id={id} value={userEmail ?? ''} readOnly className="text-muted" />}
            </Field>
          </div>
          <div className="flex justify-end">
            <Button type="submit" loading={savingProfile} disabled={!profileLoaded}>{t('settings.saveProfile')}</Button>
          </div>
        </form>
      </Card>

      {/* Default dashboard */}
      <Card>
        <h2 className="mb-1 text-base font-semibold">{t('settings.defaultDashboard')}</h2>
        <p className="mb-4 text-sm text-muted">
          {t('settings.chooseWhichDashboardOpensByDefault')}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {DASHBOARD_VIEWS.map((view) => {
            const Icon = dashboardIcon[view];
            const selected = dashboardView === view;
            return (
              <button
                key={view}
                type="button"
                onClick={() => chooseDashboard(view)}
                disabled={savingDashboard}
                className={cn(
                  'flex items-start gap-3 rounded-xl border p-4 text-left transition disabled:opacity-60',
                  selected ? 'border-brand bg-brand/10' : 'border-border bg-surface/40 hover:bg-elevated',
                )}
              >
                <div className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-xl', selected ? 'bg-brand text-brand-fg' : 'bg-elevated text-muted')}>
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold">{navLabel(t, dashboardLabel(view, role))}</p>
                    {selected && <Check className="h-4 w-4 text-brand-text" />}
                  </div>
                  <p className="mt-0.5 text-xs leading-5 text-muted">{t(DASHBOARD_DESCRIPTION_KEYS[view])}</p>
                </div>
              </button>
            );
          })}
        </div>
      </Card>
      </>)}

      {/* Family tab */}
      {tab === 'family' && (<>
      {/* Family */}
      {admin && (
        <Card>
          <h2 className="mb-4 text-base font-semibold">{t('settings.familySettings')}</h2>
          <form onSubmit={saveFamilyName} className="space-y-4">
            <Field label={t('settings.familyName')} required>
              {(id) => <Input id={id} name="name" defaultValue={family.name} />}
            </Field>
            <div className="flex justify-end">
              <Button type="submit" loading={savingFamily}>{t('settings.save')}</Button>
            </div>
          </form>
        </Card>
      )}

      {/* Members */}
      <Card id="members">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Users className="h-4 w-4 text-brand-text" /> {t('settings.familyMembers')}
          </h2>
          {admin && (
            <Button size="sm" onClick={() => setInviteOpen(true)}>
              <Plus className="h-4 w-4" /> {t('settings.invite')}
            </Button>
          )}
        </div>
        <ul className="max-h-[36rem] space-y-2 overflow-y-auto">
          {activeMembers.map((m) => (
            <li key={m.id} className="flex items-center gap-3 rounded-xl border border-border bg-surface/40 px-3 py-2.5">
              <Avatar name={m.display_name} color={m.color} size={36} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{m.display_name}</p>
                <Badge tone="neutral">{roleLabel(t, m.role)}</Badge>
              </div>
              {admin && (
                <button onClick={() => setEditMember(m)} className="rounded-lg p-2 text-muted hover:text-fg" aria-label={t('settings.editMember')}>
                  <Pencil className="h-4 w-4" />
                </button>
              )}
              {admin && m.user_id !== userId && (
                <button onClick={() => removeMember(m.id)} className="rounded-lg p-2 text-muted hover:text-danger" aria-label={t('settings.removeMember')}>
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
              {m.user_id === userId && <Badge tone="brand">You</Badge>}
            </li>
          ))}
        </ul>
        {showReferralCta && referral.enabled && (
          <div
            className="mt-4 flex items-center gap-3 rounded-xl border border-brand/30 bg-brand/5 px-3 py-2.5"
            role="status"
            data-testid="invite-referral-cta"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand/15 text-brand-text"><Gift className="h-4 w-4" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{t('settingsModule.knowAnotherFamily')}</p>
              <p className="text-xs text-muted">
                {t('settingsModule.giveGetWhenTheyUpgrade', { give: fmtMoney(referral.referredRewardCents), get: fmtMoney(referral.referrerRewardCents) })}
              </p>
            </div>
            <Link href="/referrals" className="shrink-0 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:brightness-95">
              {t('settingsModule.referAFamily')}
            </Link>
            <button type="button" onClick={() => setShowReferralCta(false)} className="shrink-0 rounded-lg p-1.5 text-muted hover:text-fg" aria-label={t('settingsModule.dismiss')}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </Card>
      {/* A mistaken or stale invite can be cancelled here, by the household,
          rather than only by the site's super admin. */}
      {isManager(role) && <PendingInvites familyId={family.id} reloadKey={pendingInvitesKey} />}
      </>)}

      {/* Bubaly AI tab */}
      {tab === 'ai' && <AISettingsPanel role={role} />}

      {/* Navigation Choices tab */}
      {tab === 'navigation' && <NavigationChoices />}

      {tab === 'notifications' && <NotificationEmailPreference />}

      {/* Calendar tab */}
      {tab === 'calendar' && (
        <Card>
          <CalendarSyncPanel />
        </Card>
      )}

      {/* Security tab — two-step sign-in (Supabase Auth TOTP) above the opt-in App Lock */}
      {tab === 'security' && (
        <div className="space-y-4">
          <SecurityPanel />
          <AppLockSettings />
        </div>
      )}

      {/* Privacy tab — export, access log, this device's session, deletion path */}
      {tab === 'privacy' && <PrivacyCenter />}

      {inviteOpen && (
        <InviteModal
          familyId={family.id}
          userId={userId}
          onClose={() => setInviteOpen(false)}
          onSent={(emailed) => {
            setInviteOpen(false);
            setShowReferralCta(true);
            setPendingInvitesKey((k) => k + 1);
            // The invite exists either way — it is the row, not the email, that
            // grants access. Saying "sent" when it was not is the defect.
            if (emailed) success(t('settingsModule.inviteSent'));
            else toastError(t('actions.couldNotSendTheInvite'));
          }}
        />
      )}

      {editMember && (
        <EditMemberModal
          member={editMember}
          isSelf={editMember.user_id === userId}
          onClose={() => setEditMember(null)}
        />
      )}
    </div>
  );
}

function EditMemberModal({ member, isSelf, onClose }: {
  member: Tables<'family_members'>; isSelf: boolean; onClose: () => void;
}) {
  const t = useTranslations();
  const { role: actorRole, refreshMembers } = useApp();
  const { success, error: toastError } = useToast();
  const [saving, setSaving] = useState(false);
  // The same roles the family page's editor offers: never `parent` from an
  // adult, and never parent or adult for a member who signs in with a kid PIN
  // (the held 0512). This editor offered every role, so a 4-digit PIN could
  // end up guarding a manager's account. updateFamilyMemberAction decides it
  // again on the server; this only stops offering what it would refuse.
  const [hasKidLogin, setHasKidLogin] = useState(false);
  useEffect(() => {
    let live = true;
    void settle(createClient().from('child_logins').select('id').eq('member_id', member.id).eq('family_id', member.family_id).limit(1))
      .then(({ data }) => { if (live) setHasKidLogin((data ?? []).length > 0); });
    return () => { live = false; };
  }, [member.id, member.family_id]);
  const assignable = assignableMemberRoles(actorRole, member.role);
  const roleOptions = hasKidLogin ? rolesForAKidLogin(assignable, member.role) : assignable;

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const display_name = String(form.get('display_name') ?? '').trim();
    const role = String(form.get('role') ?? member.role) as MemberRole;
    const birthday = String(form.get('birthday') ?? '').trim();
    if (!display_name) { toastError(t('settingsModule.nameIsRequired')); return; }
    if (!roleOptions.includes(role)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    setSaving(true);
    // Through the server action the family page uses: it refuses a member who
    // was removed since this list loaded (a stale tab used to write the old
    // role back over the removal), writes only what changed while the row is
    // the one opened here, and checks the kid login itself.
    const res = await updateFamilyMemberAction({
      memberId: member.id, expectedUpdatedAt: member.updated_at ?? null,
      changes: { display_name, role, birthday: birthday || null },
    }).catch(() => null);
    setSaving(false);
    if (!res) return toastError(t('errors.thatChangeWasNotSaved'));
    if (!res.ok) return toastError(res.error);
    // Said before the reload, and as an error, the way removeMember does: a
    // toast lives in React state, so the reload below cleared this warning the
    // moment it appeared. The role did change; the Pending invites list can
    // revoke the one still open by hand. Without the reload the roster is
    // re-read here, or the row keeps the old role and a second edit sends the
    // old updated_at and is refused as "changed meanwhile".
    if (res.invitesRevoked === false) { toastError(t('familyModule.roleChangedButInviteStillOpen')); void refreshMembers(); onClose(); return; }
    success(t('settingsModule.memberUpdated'));
    onClose();
    window.location.reload();
  }

  return (
    <Modal open onClose={onClose} title={t('settings.editFamilyMember')} description={isSelf ? 'Changing your own role can affect your admin access.' : undefined}>
      <form onSubmit={save} className="space-y-4">
        <Field label={t('settings.name')} required>
          {(id) => <Input id={id} name="display_name" defaultValue={member.display_name} autoFocus />}
        </Field>
        <Field label={t('settings.role')} hint={hasKidLogin ? t('familyModule.aKidLoginCannotBeAManager', { name: member.display_name }) : undefined}>
          {(id) => (
            <Select id={id} name="role" defaultValue={member.role}>
              {roleOptions.map((r) => (
                <option key={r} value={r}>{t(ROLE_LABEL_KEYS[r])}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('settings.birthday')} hint={t('settingsModule.powersBirthdayRemindersGiftIdeas')}>
          {(id) => <Input id={id} name="birthday" type="date" defaultValue={member.birthday ?? ''} />}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>{t('settings.cancel')}</Button>
          <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function InviteModal({ familyId, userId, onClose, onSent }: {
  familyId: string; userId: string;
  onClose: () => void; onSent: (emailed: boolean) => void;
}) {
  const t = useTranslations();
  return (
    <Modal open onClose={onClose} title={t('settings.inviteFamilyMember')} description={t('settingsModule.theyLlReceiveAnEmail')}>
      <InviteForm familyId={familyId} userId={userId} onSent={onSent} onCancel={onClose} />
    </Modal>
  );
}
