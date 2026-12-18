// Linked families and medicine check-ins on the family access map
// (lib/access-map, app/(app)/family/access).
//
// On the "extended" ring:
//   family_link     each family this one is linked with: what this family
//                   shares with it (scope), and a way to end it. Shown to the
//                   family's parents and adults, editable by a parent.
//   consent_grant   each medicine check-in permission:
//                     - one this family's member gave ("Maya can check
//                       whether Erik took today's medicine"), shown to that
//                       member and the family's adults, ended by that member
//                       (or a parent, for a child or teen);
//                     - one given TO this viewer by someone in a linked family
//                       ("Dad shares medicine taken with you"), shown to the
//                       viewer only, read-only: it's the other person's to end.
//
// Every mutation decides again for itself who may make it (links.ts and
// care.ts do the deciding) and touches only ctx.familyId's own side.
//
// To plug in, append `createKinAccessProvider(getDeps)` to ACCESS_PROVIDERS
// in lib/access-map/providers.ts once a Supabase-backed KinStore exists;
// `getDeps` builds the stores for the server request.

import type {
  AccessAction, AccessContext, AccessMutationResult, AccessNode, AccessProvider, AccessScopeOption,
} from '@/lib/access-map/types';
import { revokeCareCheckin } from './care';
import { endLink, isManager, otherSide, updateGrant, type KinDeps } from './links';
import { KIN_SCOPES, type KinScope } from './types';

export const KIN_ACCESS_PROVIDER_ID = 'linked-families';

const SCOPE_LABELS: Record<KinScope, string> = {
  availability: 'Which suggested times work (never what anyone is doing)',
  invites: 'Invitations to their events',
  attendee_names: "Who's coming, by first name",
};
export const CARE_SCOPE_LABEL = 'Medicine taken today: taken or not yet';

const scopeOptions: AccessScopeOption[] = KIN_SCOPES.map((value) => ({ value, label: SCOPE_LABELS[value] }));

const isMinor = (role: string | undefined) => role === 'child' || role === 'teen';

