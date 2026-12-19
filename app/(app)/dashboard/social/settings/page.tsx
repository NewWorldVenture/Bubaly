import type { Metadata } from 'next';
import { requireFeature } from '@/lib/supabase/auth';
import { labelledGroup } from '@/lib/ui/a11y';
import { settle } from '@/lib/supabase/settle';
import { createServer } from '@/lib/supabase/server';
import { getSocialAccess } from '@/lib/social/access';
import { updateSettingsAction, grantAccessAction } from '@/app/(app)/dashboard/social/actions';
import { SOCIAL_ROLES, SOCIAL_ROLE_LABELS, defaultSocialRoleForMember } from '@/lib/social/roles';
import { PLATFORMS, PROVIDERS } from '@/lib/social/capabilities';
import { isMissingTableError } from '@/lib/supabase/errors';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ErrorState } from '@/components/ui/states';
import { getTranslations } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: `${t('navLabel.settings')} · ${t('pageTitle.social')}` };
}
export const dynamic = 'force-dynamic';

export default async function SocialSettingsPage() {
  const t = await getTranslations();
  // The plan, here as well as in the layout (household-roles N2-R1-payload).
  // The layout shows a family without Social only the accounts it may still
  // disconnect, but a page renders beside its layout, not inside it: the
  // page's own data went out in the response all the same. A refusal here
  // ships nothing of it; for a family with Social nothing changes.
  const ctx = await requireFeature('/dashboard/social');
  const familyId = ctx.active.familyId;
  const supabase = await createServer();

  const [settingsRes, membersRes, permsRes, access] = await Promise.all([
    settle(supabase.from('social_settings').select('*').eq('family_id', familyId).maybeSingle()),
    settle(supabase.from('family_members').select('id, user_id, display_name, role').eq('family_id', familyId).eq('is_active', true)),
    settle(supabase.from('social_access_permissions').select('user_id, social_role').eq('family_id', familyId)),
    getSocialAccess(familyId),
  ]);

  // Fail closed: a dropped social_settings error would render the form with
  // DEFAULT values (UTC / friendly / no platforms), and saving would silently
  // OVERWRITE the family's real settings with those defaults — a data-loss trap.
  // A dropped members/perms error would likewise hide access config. A genuinely
  // missing table (unapplied migration) is still tolerated as empty.
  const socialError = [settingsRes.error, membersRes.error, permsRes.error]
    .find((e) => e && !isMissingTableError(e));
  if (socialError) {
    console.error('[dashboard/social/settings] social settings read failed', socialError);
    return <ErrorState message={t('settings.couldNotLoadYourSocial')} />;
  }

  const settings = settingsRes.data;
  const members = membersRes.data;
  const perms = permsRes.data;

  const permByUser = new Map((perms ?? []).map((p) => [p.user_id, p.social_role]));
  const canManage = access?.can('manage_settings') ?? false;
  // Granting a social role is its own permission, held by an owner alone
  // (lib/social/roles.ts). Gating these controls on manage_settings gave an
  // admin or a marketing manager a working "Set" that the action then refused
  // by throwing, which put them on the section's error page.
  const canManageAccess = access?.can('manage_access') ?? false;
  const defaultPlatforms = new Set(settings?.default_platforms ?? []);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card>
        <h2 className="mb-3 text-sm font-semibold">{t('dashboardSocialSettings.workspaceSettings')}</h2>
        <form action={updateSettingsAction} className="space-y-3">
          <div>
            <label htmlFor="social-default-timezone" className="mb-1 block text-xs font-medium text-muted">{t('dashboardSocialSettings.defaultTimezone')}</label>
            <input id="social-default-timezone" name="default_timezone" defaultValue={settings?.default_timezone ?? 'UTC'} className="w-full rounded-lg border border-border bg-elevated px-2 py-1.5 text-sm" />
          </div>
          <div>
            <label htmlFor="social-ai-tone" className="mb-1 block text-xs font-medium text-muted">{t('dashboardSocialSettings.aiTone')}</label>
            <input id="social-ai-tone" name="ai_tone" defaultValue={settings?.ai_tone ?? 'friendly'} className="w-full rounded-lg border border-border bg-elevated px-2 py-1.5 text-sm" />
          </div>
          <div>
            <label htmlFor="social-signature" className="mb-1 block text-xs font-medium text-muted">{t('dashboardSocialSettings.signatureAppendedOnSupportedPlatforms')}</label>
            <input id="social-signature" name="signature" defaultValue={settings?.signature ?? ''} className="w-full rounded-lg border border-border bg-elevated px-2 py-1.5 text-sm" />
          </div>
          <div>
            {/* A caption over a row of checkboxes names nothing on its own. The
                inner labels each wrap their own checkbox and are already correct;
                this points a group at the caption above them. Literal ids rather
                than useId because this is a SERVER component — the form renders
                once per page, so they are stable and unique.

                A <span> rather than a <label>, matching the worked example in
                components/guardian/rules-editor.tsx: a <label> is for ONE form
                control, and this names a set. `aria-labelledby` accepts any
                element, so the caption stays a caption. */}
            <span id="social-default-platforms" className="mb-1 block text-xs font-medium text-muted">{t('dashboardSocialSettings.defaultPlatforms')}</span>
            <div {...labelledGroup('social-default-platforms')} className="flex flex-wrap gap-2">
              {PLATFORMS.map((p) => (
                <label key={p} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2 py-1 text-xs">
                  <input type="checkbox" name="default_platforms" value={p} defaultChecked={defaultPlatforms.has(p)} />
                  {PROVIDERS[p].label}
                </label>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="require_approval" defaultChecked={settings?.require_approval ?? false} /> {t('dashboardSocialSettings.requireApprovalBeforePublishing')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="auto_hashtags" defaultChecked={settings?.auto_hashtags ?? true} /> {t('dashboardSocialSettings.autoExtractHashtagsIntoVariants')}
          </label>
          <button disabled={!canManage} className="h-9 rounded-lg bg-brand px-4 text-sm font-medium text-brand-fg disabled:opacity-50 coarse:min-h-11">{t('dashboardSocialSettings.saveSettings')}</button>
          {!canManage && <p className="text-[11px] text-muted">{t('dashboardSocialSettings.yourRoleCantChangeSettings')}</p>}
        </form>
      </Card>

      <Card>
        <h2 className="mb-3 text-sm font-semibold">{t('dashboardSocialSettings.accessControl')}</h2>
        <p className="mb-3 text-xs text-muted">{t('dashboardSocialSettings.grantASocialRolePerFamily')}</p>
        <div className="space-y-2">
          {(members ?? []).filter((m): m is typeof m & { user_id: string } => Boolean(m.user_id)).map((m) => {
            const explicit = permByUser.get(m.user_id);
            const effective = explicit ?? defaultSocialRoleForMember(m.role);
            return (
              <form key={m.id} action={grantAccessAction} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-2 py-1.5">
                <input type="hidden" name="user_id" value={m.user_id} />
                <span className="min-w-0 flex-1 truncate text-sm">{m.display_name ?? 'Member'}</span>
                {!explicit && <Badge tone="neutral" title={t('settings.defaultByHouseholdRole')}>default</Badge>}
                <select name="social_role" defaultValue={effective} disabled={!canManageAccess}
                  aria-label={t('dashboardSocialSettings.socialRoleFor', { name: m.display_name ?? 'Member' })}
                  className="rounded-lg border border-border bg-elevated px-2 py-1 text-xs">
                  {SOCIAL_ROLES.map((r) => <option key={r} value={r}>{SOCIAL_ROLE_LABELS[r]}</option>)}
                </select>
                <button disabled={!canManageAccess} className="rounded-lg bg-elevated px-2 py-1 text-xs font-medium disabled:opacity-50">Set</button>
              </form>
            );
          })}
        </div>
        {!canManageAccess && <p className="mt-2 text-[11px] text-muted">{t('dashboardSocialSettings.yourRoleCantChangeAccess')}</p>}
      </Card>
    </div>
  );
}
