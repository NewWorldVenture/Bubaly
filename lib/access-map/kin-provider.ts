// Linked families and medicine check-ins on the access map, backed by the
// database and behind the family OS switch. The provider itself is in
// lib/family-os/kin/access.ts; this file wires it to Supabase and adds the
// audit row every mutation must write (see the contract in providers.ts).
import 'server-only';
import { createServiceClient } from '@/lib/supabase/server';
import { logAudit } from '@/lib/server/audit';
import { createKinAccessProvider } from '@/lib/family-os/kin/access';
import { familyOsGate } from '@/lib/family-os/server';
import { SupabaseFamilyOsStore } from '@/lib/family-os/supabase-store';
import { SupabaseKinStore } from '@/lib/family-os/kin/supabase-store';
import type { KinDeps } from '@/lib/family-os/kin/links';
import type { AccessContext, AccessMutationResult, AccessProvider } from './types';
import { randomUUID } from 'node:crypto';

function deps(): KinDeps {
  const db = createServiceClient();
  return { kin: new SupabaseKinStore(db), os: new SupabaseFamilyOsStore(db), now: () => new Date(), id: () => randomUUID() };
}

const inner = createKinAccessProvider(async () => deps());

async function switchedOn(ctx: AccessContext): Promise<boolean> {
  return (await familyOsGate(createServiceClient(), ctx.familyId)).on;
}

function resourceOf(nodeId: string): { resource: string; resourceId: string } {
  const [kind, id = ''] = nodeId.split(':');
  return { resource: kind === 'link' ? 'family_os_kin_links' : 'family_os_care_grants', resourceId: id };
}

async function audited(ctx: AccessContext, nodeId: string, action: string, metadata: Record<string, unknown>, run: () => Promise<AccessMutationResult>): Promise<AccessMutationResult> {
  if (!(await switchedOn(ctx))) return { ok: false, reason: 'not_found' };
  const result = await run();
  if (result.ok) {
    await logAudit(createServiceClient(), { familyId: ctx.familyId, actorId: ctx.viewerUserId, action, ...resourceOf(nodeId), metadata: { ...metadata, via: 'access_map' } });
  }
  return result;
}

export const kinAccessProvider: AccessProvider = {
  ...inner,
  async list(ctx) {
    if (!(await switchedOn(ctx))) return [];
    return inner.list(ctx);
  },
  async isOwner(ctx, nodeId) {
    if (!inner.isOwner || !(await switchedOn(ctx))) return false;
    return inner.isOwner(ctx, nodeId);
  },
  revoke: inner.revoke && ((ctx, nodeId) => audited(ctx, nodeId, 'revoke', {}, () => inner.revoke!(ctx, nodeId))),
  changeScope: inner.changeScope && ((ctx, nodeId, scope) => audited(ctx, nodeId, 'update', { scope }, () => inner.changeScope!(ctx, nodeId, scope))),
};
