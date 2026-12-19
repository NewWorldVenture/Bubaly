// Who can reach the family, for the access map (app/(app)/family/access).
//
// ── Adding a provider ─────────────────────────────────────────────────────────
// A provider is one source of access: this file's two (the family's members,
// and the invites not yet accepted), and soon family-to-family links between
// Chief of Staff bots and time-limited helper grants. To add one, write an
// AccessProvider (lib/access-map/types.ts) in its own module and append it to
// ACCESS_PROVIDERS below. The page, the map and the access actions pick it up
// with no other change.
//
// list(ctx) returns the nodes THIS viewer may see, already in their language
// (label, sublabel, scope), each with only the actions this viewer may take:
//   • ids unique within the provider (the map keys a node by provider + id);
//   • `ring` and `kind` from the closed sets in types.ts, `status` 'expired'
//     for a grant whose end has passed and that still shows;
//   • the generic actions ('change_expiry', 'change_scope', 'revoke_grant')
//     carry this provider's own id and the node's id, and the map sends them
//     back to revoke / changeExpiry / changeScope through the access actions;
//   • offer an edit only to a parent or to the grant's owner (isOwner).
// list() may throw: the map then says this provider is unavailable and draws
// everything else. It is given a few seconds before it counts as unavailable.
//
// Every MUTATING call (revoke, changeExpiry, changeScope) must decide again
// for itself that the viewer is a parent or owns the grant (the access action
// checks first, but a provider is the one that knows what "owns" means), must
// touch only rows of ctx.familyId, and must write an audit row with logAudit
// (lib/server/audit.ts: actorId ctx.viewerUserId, resource = its table) once
// the change has landed. It answers a reason, never text: the action turns
// 'not_allowed' | 'not_found' | 'no_longer_pending' | 'invalid' | 'failed'
// into the viewer's language.
// ──────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { createServer, createServiceClient } from '@/lib/supabase/server';
import { assignableMemberRoles, canRemoveMember, isManager, ROLE_ORDER, type MemberRole } from '@/lib/constants/roles';
import { listFamilyBots } from '@/lib/member-bots/store';
import { logAudit } from '@/lib/server/audit';
import { wroteNoRows } from '@/lib/supabase/errors';
import { helperPassAccessProvider } from './helper-passes';
import type {
  AccessAction, AccessContext, AccessMutationResult, AccessNode, AccessProvider, AccessRing,
} from './types';

/**
 * The ring a member's role puts them on. A grandparent's simplified portal is
 * the guest role, so a guest is extended family; a caregiver's access is the
 * kind a household gives for a while (a nanny, a carer), so it is temporary.
 * Moving someone between rings is therefore a role change, which is the one
 * edit the map makes for it.
 */
export function ringForRole(role: MemberRole): AccessRing {
  if (role === 'guest') return 'extended';
  if (role === 'caregiver') return 'temporary';
  return 'family';
}

/**
 * The family's active members, each with their own bot.
 *
 * Read with the service client because the bots are (members only read
 * family_os_member_bots, and listFamilyBots makes a missing bot as
 * listMemberBotsAction does); the family comes from the viewer's own context
 * and every row is checked against it in the store. What the viewer is shown
 * follows the bot pages: a parent sees every bot and gets every edit; anyone
 * else sees who is in the family (the members page already shows them that),
 * their own bot, and nothing to change but a way to their own bot.
 */
export const memberAccessProvider: AccessProvider = {
  id: 'members',
  ring: 'family',
  kinds: ['member'],
  async list(ctx) {
    const parent = ctx.viewerRole === 'parent';
    const all = await listFamilyBots(createServiceClient(), ctx.familyId);
    return all.map(({ member, bot }): AccessNode => {
      const self = member.id === ctx.viewerMemberId;
      const showBot = parent || self;
      const actions: AccessAction[] = [];
      if (parent) {
        actions.push({ type: 'open_bot', memberId: member.id, href: `/family/bots/${member.id}` });
        actions.push(bot.paused
          ? { type: 'resume_bot', memberId: member.id, expectedUpdatedAt: bot.updatedAt }
          : { type: 'pause_bot', memberId: member.id, expectedUpdatedAt: bot.updatedAt });
        // Never their own role or their own removal from here: a parent who
        // demotes or removes themselves from a diagram is a slip, not a
        // decision, and the roster editor is still there for it.
        if (!self) {
          const allowed = assignableMemberRoles(ctx.viewerRole, member.role);
          if (allowed.length > 1) actions.push({ type: 'change_role', memberId: member.id, current: member.role, allowed });
          if (canRemoveMember(ctx.viewerRole, member.role)) actions.push({ type: 'remove_member', memberId: member.id });
        }
      } else if (self) {
        actions.push({ type: 'open_bot', memberId: member.id, href: `/family/bots/${member.id}` });
      }
      return {
        id: member.id,
        ring: ringForRole(member.role),
        kind: 'member',
        label: member.displayName,
        avatar: member.displayName.trim().charAt(0).toUpperCase() || '?',
        role: member.role,
        bot: showBot ? { name: bot.displayName, avatar: bot.avatar, paused: bot.paused } : null,
        status: showBot && bot.paused ? 'paused' : 'active',
        actions,
      };
    });
  },
};

