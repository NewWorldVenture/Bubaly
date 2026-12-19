// lib/family-os/briefings/audience.ts — what ONE recipient may be told.
//
// Spec §14: "Only include information the recipient is allowed to see."
// lib/briefing/build.ts is family-level — whoever opens it reads one brief, and
// the route narrows only a few reads (bills and medication schedules are not
// even queried for a non-manager). A per-person briefing needs the rule written
// down once, for every kind of row, so this module applies it before compose.ts
// sees anything. Nothing here invents a rule; each one is an existing rule of
// this repository, cited where it is used:
//
//   managers        parent | adult — lib/constants/roles.ts `isManager`, which
//                   is `can_manage_family` and what lib/ai/context/policy.ts
//                   `viewerFor(...).canManage` keys every manager-only slice on.
//
//   private         owner only. 0364/0416 "a private journal is private": SELECT
//                   is self; a private entry is NOT a parent's window, and a row
//                   with no owner is nobody's (the module could never read it
//                   back). A guardian does not see a child's private item either
//                   — 0416 says that is the product owner's call, not this file's.
//
//   health/finance  the managers and the person the row is about — the
//                   `policy-readers` shape of lib/autopilot/audience.ts
//                   `suggestionVisibleTo` (an insurance policy: managers plus the
//                   member it names), and the §4 rule lib/ai/context/policy.ts
//                   enforces for money/documents (managerOnly) and lib/memory/
//                   facts.ts `factsVisibleTo` for medical facts. A child's
//                   appointment is therefore the child's and their parents', and
//                   not a sibling's. Hidden ones are OMITTED, not collapsed to a
//                   count: the briefing route withholds bills and medication
//                   schedules from a non-manager without a trace, and a count
//                   ("your brother has 1 private appointment") is itself a detail.
//                   `guardianOf` is the one addition: an explicit, stored grant
//                   a caller passes for a non-manager carer (see types.ts).
//
//   children        a child sees their own items and the family's (no member):
//                   roles.ts — "Complete assigned chores and view their items".
//
//   guests          the family's items only, and not the household's activity
//                   tables or trips: lib/ai/context/policy.ts SLICE_ACCESS marks
//                   `activities` (school, sports) and `travel` hiddenFromGuests,
//                   and roles.ts — "View the shared calendar, lists and plans".
//
//   teen, caregiver the family's calendar as the existing brief shows it (the
//                   route reads every event family-wide), minus the sensitive
//                   and private rows above. Their own tasks and the family's;
//                   another person's chore is not theirs to be briefed on.
//
//   approvals       only to someone who can decide them: lib/services/approvals
//                   `openForDecision` refuses a non-manager, a `parentsOnly`
//                   threshold counts only parents, a row that is not `pending`
//                   or has expired cannot be decided, and a member who already
//                   voted is no longer being waited on.
//
//   reminders       a card's reminder by the card's audience (lib/autopilot/
//                   reminder-cards.ts `reminderVisibleTo` → `suggestionVisibleTo`:
//                   everyone | not-guests | policy-readers), and then the
//                   person rules above (a child reads only their own).
//
// Pure: no runtime import. tests/family-os-briefings.test.ts holds the manager
// and audience rules equal to `isManager` and `suggestionVisibleTo`, so the
// copy cannot drift from the code it cites.
import type {
  BriefingRecipient, RecordAudience, Sensitivity, StoredApproval, StoredDeadline, StoredEvent, StoredFacts,
  StoredRecordBase, StoredReminder, StoredTask, WithheldCounts,
} from './types';

export type WithheldReason = keyof WithheldCounts;

/** parent | adult — lib/constants/roles.ts `isManager`. */
export function isManagerRole(role: string | null | undefined): boolean {
  return role === 'parent' || role === 'adult';
}

/**
 * Tables whose rows are health detail. A subset of lib/ai/context/policy.ts
 * SENSITIVE_TABLES ("Health — everything past the allergy/diet flags"), plus
 * `appointments`, which carries a clinician (`provider`).
 */
export const HEALTH_TABLES: ReadonlySet<string> = new Set([
  'appointments', 'medical_profiles', 'medications', 'medication_schedules', 'medication_doses', 'health_visits',
  'health_providers', 'health_metrics', 'health_goals', 'immunizations', 'symptom_logs', 'care_log',
  'vacation_medical_information',
]);

