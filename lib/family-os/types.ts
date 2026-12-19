// Family OS vertical slice — shared types.
//
// Vocabulary: the spec calls each person's assistant a "digital twin". In code
// it is a MemberBot, because `lib/twin/` already names the household what-if
// simulator. The family-level assistant is the Chief of Staff, named "Bubaly".
//
// Every record carries `familyId`. Stores refuse a read or write whose family
// does not match, so one family can never reach another family's rows even
// through an id it guessed.

import type { TrustRole } from '@/lib/trust/engine';

/**
 * Spec §10 action levels. A bot may only act at or below the level its owner
 * granted, and the policy engine can still raise a single action to
 * `execute_with_approval`.
 */
export const PERMISSION_LEVELS = ['observe', 'recommend', 'draft', 'execute_with_approval', 'preauthorized'] as const;
export type PermissionLevel = (typeof PERMISSION_LEVELS)[number];

/**
 * Where a communication identity stands. Spec §13: never show an address or
 * number as active until the provider confirms it. The demo never provisions
 * anything, so every identity it builds is `demo`. A real family's identity is
 * `not_set_up` until provisioning starts (the real-families work owns that).
 */
export type IdentityStatus = 'demo' | 'not_set_up' | 'pending' | 'active' | 'failed';
export type CommIdentity = { kind: 'email' | 'phone'; value: string | null; status: IdentityStatus };

export type FamilyMember = {
  id: string;
  familyId: string;
  name: string;
  role: TrustRole;
  /** Member's own consent: may their bot tell the Chief of Staff when they are busy (never what they are doing)? */
  shareFreeBusyWithChiefOfStaff: boolean;
};

export type MemberBot = {
  id: string;
  familyId: string;
  memberId: string;
  /** "Sarah's Bubaly". The bot represents its owner; it never claims to be them. */
  displayName: string;
  permissionLevel: PermissionLevel;
  paused: boolean;
  email: CommIdentity;
  phone: CommIdentity;
};

export type ChiefOfStaff = {
  id: string;
  familyId: string;
  displayName: 'Bubaly';
  paused: boolean;
  email: CommIdentity;
  phone: CommIdentity;
};

export type Family = {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  chiefOfStaff: ChiefOfStaff;
  members: FamilyMember[];
  memberBots: MemberBot[];
};

/** A calendar entry. `visibility: 'private'` events belong to one member and never leave their bot except as busy time. */
export type CalendarEvent = {
  id: string;
  familyId: string;
  title: string;
  startsAt: string;
  endsAt: string;
  ownerMemberId: string | null;
  attendeeMemberIds: string[];
  visibility: 'shared' | 'private';
  /** Which system holds the event. `demo` means it exists only in this demo store. */
  provider: 'demo' | 'bubaly';
  createdByWorkflowId?: string;
};

/** Busy time a member bot shares with the Chief of Staff: no title, no attendees, no location. */
export type BusyBlock = { startsAt: string; endsAt: string };

export type ProposedSlot = { startsAt: string; endsAt: string; label: string };

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired';
export type Approval = {
  id: string;
  familyId: string;
  workflowId: string;
  title: string;
  summary: string;
  requestedBy: string;
  /** Members the event is for. */
  attendeeMemberIds: string[];
  /** Members allowed to decide. */
  approverMemberIds: string[];
  options: ProposedSlot[];
  status: ApprovalStatus;
  expiresAt: string;
  decidedBy?: string;
  decidedAt?: string;
  chosenOption?: number;
};

export type Notification = {
  id: string;
  familyId: string;
  workflowId: string;
  toMemberId: string;
  channel: 'in_app';
  body: string;
  /** In-app only today, so nothing leaves the system either way. `demo_recorded` is the demo store's; `recorded` is a real family's. */
  delivery: 'demo_recorded' | 'recorded';
};

/**
 * The family hub (owner's diagram, December 18): each person talks to their
 * own bot, each bot talks to the Chief of Staff, and bots never talk to each
 * other. A message names one member, whose bot it is, and one of four edges,
 * so a bot-to-bot message cannot be expressed. The database enforces the same
 * shape (family_os_messages).
 */
export const MESSAGE_EDGES = ['member_to_bot', 'bot_to_member', 'bot_to_chief', 'chief_to_bot'] as const;
export type MessageEdge = (typeof MESSAGE_EDGES)[number];
export type BotMessage = {
  id: string;
  familyId: string;
  /** The member whose bot sends or receives it. */
  memberId: string;
  edge: MessageEdge;
  workflowId: string | null;
  body: string;
  at: string;
};

export type WorkflowState = 'received' | 'awaiting_approval' | 'completed' | 'rejected' | 'expired' | 'failed' | 'refused' | 'answered';
export type WorkflowStepKind =
  | 'request_received' | 'requester_authorized' | 'request_interpreted' | 'availability_requested'
  | 'availability_received' | 'slots_suggested' | 'approval_requested' | 'approval_decided'
  | 'slot_rechecked' | 'event_created' | 'members_notified' | 'workflow_completed' | 'workflow_refused'
  | 'forwarded_by_member_bot' | 'handed_to_specialist' | 'specialist_answered';
export type WorkflowStep = { kind: WorkflowStepKind; at: string; actor: string; detail: string };
export type Workflow = {
  id: string;
  familyId: string;
  /** `specialist_request`: not an event; the Chief of Staff handed it to a specialist agent. */
  kind: 'schedule_family_event' | 'specialist_request';
  requestText: string;
  requestedBy: string;
  state: WorkflowState;
  steps: WorkflowStep[];
  approvalId?: string;
  eventId?: string;
};

export type AuditEntry = { familyId: string; at: string; actor: string; action: string; target: string; detail: string };
