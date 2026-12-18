'use server';

// The family access map's actions (app/(app)/family/access).
//
// The map reads every access provider (lib/access-map/providers.ts) through
// getAccessMapAction, and its generic edits (revoke a grant, change when it
// ends, change what it covers) come back here with the provider's id, to be
// routed to that provider. Members and their bots are edited through the
// family's existing actions (member-actions.ts, bot-actions.ts), which already
// decide who may do what; the one edit the family had no app-level action for,
// revoking a single invite, is revokeFamilyInviteAction below.

import { requireUserContext, type UserContext } from '@/lib/supabase/auth';
import { getTranslations } from '@/lib/i18n/server';
import { ACCESS_PROVIDERS, revokePendingInvite } from '@/lib/access-map/providers';
import {
  ACCESS_RINGS, type AccessContext, type AccessMapNode, type AccessMutationResult, type AccessNode,
  type AccessNodeKind, type AccessProvider, type AccessRefusal, type AccessViewer,
} from '@/lib/access-map/types';

type T = Awaited<ReturnType<typeof getTranslations>>;
type Result = { ok: true } | { ok: false; error: string };

function accessContext(ctx: UserContext): AccessContext {
  return {
    familyId: ctx.active.familyId,
    viewerMemberId: ctx.active.member.id,
    viewerRole: ctx.active.role,
    viewerUserId: ctx.user.id,
  };
}

/** How long one provider may take before the map is drawn without it. */
const PROVIDER_DEADLINE_MS = 8000;

async function listWithin(provider: AccessProvider, ctx: AccessContext): Promise<AccessNode[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      provider.list(ctx),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timed out')), PROVIDER_DEADLINE_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** A node as a provider handed it, held to the closed sets the map draws; anything else is dropped, not drawn wrong. */
function wellFormed(node: unknown): node is AccessNode {
  if (!node || typeof node !== 'object') return false;
  const n = node as Partial<AccessNode>;
  return typeof n.id === 'string' && !!n.id
    && typeof n.label === 'string'
    && typeof n.ring === 'string' && (ACCESS_RINGS as readonly string[]).includes(n.ring)
    && typeof n.kind === 'string'
    && typeof n.status === 'string'
    && Array.isArray(n.actions);
}

/**
 * Everything the map draws, from every provider, as the signed-in member may
 * see it. A provider that throws or does not answer in time is left out and
 * named in `unavailable`, so one broken source never takes the page down.
 * `supplied` is every kind some provider supplies, so the map can say which
 * kinds of access are still to come rather than show an empty ring as a gap.
 */
export async function getAccessMapAction(): Promise<{
  ok: true; viewer: AccessViewer; nodes: AccessMapNode[]; unavailable: string[]; supplied: AccessNodeKind[];
}> {
  const ctx = await requireUserContext();
  const access = accessContext(ctx);
  const providers = [...ACCESS_PROVIDERS];
  const settled = await Promise.allSettled(providers.map((provider) => listWithin(provider, access)));
  const nodes: AccessMapNode[] = [];
  const unavailable: string[] = [];
  settled.forEach((outcome, index) => {
    const provider = providers[index];
    if (outcome.status === 'rejected' || !Array.isArray(outcome.value)) {
      console.error('[access-map] provider unavailable', { providerId: provider.id, reason: outcome.status === 'rejected' ? outcome.reason : 'not a list' });
      unavailable.push(provider.id);
      return;
    }
    for (const node of outcome.value) {
      if (wellFormed(node)) nodes.push({ ...node, providerId: provider.id });
    }
  });
  const supplied = [...new Set(providers.flatMap((provider) => [...provider.kinds]))];
  return {
    ok: true,
    viewer: { memberId: access.viewerMemberId, role: access.viewerRole, canEdit: access.viewerRole === 'parent' },
    nodes,
    unavailable,
    supplied,
  };
}

function refusalText(t: T, reason: AccessRefusal): string {
  if (reason === 'not_found') return t('accessMap.notFound');
  if (reason === 'no_longer_pending') return t('accessMap.noLongerActive');
  if (reason === 'invalid') return t('accessMap.notAValidChange');
  return t('errors.thatChangeWasNotSaved');
}

type Mutation = 'revoke' | 'changeExpiry' | 'changeScope';

/**
 * Route one generic edit to the provider that supplied the node. Refused
 * unless the provider is one this build knows and has that edit, and the
 * viewer is a parent or (by the provider's own word) owns the grant. The
 * provider decides again before it writes; this is the first gate, not the
 * only one.
 */
async function route(
  t: T, ctx: UserContext, providerId: unknown, nodeId: unknown, mutation: Mutation,
  call: (provider: AccessProvider, access: AccessContext, nodeId: string) => Promise<AccessMutationResult> | undefined,
): Promise<Result> {
  const notSaved = { ok: false as const, error: t('errors.thatChangeWasNotSaved') };
  if (typeof providerId !== 'string' || typeof nodeId !== 'string' || !nodeId) return notSaved;
  const provider = ACCESS_PROVIDERS.find((p) => p.id === providerId);
  if (!provider || typeof provider[mutation] !== 'function') return notSaved;
  const access = accessContext(ctx);
  if (access.viewerRole !== 'parent') {
    const owner = provider.isOwner ? await provider.isOwner(access, nodeId).catch(() => false) : false;
    if (!owner) return notSaved;
  }
  try {
    const result = await call(provider, access, nodeId);
    if (!result) return notSaved;
    return result.ok ? { ok: true } : { ok: false, error: refusalText(t, result.reason) };
  } catch (error) {
    console.error('[access-map] provider change failed', { providerId, mutation, error });
    return notSaved;
  }
}

/** End a grant a provider supplied (a family link, a helper's access). */
export async function revokeAccessAction(providerId: string, nodeId: string): Promise<Result> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  return route(t, ctx, providerId, nodeId, 'revoke', (p, access, id) => p.revoke?.(access, id));
}

