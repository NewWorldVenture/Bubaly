// Linked families ("kin") — shared types.
//
// Two families on Bubaly can link, so their Chief of Staff bots can plan
// together: a birthday party, Thanksgiving, a cousins' sleepover. The rules
// that shape every type here (docs/architecture/family-os-linked-families.md):
//
//   1. Only Chief of Staff talks to Chief of Staff. A member bot never hears
//      from another family; each Chief of Staff asks its own members' bots.
//   2. A link needs a manager's yes on BOTH sides, and either side can revoke
//      or block it at any moment.
//   3. Each side decides what it shares, through its own grant. Nothing a
//      family shares is set by the other family.
//   4. By default a linked family learns only whether proposed times work for
//      the family (never busy blocks, titles, places or who is busy), plus what
//      a parent explicitly puts in an RSVP.
//   5. Health facts never cross by default. A care check-in ("did Dad take his
//      medicine today?") is answered only under a grant from the person it is
//      about, naming who may ask, and only as taken / not yet.
//   6. Every message is untrusted data: validated, length-capped, never acted
//      on as an instruction, and recorded on both sides.

import type { ProposedSlot } from '../types';

/** What one family lets a linked family do. Held per side; only that side's managers change it. */
export const KIN_SCOPES = [
  /** Answer "does this time work?" for proposed times (yes / no / unknown per time; nothing else). */
  'availability',
  /** Receive invitations to shared events. */
  'invites',
  /** Share first names of people a parent RSVPs (otherwise only headcounts cross). */
  'attendee_names',
] as const;
export type KinScope = (typeof KIN_SCOPES)[number];

/** Scopes a new link starts with. Care check-ins are never a family-wide scope: see CareGrant. */
export const DEFAULT_KIN_SCOPES: readonly KinScope[] = ['availability', 'invites', 'attendee_names'];

export type KinLinkStatus = 'pending' | 'active' | 'revoked' | 'blocked' | 'expired';

export type KinLink = {
  id: string;
  /** The family whose manager created the invite code. */
  inviterFamilyId: string;
  /** Set once a manager of the other family redeems the code. */
  inviteeFamilyId: string | null;
  status: KinLinkStatus;
  /** SHA-256 of the one-time code. The code itself is shown once to the inviting manager and never stored. */
  codeHash: string;
  codeExpiresAt: string;
  failedAttempts: number;
  createdByMemberId: string;
  acceptedByMemberId?: string;
  createdAt: string;
  acceptedAt?: string;
  endedByFamilyId?: string;
  endedAt?: string;
};

/** One side's terms for a link. */
export type KinGrant = {
  linkId: string;
  /** The family granting (the side these terms belong to). */
  familyId: string;
  /** What this family calls the other: "Uncle Ben's family". Private to this side. */
  label: string;
  scopes: KinScope[];
  /** Answer availability polls automatically. Off means a manager sees each poll first. */
  autoAnswerAvailability: boolean;
  updatedByMemberId: string;
  updatedAt: string;
};

// ── messages between Chiefs of Staff ─────────────────────────────────────────

export type SlotAnswer = 'works' | 'does_not_work' | 'unknown';
export type InviteAudience = 'everyone' | 'adults' | 'kids';

export type KinPayload =
  | { kind: 'event.poll'; eventId: string; title: string; hostLabel: string; slots: ProposedSlot[]; audience: InviteAudience; answerBy: string }
  | { kind: 'event.poll_answer'; eventId: string; answers: SlotAnswer[] }
  | { kind: 'event.invite'; eventId: string; title: string; hostLabel: string; slot: ProposedSlot; audience: InviteAudience; rsvpBy: string; note: string; extras: SharedExtras }
  | { kind: 'event.rsvp'; eventId: string; response: RsvpResponse }
  | { kind: 'event.update'; eventId: string; change: 'cancelled' | 'lists' | 'carpool'; note: string; extras?: SharedExtras }
  | { kind: 'event.claim'; eventId: string; listKind: SignupKind; itemId: string; action: 'claim' | 'release' }
  | { kind: 'event.reminder'; eventId: string; title: string; slot: ProposedSlot; daysBefore: number }
  /** Asker side asks the subject to turn check-ins on. `askerRef` is the asker's own member id in the asking family. */
  | { kind: 'care.access_request'; topic: CareTopic; subjectRef: string; askerRef: string; askerName: string }
  | { kind: 'care.ask'; topic: CareTopic; subjectRef: string; askerRef: string }
  | { kind: 'care.answer'; topic: CareTopic; subjectRef: string; answer: CareAnswer; asOf: string };

export type KinMessageKind = KinPayload['kind'];

export type KinMessage = {
  id: string;
  linkId: string;
  fromFamilyId: string;
  toFamilyId: string;
  /** Unique per sending family: a retried send is stored once. */
  idempotencyKey: string;
  sentAt: string;
  payload: KinPayload;
};

// ── shared events ────────────────────────────────────────────────────────────

export type SignupKind = 'potluck' | 'gift' | 'carpool_seat';

export type SignupItem = {
  id: string;
  label: string;
  /** Someone has it covered. What every family sees. */
  taken: boolean;
  /**
   * Which linked family claimed it. Held by the host's Chief of Staff to settle
   * races; a guest is told only about its own claim. For `gift` the host
   * family's people never see it (it's a surprise): views go through
   * hostExtrasView, and the database keeps gift claims in their own table.
   */
  claimedByFamilyId: string | null;
};