/**
 * Revoke one of the family's PENDING invites.
 *
 * Through the viewer's own session, so invites_update (0482: a manager, and
 * only a parent for an invite at `parent`, never above their own rank) stays
 * the boundary, and the terms trigger allows exactly pending -> revoked. The
 * manager check here is so the refusal does not depend on RLS alone, and the
 * rows are asked for back because a policy that filters answers no error.
 * Zero rows: it was accepted, revoked or never this family's meanwhile.
 */
export async function revokePendingInvite(ctx: AccessContext, inviteId: string): Promise<AccessMutationResult> {
  if (!isManager(ctx.viewerRole)) return { ok: false, reason: 'not_allowed' };
  if (typeof inviteId !== 'string' || !inviteId || inviteId.length > 64) return { ok: false, reason: 'not_found' };
  const supabase = await createServer();
  const { data: rows, error } = await supabase.from('invites')
    .update({ status: 'revoked' })
    .eq('id', inviteId).eq('family_id', ctx.familyId).eq('status', 'pending')
    .select('id, role');
  if (error) {
    console.error('[access-map] invite was not revoked', { familyId: ctx.familyId, inviteId, error });
    return { ok: false, reason: error.code === '42501' ? 'not_allowed' : 'failed' };
  }
  if (wroteNoRows(rows)) return { ok: false, reason: 'no_longer_pending' };
  // No address in the record: the invite's id finds it, and the household's
  // log does not need to carry who was invited.
  await logAudit(createServiceClient(), {
    familyId: ctx.familyId, actorId: ctx.viewerUserId, action: 'revoke', resource: 'invites', resourceId: inviteId,
    metadata: { role: rows?.[0]?.role ?? null, via: 'access_map' },
  });
  return { ok: true };
}

const INVITE_MEMBER_ROLES = new Set<string>(ROLE_ORDER);

/**
 * Invites sent and not yet accepted: temporary access, because each ends on
 * its own (expires_at, at most 14 days out per 0482).
 *
 * Only a manager is shown them: every member may read the family's invites
 * (invites_select), but the addresses on them are the inviter's business, and
 * the settings page that sends them is a manager's too. Revoke is offered to a
 * parent, as every edit on the map is. An invite whose time has passed but was
 * never closed still shows, drawn as ended, so a parent can clear it.
 *
 * Its own provider, not part of the members one, so an invite read that fails
 * marks only the invites unavailable and the family still draws.
 */
export const inviteAccessProvider: AccessProvider = {
  id: 'invites',
  ring: 'temporary',
  kinds: ['invite'],
  async list(ctx) {
    if (!isManager(ctx.viewerRole)) return [];
    const supabase = await createServer();
    const { data, error } = await supabase.from('invites')
      .select('id, family_id, email, role, status, expires_at, created_at')
      .eq('family_id', ctx.familyId).eq('status', 'pending')
      .order('created_at', { ascending: true });
    // A refused read is not an empty list: thrown, so the map says the
    // invites could not be shown instead of saying there are none.
    if (error) throw new Error(`invites could not be read: ${error.message}`);
    const now = Date.now();
    return (data ?? [])
      .filter((row) => row.family_id === ctx.familyId)
      .map((row): AccessNode => {
        const ended = !!row.expires_at && new Date(row.expires_at).getTime() <= now;
        return {
          id: row.id,
          ring: 'temporary',
          kind: 'invite',
          label: row.email,
          avatar: '✉️',
          role: INVITE_MEMBER_ROLES.has(row.role) ? row.role : undefined,
          startsAt: row.created_at,
          expiresAt: row.expires_at,
          status: ended ? 'expired' : 'pending',
          actions: ctx.viewerRole === 'parent' ? [{ type: 'revoke_invite', inviteId: row.id }] : [],
        };
      });
  },
  isOwner: async () => false,
  revoke: (ctx, nodeId) => revokePendingInvite(ctx, nodeId),
};

/**
 * Every source the access map reads, in the order their nodes are listed.
 * Helper passes (./helper-passes.ts) are in; the family-to-family links team
 * appends theirs.
 */
export const ACCESS_PROVIDERS: AccessProvider[] = [memberAccessProvider, inviteAccessProvider, helperPassAccessProvider];