/**
 * Move when a grant ends. `expiresAt` null takes the end away (the provider may
 * refuse that); any other value must be a time still to come.
 */
export async function changeAccessExpiryAction(providerId: string, nodeId: string, expiresAt: string | null): Promise<Result> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (expiresAt !== null) {
    const when = typeof expiresAt === 'string' ? new Date(expiresAt).getTime() : NaN;
    if (!Number.isFinite(when)) return { ok: false, error: t('accessMap.notAValidChange') };
    if (when <= Date.now()) return { ok: false, error: t('accessMap.pickATimeToCome') };
  }
  const iso = expiresAt === null ? null : new Date(expiresAt).toISOString();
  return route(t, ctx, providerId, nodeId, 'changeExpiry', (p, access, id) => p.changeExpiry?.(access, id, iso));
}

/** Change what a grant covers, to values from the options the node offered. */
export async function changeAccessScopeAction(providerId: string, nodeId: string, scope: string[]): Promise<Result> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!Array.isArray(scope) || scope.length > 50 || !scope.every((s) => typeof s === 'string' && s.length > 0 && s.length <= 100)) {
    return { ok: false, error: t('accessMap.notAValidChange') };
  }
  const clean = [...new Set(scope)];
  return route(t, ctx, providerId, nodeId, 'changeScope', (p, access, id) => p.changeScope?.(access, id, clean));
}

/**
 * Revoke one pending invite to the caller's family. A parent's: on the access
 * map only parents (or a grant's owner) change who has access, so this is
 * narrower than RLS, which lets any manager. The family is the caller's own,
 * never one the browser names. The write is the caller's own session
 * (lib/access-map/providers.ts), so RLS still has the last word.
 */
export async function revokeFamilyInviteAction(inviteId: string): Promise<Result> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (ctx.active.role !== 'parent') return { ok: false, error: t('errors.thatChangeWasNotSaved') };
  const result = await revokePendingInvite(accessContext(ctx), inviteId);
  if (result.ok) return { ok: true };
  return { ok: false, error: result.reason === 'no_longer_pending' ? t('accessMap.inviteNoLongerPending') : refusalText(t, result.reason) };
}
