// Family OS → Bot controls (spec §15): pause any bot, revoke permissions,
// delete memories. Parents and adults only; everyone else sees why.
//
// Everything on this page is read from the family's own rows. Nothing here is
// sample data: an empty list says it is empty.
import type { Metadata } from 'next';
import { getTranslations } from '@/lib/i18n/server';
import Link from 'next/link';
import { requireFamilyOs } from '@/lib/family-os/switch';
import { settle } from '@/lib/supabase/settle';
import { createServer } from '@/lib/supabase/server';
import { scopeFromUserContext } from '@/lib/services/scope';
import { loadAISettings } from '@/lib/services/ai-settings';
import { isManager } from '@/lib/constants/roles';
import { DOMAIN_LABELS, CAPABILITY_LABELS } from '@/lib/trust/engine';
import { SPECIALIST_AGENTS, agentNameKey, agentState } from '@/lib/family-os/agents';
import { loadAiMemoryAction } from '@/app/(app)/dashboard/settings/ai-actions';
import { FamilyOsControls, type ControlsData } from '@/components/family-os/family-os-controls';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('familyOsControlsPage.botControls') };
}
export const dynamic = 'force-dynamic';

// The same catalogue words the Trust console shows for a domain and a
// capability (components/modules/trust-module.tsx), so a permission reads the
// same on both pages.
type Tr = (key: string, params?: Record<string, string | number>) => string;
const camel = (snake: string) => snake.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
function domainLabel(t: Tr, domain: string): string {
  return Object.hasOwn(DOMAIN_LABELS, domain) ? t(`trustDomain.${camel(domain)}`) : domain;
}
function capabilityLabel(t: Tr, capability: string): string {
  return Object.hasOwn(CAPABILITY_LABELS, capability) ? t(`trustCapability.${capability}`) : capability;
}

export default async function FamilyOsControlsPage() {
  const t = await getTranslations();
  const ctx = await requireFamilyOs();
  if (!isManager(ctx.active.role)) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 p-4" data-testid="family-os-controls-denied">
        <h1 className="text-2xl font-semibold">{t('familyOsControlsPage.botControls')}</h1>
        <p className="text-muted">{t('familyOsControlsPage.onlyAParentOrAdult')}</p>
        <Link href="/dashboard/family-os" className="text-brand-text underline">{t('familyOsControlsPage.backToFamilyOs')}</Link>
      </div>
    );
  }

  const db = await createServer();
  const scope = scopeFromUserContext(ctx, db);
  const familyId = ctx.active.familyId;
  const nowIso = new Date().toISOString();

  const [settings, members, grants, delegations, memory] = await Promise.all([
    loadAISettings(scope),
    // Each read settled, so one dropped connection shows that card's own error
    // instead of taking the whole page down.
    settle(db.from('family_members').select('id, display_name').eq('family_id', familyId)),
    settle(db.from('permission_grants').select('id, member_id, domain, capability, effect').eq('family_id', familyId)),
    settle(db.from('trust_delegations').select('id, from_member_id, to_member_id, domains, reason, expires_at')
      .eq('family_id', familyId).is('revoked_at', null).gt('expires_at', nowIso)),
    loadAiMemoryAction(),
  ]);

  const names = new Map<string, string>((members.data ?? []).map((m) => [m.id as string, (m.display_name as string) ?? t('familyOsLoad.familyMember')]));
  const nameOf = (id: string | null | undefined) => (id ? names.get(id) ?? t('familyOsControlsPage.aFormerMember') : t('familyOsControlsPage.someone'));

  const data: ControlsData = {
    bubaly: settings.ok
      ? { ok: true, enabled: settings.data.enabled, memoryEnabled: settings.data.memoryEnabled }
      : { ok: false, error: t('familyOsControlsPage.couldNotReadTheBot') },
    agents: settings.ok
      ? SPECIALIST_AGENTS.map((a) => ({
          key: a.key, name: t(agentNameKey(a)),
          areas: a.domains.map((d) => domainLabel(t, d)).join(', '),
          state: agentState(settings.data, a),
        }))
      : [],
    grants: grants.error
      ? { ok: false, error: t('familyOsControlsPage.couldNotReadPermissionGrants') }
      : { ok: true, items: (grants.data ?? []).map((g) => ({
          id: g.id as string, memberId: g.member_id as string, memberName: nameOf(g.member_id as string),
          domain: g.domain as string, domainLabel: domainLabel(t, g.domain as string),
          capability: g.capability as string, capabilityLabel: capabilityLabel(t, g.capability as string),
          effect: g.effect === 'deny' ? 'deny' : 'allow',
        })) },
    delegations: delegations.error
      ? { ok: false, error: t('familyOsControlsPage.couldNotReadSharedAccess') }
      : { ok: true, items: (delegations.data ?? []).map((d) => ({
          id: d.id as string,
          from: nameOf(d.from_member_id as string), to: nameOf(d.to_member_id as string),
          areas: ((d.domains as string[] | null) ?? []).map((d) => domainLabel(t, d)).join(', '),
          reason: (d.reason as string | null) ?? null,
          expiresAt: d.expires_at as string,
        })) },
    memory: memory.ok
      ? { ok: true, items: memory.items.map((m) => ({ id: m.id, kind: m.kind, label: m.label, value: m.value, category: m.category })) }
      : { ok: false, error: memory.error },
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4" data-testid="family-os-controls">
      <header className="space-y-1">
        <Link href="/dashboard/family-os?tab=bots" className="text-sm text-muted hover:text-fg">{t('familyOsControlsPage.familyOs')}</Link>
        <h1 className="text-2xl font-semibold">{t('familyOsControlsPage.botControls')}</h1>
        <p className="text-muted">{t('familyOsControlsPage.pauseAnyBotTakeBack')}</p>
      </header>
      <FamilyOsControls data={data} />
    </div>
  );
}