/**
 * Tables whose rows are money detail: the money slice's sources (bills, budgets)
 * and the wallet tables lib/ai/context/policy.ts lists, plus the pending money
 * approvals lib/briefing/decisions.ts reads only for managers.
 */
export const FINANCE_TABLES: ReadonlySet<string> = new Set([
  'bills', 'budgets', 'transactions', 'subscriptions_tracked', 'financial_accounts', 'parent_approvals',
  'family_wallets', 'child_wallets', 'wallet_transactions', 'invest_holdings', 'invest_orders', 'tax_documents',
  'insurance_policies', 'family_insurance_policies', 'auto_insurance_policies',
]);

/** Calendar categories (lib/database.types EventCategory) that are health. */
const HEALTH_CATEGORIES: ReadonlySet<string> = new Set(['appointment', 'medication']);

/** Tables a guest is not briefed from (SLICE_ACCESS hiddenFromGuests: activities, travel). */
export const GUEST_HIDDEN_TABLES: ReadonlySet<string> = new Set([
  'school_events', 'sports_events', 'school_assignments', 'homework', 'vacations', 'trips',
]);

/** A record's sensitivity: the explicit value, else its table, else its calendar category. */
export function sensitivityOf(record: Pick<StoredRecordBase, 'sensitivity' | 'sourceTable'> & { category?: string | null }): Sensitivity {
  if (record.sensitivity) return record.sensitivity;
  if (HEALTH_TABLES.has(record.sourceTable)) return 'health';
  if (FINANCE_TABLES.has(record.sourceTable)) return 'finance';
  if (record.category && HEALTH_CATEGORIES.has(record.category)) return 'health';
  return 'none';
}

/** lib/autopilot/audience.ts `suggestionVisibleTo`, by audience. */
export function audienceAdmits(audience: RecordAudience, subjectIds: readonly string[], recipient: BriefingRecipient): boolean {
  switch (audience) {
    case 'policy-readers':
      return isManagerRole(recipient.role) || subjectIds.includes(recipient.memberId);
    case 'not-guests':
      return recipient.role !== 'guest';
    default:
      return true;
  }
}

type Subject = {
  sourceTable: string;
  ownerId?: string | null;
  isPrivate?: boolean;
  sensitivity: Sensitivity;
  /** Members the row is about; empty = the family's. */
  subjectIds: readonly string[];
  /** A task is someone's errand: other people's are not briefed to non-managers. */
  personal: boolean;
};

/**
 * Whether `recipient` may be told about a row, and if not, why. One decision
 * for every kind of record, in the order the rules above give.
 */
export function decide(recipient: BriefingRecipient, s: Subject): { visible: true } | { visible: false; reason: WithheldReason } {
  const me = recipient.memberId;
  const role = recipient.role;
  const manager = isManagerRole(role);
  const mine = s.subjectIds.includes(me) || (!!s.ownerId && s.ownerId === me);
  const familyWide = s.subjectIds.length === 0;

  // 1. Private: the owner, and nobody else — not a manager, not a guardian.
  if (s.isPrivate) {
    return s.ownerId && s.ownerId === me ? { visible: true } : { visible: false, reason: 'private' };
  }

  // 2. Health and money: managers and the person it is about (+ an explicit carer grant for health).
  if (s.sensitivity === 'health' || s.sensitivity === 'finance') {
    const aboutMe = s.subjectIds.includes(me);
    const granted = s.sensitivity === 'health'
      && role !== 'guest' && role !== 'child'
      && s.subjectIds.length > 0
      && s.subjectIds.every((id) => recipient.guardianOf?.includes(id) || id === me);
    if (!(manager || aboutMe || granted)) return { visible: false, reason: s.sensitivity };
  }

  if (manager) return { visible: true };

  // 3. Guests: the family's own items, outside the household's activities and trips.
  if (role === 'guest') {
    if (GUEST_HIDDEN_TABLES.has(s.sourceTable)) return { visible: false, reason: 'guestHidden' };
    return familyWide || mine ? { visible: true } : { visible: false, reason: 'notTheirs' };
  }

  // 4. Children: their own and the family's.
  if (role === 'child') {
    return familyWide || mine ? { visible: true } : { visible: false, reason: 'notTheirs' };
  }

  // 5. Teens and caregivers (and any role this build does not know, which gets
  //    the narrower of the two answers): the family calendar, but only their
  //    own and the family's errands.
  if (role !== 'teen' && role !== 'caregiver') {
    return familyWide || mine ? { visible: true } : { visible: false, reason: 'notTheirs' };
  }
  if (s.personal && !familyWide && !mine) return { visible: false, reason: 'notTheirs' };
  return { visible: true };
}

