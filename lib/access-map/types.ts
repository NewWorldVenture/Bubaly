// The family access map's shared contract (app/(app)/family/access).
//
// The map draws everyone who can reach the family on three rings around its
// Chief of Staff, and every node carries the edits the viewer may make to it.
// The nodes come from providers (lib/access-map/providers.ts): the members and
// invites provider is built; family-to-family links and time-limited helpers
// are being built by other teams and plug in by appending a provider, so the
// page and the map never change for them. This file is types only, so the
// browser and the server can both import it.

import type { MemberRole } from '@/lib/constants/roles';

/**
 * The three rings, inside out:
 *   family     the household itself: parents, adults, teens, children
 *   extended   people close to the family who are not in it day to day
 *              (grandparents on the guest portal) and other families'
 *              Chief of Staff bots linked to this one
 *   temporary  access that is meant to end: caregivers, invites not yet
 *              accepted, time-limited helpers such as a babysitter
 */
export type AccessRing = 'family' | 'extended' | 'temporary';

export const ACCESS_RINGS: readonly AccessRing[] = ['family', 'extended', 'temporary'];

export type AccessNodeKind = 'member' | 'invite' | 'family_link' | 'helper_grant' | 'consent_grant';

export type AccessNodeStatus = 'active' | 'pending' | 'paused' | 'expired';

/** One choice in a `change_scope` action: the stored value and its label, already in the viewer's language. */
export type AccessScopeOption = { value: string; label: string };

/**
 * What the map may offer on a node. The member and invite actions name the
 * existing family actions they call; the last three are generic and go back to
 * the provider that supplied the node, by its id, through the access actions
 * (app/(app)/family/access-actions.ts).
 */
export type AccessAction =
  /** Moving someone between rings is a role change (guest ↔ caregiver ↔ adult). `allowed` is what this viewer may give. */
  | { type: 'change_role'; memberId: string; current: MemberRole; allowed: MemberRole[] }
  | { type: 'open_bot'; memberId: string; href: string }
  | { type: 'pause_bot'; memberId: string; expectedUpdatedAt: string | null }
  | { type: 'resume_bot'; memberId: string; expectedUpdatedAt: string | null }
  | { type: 'remove_member'; memberId: string }
  | { type: 'revoke_invite'; inviteId: string }
  /** `latest`: the furthest end the provider accepts, if it has one. */
  | { type: 'change_expiry'; providerId: string; nodeId: string; current: string | null; latest?: string | null }
  | { type: 'change_scope'; providerId: string; nodeId: string; current: string[]; options: AccessScopeOption[] }
  | { type: 'revoke_grant'; providerId: string; nodeId: string };

export type AccessActionType = AccessAction['type'];

/** One kind of action, by its type. */
export type AccessActionOf<K extends AccessActionType> = Extract<AccessAction, { type: K }>;
export type ChangeRoleAction = AccessActionOf<'change_role'>;
export type PauseOrResumeBotAction = AccessActionOf<'pause_bot' | 'resume_bot'>;
export type RemoveMemberAction = AccessActionOf<'remove_member'>;
export type RevokeInviteAction = AccessActionOf<'revoke_invite'>;
export type ChangeExpiryAction = AccessActionOf<'change_expiry'>;
export type ChangeScopeAction = AccessActionOf<'change_scope'>;
export type RevokeGrantAction = AccessActionOf<'revoke_grant'>;

export type AccessNode = {
  /** Unique within its provider. The map keys a node by provider and id together. */
  id: string;
  ring: AccessRing;
  kind: AccessNodeKind;
  /** Display text, already in the viewer's language (a name, a family's name, an address). */
  label: string;
  sublabel?: string;
  /** An emoji or a short initial drawn in the node when there is no bot face. */
  avatar?: string;
  /** For a member, their role: the map shows it in the viewer's language itself. */
  role?: MemberRole;
  /** The member's own bot, or null when the viewer may not see it. */
  bot?: { name: string; avatar: string; paused: boolean } | null;
  startsAt?: string | null;
  /** When the access ends on its own (ISO). Null or absent: it does not. */
  expiresAt?: string | null;
  /** What a grant covers, already in the viewer's language (e.g. "Medicine taken: yes or no"). */
  scope?: string[];
  status: AccessNodeStatus;
  /** Only what this viewer may do. Empty for a read-only node. */
  actions: AccessAction[];
};

/** A node as the map receives it: tagged with the provider that supplied it. */
export type AccessMapNode = AccessNode & { providerId: string };

/** Who is looking, as every provider is told. */
export type AccessContext = {
  familyId: string;
  viewerMemberId: string;
  viewerRole: MemberRole;
  /** The viewer's account, for the audit row a mutating call writes. */
  viewerUserId: string;
};

/**
 * Why a provider refused or could not make a change. The access actions turn
 * these into the viewer's language, so a provider never needs translations to
 * say no.
 */
export type AccessRefusal = 'not_allowed' | 'not_found' | 'no_longer_pending' | 'invalid' | 'failed';

export type AccessMutationResult = { ok: true } | { ok: false; reason: AccessRefusal };

export type AccessProvider = {
  /** Stable and unique among providers; the map sends it back with every generic edit. */
  id: string;
  /** The ring its nodes are drawn on (a node's own `ring` wins, so one provider may fill two). */
  ring: AccessRing;
  /** The kinds of node it supplies, so the map can say which kinds are still to come. */
  kinds: readonly AccessNodeKind[];
  /** The nodes this viewer may see, each with only the actions this viewer may take. */
  list(ctx: AccessContext): Promise<AccessNode[]>;
  /** Whether the viewer owns the grant behind this node (they may then edit it without being a parent). */
  isOwner?(ctx: AccessContext, nodeId: string): Promise<boolean>;
  revoke?(ctx: AccessContext, nodeId: string): Promise<AccessMutationResult>;
  /** `expiresAt` null: no end. */
  changeExpiry?(ctx: AccessContext, nodeId: string, expiresAt: string | null): Promise<AccessMutationResult>;
  changeScope?(ctx: AccessContext, nodeId: string, scope: string[]): Promise<AccessMutationResult>;
};

/** The viewer as the map needs them. */
export type AccessViewer = {
  memberId: string;
  role: MemberRole;
  /** Whether this viewer may change access from the map: a parent. */
  canEdit: boolean;
};