export function createKinAccessProvider(getDeps: (ctx: AccessContext) => Promise<KinDeps>): AccessProvider {
  const id = KIN_ACCESS_PROVIDER_ID;

  async function viewerOf(deps: KinDeps, ctx: AccessContext) {
    const family = await deps.os.getFamily(ctx.familyId);
    return { family, viewer: family?.members.find((m) => m.id === ctx.viewerMemberId) };
  }

  return {
    id,
    ring: 'extended',
    kinds: ['family_link', 'consent_grant'],

    async list(ctx) {
      const deps = await getDeps(ctx);
      const { family, viewer } = await viewerOf(deps, ctx);
      if (!family || !viewer) return [];
      const parent = ctx.viewerRole === 'parent';
      const nodes: AccessNode[] = [];
      const now = deps.now().getTime();

      if (isManager(viewer)) {
        for (const link of await deps.kin.listLinks(family.id)) {
          if (link.status !== 'active' && link.status !== 'pending') continue;
          if (link.status === 'pending' && link.inviterFamilyId !== family.id) continue;
          const grant = await deps.kin.getGrant(family.id, link.id);
          const scopes = grant?.scopes ?? [];
          const actions: AccessAction[] = [];
          if (parent) {
            if (link.status === 'active') actions.push({ type: 'change_scope', providerId: id, nodeId: `link:${link.id}`, current: [...scopes], options: scopeOptions });
            actions.push({ type: 'revoke_grant', providerId: id, nodeId: `link:${link.id}` });
          }
          const pending = link.status === 'pending';
          const ended = pending && Date.parse(link.codeExpiresAt) <= now;
          nodes.push({
            id: `link:${link.id}`, ring: 'extended', kind: 'family_link',
            label: grant?.label ?? 'A linked family',
            sublabel: pending ? 'Invite code not used yet' : 'Linked Chief of Staff',
            avatar: '🏡',
            startsAt: link.acceptedAt ?? link.createdAt,
            expiresAt: pending ? link.codeExpiresAt : null,
            scope: pending ? [] : scopes.map((s) => SCOPE_LABELS[s]),
            status: ended ? 'expired' : pending ? 'pending' : 'active',
            actions,
          });
        }
      }

      // Permissions this family's members gave.
      for (const g of await deps.kin.listCareGrants(family.id)) {
        if (g.revokedAt) continue;
        const subject = family.members.find((m) => m.id === g.subjectMemberId);
        if (!subject) continue;
        const own = subject.id === viewer.id;
        if (!own && !isManager(viewer)) continue;
        const mayEnd = own || (isMinor(subject.role) && isManager(viewer));
        const askers = await askerNames(deps, family.id, g.linkId, g.askerMemberIds);
        nodes.push({
          id: `care:${g.id}`, ring: 'extended', kind: 'consent_grant',
          label: `${askers} can check on ${own ? 'you' : subject.name}`,
          sublabel: `They call ${own ? 'you' : 'them'} "${g.subjectRef}"`,
          avatar: '💊', startsAt: g.createdAt, expiresAt: null, scope: [CARE_SCOPE_LABEL], status: 'active',
          actions: mayEnd ? [{ type: 'revoke_grant', providerId: id, nodeId: `care:${g.id}` }] : [],
        });
      }

      // Permissions given to this viewer by someone in a linked family. Read-only.
      for (const link of await deps.kin.listLinks(family.id)) {
        if (link.status !== 'active') continue;
        const other = otherSide(link, family.id);
        if (!other) continue;
        for (const g of await deps.kin.listCareGrants(other)) {
          if (g.revokedAt || g.linkId !== link.id || g.askerFamilyId !== family.id || !g.askerMemberIds.includes(viewer.id)) continue;
          const label = (await deps.kin.getGrant(family.id, link.id))?.label ?? 'a linked family';
          nodes.push({
            id: `care-given:${g.id}`, ring: 'extended', kind: 'consent_grant',
            label: `${g.subjectRef} shares with you`, sublabel: `From ${label}. Only they can turn it off.`,
            avatar: '💊', startsAt: g.createdAt, expiresAt: null, scope: [CARE_SCOPE_LABEL], status: 'active', actions: [],
          });
        }
      }
      return nodes;
    },

    async isOwner(ctx, nodeId) {
      if (!nodeId.startsWith('care:')) return false;
      const deps = await getDeps(ctx);
      const g = (await deps.kin.listCareGrants(ctx.familyId)).find((x) => x.id === nodeId.slice(5));
      return g?.subjectMemberId === ctx.viewerMemberId;
    },

    async revoke(ctx, nodeId): Promise<AccessMutationResult> {
      const deps = await getDeps(ctx);
      if (nodeId.startsWith('link:')) {
        if (ctx.viewerRole !== 'parent') return { ok: false, reason: 'not_allowed' };
        const r = await endLink(deps, { familyId: ctx.familyId, byMemberId: ctx.viewerMemberId, linkId: nodeId.slice(5) });
        return r.ok ? { ok: true } : { ok: false, reason: /already ended/.test(r.reason) ? 'no_longer_pending' : /not found/.test(r.reason) ? 'not_found' : 'not_allowed' };
      }
      if (nodeId.startsWith('care:')) {
        const r = await revokeCareCheckin(deps, { familyId: ctx.familyId, byMemberId: ctx.viewerMemberId, grantId: nodeId.slice(5) });
        return r.ok ? { ok: true } : { ok: false, reason: /not found/.test(r.reason) ? 'not_found' : 'not_allowed' };
      }
      return { ok: false, reason: 'not_found' };
    },

    async changeScope(ctx, nodeId, scope): Promise<AccessMutationResult> {
      if (!nodeId.startsWith('link:')) return { ok: false, reason: 'invalid' };
      if (ctx.viewerRole !== 'parent') return { ok: false, reason: 'not_allowed' };
      if (!Array.isArray(scope) || !scope.every((s) => (KIN_SCOPES as readonly string[]).includes(s))) return { ok: false, reason: 'invalid' };
      const deps = await getDeps(ctx);
      const r = await updateGrant(deps, { familyId: ctx.familyId, byMemberId: ctx.viewerMemberId, linkId: nodeId.slice(5), scopes: scope as KinScope[] });
      return r.ok ? { ok: true } : { ok: false, reason: /not found|not linked/i.test(r.reason) ? 'not_found' : 'not_allowed' };
    },
  };
}

/** Names the asking family gave when it asked: taken from their own request, never read out of their family. */
async function askerNames(deps: KinDeps, familyId: string, linkId: string, askerRefs: string[]): Promise<string> {
  const requests = (await deps.kin.listMessages(familyId, { linkId }))
    .filter((m) => m.toFamilyId === familyId && m.payload.kind === 'care.access_request');
  const names = askerRefs.map((ref) => {
    const req = requests.filter((m) => m.payload.kind === 'care.access_request' && m.payload.askerRef === ref).at(-1);
    return req && req.payload.kind === 'care.access_request' ? req.payload.askerName : 'Someone';
  });
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