export type SharedExtras = {
  potluck: SignupItem[];
  /** The guest of honour's wish list. Claims are hidden from the host family. */
  gifts: SignupItem[];
  /** Seats offered and rides asked for. No addresses: a coarse area only, and families arrange the rest once both say yes. */
  carpool: { offers: CarpoolOffer[]; requests: CarpoolRequest[] };
};

export type CarpoolOffer = { familyId: string; seats: number; area: string };
export type CarpoolRequest = { familyId: string; seats: number; area: string };

export type RsvpResponse = {
  answer: 'yes' | 'no' | 'maybe';
  adults: number;
  kids: number;
  /** First names, only when this side's grant includes `attendee_names`. */
  names: string[];
  /** What the guest family's parent typed to the host (an allergy, "arriving late"). Never filled from stored health data. */
  note: string;
  /** Seats this family can offer, or needs, and a coarse area ("north side"). Never an address. */
  carpool?: { offerSeats: number; needSeats: number; area: string };
};

export type SharedEventState = 'draft' | 'polling' | 'awaiting_lock' | 'invited' | 'cancelled' | 'done';

export type GuestFamily = {
  familyId: string;
  linkId: string;
  /** What the HOST calls this family. */
  label: string;
  pollAnswers: SlotAnswer[] | null;
  rsvp: RsvpResponse | null;
};

/** A guest who is not on Bubaly: reached by a one-person RSVP link sent by email or text. */
export type OutsideGuest = {
  id: string;
  name: string;
  channel: 'email' | 'sms';
  /** Where the invite goes. Held by the host family only. */
  address: string;
  /** SHA-256 of the RSVP token in their link. */
  tokenHash: string;
  tokenExpiresAt: string;
  rsvp: RsvpResponse | null;
  /** The invite text waits for a host manager's yes before anything is sent. */
  delivery: 'draft' | 'approved' | 'sent' | 'demo_recorded';
};

export type SharedEvent = {
  id: string;
  hostFamilyId: string;
  /** How guests see the host: the host family's own name ("The Rivera family"). */
  hostName: string;
  title: string;
  audience: InviteAudience;
  durationMin: number;
  /** Times the host family is free, offered to guests. */
  candidateSlots: ProposedSlot[];
  chosenSlot: ProposedSlot | null;
  state: SharedEventState;
  guests: GuestFamily[];
  outsideGuests: OutsideGuest[];
  extras: SharedExtras;
  note: string;
  answerBy: string;
  rsvpBy: string | null;
  createdByMemberId: string;
  createdAt: string;
  /** Reminders already sent, as days-before values. */
  remindersSent: number[];
};

/** A guest family's own view of an invitation it received. Lives in the guest family's store only. */
export type ReceivedInvite = {
  id: string;
  /** The guest family (owner of this record). */
  familyId: string;
  linkId: string;
  hostFamilyId: string;
  eventId: string;
  title: string;
  hostLabel: string;
  audience: InviteAudience;
  slots: ProposedSlot[];
  /** Set once the host locks a time and sends the invitation. */
  slot: ProposedSlot | null;
  pollAnswers: SlotAnswer[] | null;
  state: 'poll_pending_review' | 'poll_answered' | 'invited' | 'rsvp_sent' | 'cancelled';
  rsvp: RsvpResponse | null;
  /** The event on this family's own calendar once it RSVPs yes. */
  calendarEventId: string | null;
  note: string;
  extras: SharedExtras | null;
};

/** An in-app note to one person, written by their own family's Chief of Staff. Nothing leaves the app. */
export type KinNotice = {
  id: string;
  familyId: string;
  toMemberId: string;
  body: string;
  at: string;
  /** What it is about: a shared event id, a link id or a care grant id. */
  about: string;
};

// ── care check-ins ───────────────────────────────────────────────────────────

/** Only one topic today. Each topic is a single yes/no fact, never a list of medicines or a condition. */
export const CARE_TOPICS = ['medication_taken_today'] as const;
export type CareTopic = (typeof CARE_TOPICS)[number];
export type CareAnswer = 'taken' | 'not_yet' | 'unknown' | 'not_shared';

/**
 * Permission from the person the fact is about (or their guardian, for a child)
 * for named people in one linked family to ask one topic. Off unless they make it.
 */
export type CareGrant = {
  id: string;
  /** The subject's family. */
  familyId: string;
  subjectMemberId: string;
  /** Who turned it on: the subject themselves, or a guardian of a child subject. */
  grantedByMemberId: string;
  linkId: string;
  /** The linked family allowed to ask. */
  askerFamilyId: string;
  /** Who in that family may ask. The asking family names them; the subject sees and approves the list. */
  askerMemberIds: string[];
  topic: CareTopic;
  /** A short label the asking family can use for the subject: "Dad". */
  subjectRef: string;
  createdAt: string;
  revokedAt?: string;
};

/** What the subject's family can see about every check-in: who asked, when, and what was answered. */
export type CareCheckinRecord = {
  id: string;
  familyId: string;
  subjectMemberId: string;
  askerFamilyId: string;
  askerMemberId: string;
  topic: CareTopic;
  answer: CareAnswer;
  at: string;
};

/** Where a family's own medication log is read. Answers for one day only, with no medicine names. */
export interface CareSource {
  medicationTakenToday(input: { familyId: string; memberId: string; dayKey: string }): Promise<'taken' | 'not_yet' | 'unknown'>;
}