export function canSeeEvent(recipient: BriefingRecipient, e: StoredEvent) {
  return decide(recipient, {
    sourceTable: e.sourceTable, ownerId: e.ownerId, isPrivate: e.isPrivate,
    sensitivity: sensitivityOf(e), subjectIds: e.memberIds ?? [], personal: false,
  });
}

export function canSeeTask(recipient: BriefingRecipient, t: StoredTask) {
  return decide(recipient, {
    sourceTable: t.sourceTable, ownerId: t.ownerId, isPrivate: t.isPrivate,
    sensitivity: sensitivityOf(t), subjectIds: t.assigneeIds ?? [], personal: true,
  });
}

export function canSeeDeadline(recipient: BriefingRecipient, d: StoredDeadline) {
  return decide(recipient, {
    sourceTable: d.sourceTable, ownerId: d.ownerId, isPrivate: d.isPrivate,
    sensitivity: sensitivityOf(d), subjectIds: d.memberIds ?? [], personal: true,
  });
}

export function canSeeReminder(recipient: BriefingRecipient, r: StoredReminder) {
  const subjectIds = r.memberIds ?? [];
  if (r.audience && !audienceAdmits(r.audience, subjectIds, recipient)) return { visible: false as const, reason: 'audience' as const };
  return decide(recipient, {
    sourceTable: r.sourceTable, ownerId: r.ownerId, isPrivate: r.isPrivate,
    sensitivity: sensitivityOf(r), subjectIds, personal: true,
  });
}

/**
 * Whether `recipient` is being waited on for this decision. Decision rights
 * come first (only a decider is shown an approval at all), then the row's own
 * privacy and sensitivity, which a manager passes anyway.
 */
export function canDecideApproval(recipient: BriefingRecipient, a: StoredApproval, now: Date) {
  if (!isManagerRole(recipient.role)) return { visible: false as const, reason: 'notDecider' as const };
  if (a.deciders === 'parents' && recipient.role !== 'parent') return { visible: false as const, reason: 'notDecider' as const };
  if (a.votedMemberIds?.includes(recipient.memberId)) return { visible: false as const, reason: 'notDecider' as const };
  if (a.expiresAt) {
    const exp = Date.parse(a.expiresAt);
    if (Number.isFinite(exp) && exp <= now.getTime()) return { visible: false as const, reason: 'notDecider' as const };
  }
  return decide(recipient, {
    sourceTable: a.sourceTable, ownerId: a.ownerId, isPrivate: a.isPrivate,
    sensitivity: a.subject === 'money' ? 'finance' : sensitivityOf(a), subjectIds: a.memberIds ?? [], personal: false,
  });
}

export function emptyWithheld(): WithheldCounts {
  return { private: 0, health: 0, finance: 0, notTheirs: 0, guestHidden: 0, notDecider: 0, audience: 0 };
}

/** The facts `recipient` may be briefed on, and a count of what was left out (for audit, never rendered). */
export function factsForRecipient(
  recipient: BriefingRecipient,
  facts: StoredFacts,
  now: Date,
): { facts: Required<StoredFacts>; withheld: WithheldCounts } {
  const withheld = emptyWithheld();
  function keep<T>(rows: readonly T[] | undefined, rule: (row: T) => { visible: boolean; reason?: WithheldReason }): T[] {
    const out: T[] = [];
    for (const row of rows ?? []) {
      const d = rule(row);
      if (d.visible) out.push(row);
      else if (d.reason) withheld[d.reason] += 1;
    }
    return out;
  }
  return {
    facts: {
      events: keep(facts.events, (e) => canSeeEvent(recipient, e)),
      tasks: keep(facts.tasks, (t) => canSeeTask(recipient, t)),
      approvals: keep(facts.approvals, (a) => canDecideApproval(recipient, a, now)),
      reminders: keep(facts.reminders, (r) => canSeeReminder(recipient, r)),
      deadlines: keep(facts.deadlines, (d) => canSeeDeadline(recipient, d)),
    },
    withheld,
  };
}
