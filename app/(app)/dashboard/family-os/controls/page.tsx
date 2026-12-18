// Family OS → Bot controls (spec §15): pause any bot, revoke permissions,
// delete memories. Parents and adults only; everyone else sees why.
//
// Everything on this page is read from the family's own rows. Nothing here is
// sample data: an empty list says it is empty.
import type { Metadata } from 'next';
import Link from 'next/link';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer } from '@/lib/supabase/server';
import { scopeFromUserContext } from '@/lib/services/scope';
import { loadAISettings } from '@/lib/services/ai-settings';
import { isManager } from '@/lib/constants/roles';
import { DOMAIN_LABELS, CAPABILITY_LABELS, type Capability, type TrustDomain } from '@/lib/trust/engine';
import { SPECIALIST_AGENTS, agentState } from '@/lib/family-os/agents';
import { loadAiMemoryAction } from '@/app/(app)/dashboard/settings/ai-actions';
import { FamilyOsControls, type ControlsData } from '@/components/family-os/controls';

export const metadata: Metadata = { title: 'Bot controls' };
export const dynamic = 'force-dynamic';

function domainLabel(domain: string): string {
  return (DOMAIN_LABELS as Record<string, string>)[domain as TrustDomain] ?? domain;
}
function capabilityLabel(capability: string): string {
  return (CAPABILITY_LABELS as Record<string, string>)[capability as Capability] ?? capability;
}

export default async function FamilyOsControlsPage() {
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 p-4" data-testid="family-os-controls-denied">
        <h1 className="text-2xl font-semibold">Bot controls</h1>
        <p className="text-muted">Only a parent or adult in the family can pause bots, revoke permissions or delete what Bubaly remembers.</p>
        <Link href="/dashboard/family-os" className="text-brand-text underline">Back to Family OS</Link>
      </div>
    );
  }

  const db = await createServer();
  const scope = scopeFromUserContext(ctx, db);
  const familyId = ctx.active.familyId;
  const nowIso = new Date().toISOString();

  const [settings, members, grants, delegations, memory] = await Promise.all([
    loadAISettings(scope),
    db.from('family_members').select('id, display_name').eq('family_id', familyId),
    db.from('permission_grants').select('id, member_id, domain, capability, effect').eq('family_id', familyId),
    db.from('trust_delegations').select('id, from_member_id, to_member_id, domains, reason, expires_at')
      .eq('family_id', familyId).is('revoked_at', null).gt('expires_at', nowIso),
    loadAiMemoryAction(),
  ]);

  const names = new Map<string, string>((members.data ?? []).map((m) => [m.id as string, (m.display_name as string) ?? 'Family member']));
  const nameOf = (id: string | null | undefined) => (id ? names.get(id) ?? 'A former member' : 'Someone');

  const data: ControlsData = {
    bubaly: settings.ok
      ? { ok: true, enabled: settings.data.enabled, memoryEnabled: settings.data.memoryEnabled }
      : { ok: false, error: 'Could not read the bot settings. Refresh to try again.' },
    agents: settings.ok
      ? SPECIALIST_AGENTS.map((a) => ({
          key: a.key, name: a.name,
          areas: a.domains.map(domainLabel).join(', '),
          state: agentState(settings.data, a),
        }))
      : [],
    grants: grants.error
      ? { ok: false, error: 'Could not read permission grants. Refresh to try again.' }
      : { ok: true, items: (grants.data ?? []).map((g) => ({
          id: g.id as string, memberId: g.member_id as string, memberName: nameOf(g.member_id as string),
          domain: g.domain as string, domainLabel: domainLabel(g.domain as string),
          capability: g.capability as string, capabilityLabel: capabilityLabel(g.capability as string),
          effect: g.effect === 'deny' ? 'deny' : 'allow',
        })) },
    delegations: delegations.error
      ? { ok: false, error: 'Could not read shared access. Refresh to try again.' }
      : { ok: true, items: (delegations.data ?? []).map((d) => ({
          id: d.id as string,
          from: nameOf(d.from_member_id as string), to: nameOf(d.to_member_id as string),
          areas: ((d.domains as string[] | null) ?? []).map(domainLabel).join(', '),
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
        <Link href="/dashboard/family-os?tab=bots" className="text-sm text-muted hover:text-fg">Family OS</Link>
        <h1 className="text-2xl font-semibold">Bot controls</h1>
        <p className="text-muted">Pause any bot, take back a permission, or delete what Bubaly has learned. Each change takes effect on the next thing a bot tries to do.</p>
      </header>
      <FamilyOsControls data={data} />
    </div>
  );
}
