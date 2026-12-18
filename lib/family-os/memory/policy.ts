// Digital twin memory (spec section 9): who may read, write, correct and forget
// a memory, stated once, with no runtime imports.
//
// PURE ON PURPOSE. This file imports nothing at runtime, so the rules can be
// run by any harness (and by the browser, should a screen want to grey out a
// button), and so the service can apply exactly the same function to every row
// the database hands it. The database half is the twin memory migration's RLS
// (`may_read_member_memory`, `may_change_member_memory`,
// `may_add_member_memory`); this file restates it and adds the one thing RLS
// cannot see — WHICH AGENT is asking, because every agent runs as the person it
// acts for.
//
// THE RULES
//
//   Scopes. 'family' is household memory (no owner). 'private' is the owner's
//   alone, except that a CHILD's private memory is also the family's guardians'
//   (a parent or adult). 'guardians' is the owner plus the guardians, and only
//   exists for a child or teen owner. A parent never reads an adult's or a
//   teen's private memory; siblings, caregivers and guests never read anybody's
//   personal memory.
//
//   Sensitive household rows (health, money, credentials) are read by
//   managers, the member they are about and their author — the posture
//   lib/memory/facts.ts factsVisibleTo already takes for family_facts.
//
//   Agents. An agent reads a row only when (1) the person it acts for may read
//   it, (2) its id is in `agent_ids` or `agent_ids` is empty, and (3) the row is
//   household memory, or it is the personal memory OF the person it acts for,
//   or the row names this agent explicitly in `agent_ids` (an opt-in grant made
//   by someone who could see the row). So the Chief of Staff reads the
//   household's memory and the personal memory of whoever it is working for,
//   and nothing else's unless it was named. A sensitive household row reaches
//   an agent only when the row names it.
//
//   Consent. Whatever an agent (or a run with nobody in it) writes is
//   'proposed'. Only a person's own words become 'confirmed' on write, and only
//   a person confirms or rejects a proposal. Only 'confirmed', unexpired,
//   un-superseded rows are ever recalled.
//
// The sensitive-term rule is lib/memory/facts.ts `isSensitiveMemory`. It is
// not imported here (that module imports roles at runtime); the service, which
// is not pure, applies it and passes the answer in as `isSensitive`.

export const MEMORY_CATEGORIES = [
  'family_shared',
  'individual_private',
  'preferences',
  'routines',
  'relationships',
  'scheduling_history',
  'task_history',
  'communication_preferences',
  'household_knowledge',
  'documents_reference',
] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

export const MEMORY_SCOPES = ['family', 'private', 'guardians'] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];

export const MEMORY_SOURCES = ['user', 'agent', 'import'] as const;
export type MemorySource = (typeof MEMORY_SOURCES)[number];

export const CONSENT_STATES = ['confirmed', 'proposed', 'rejected'] as const;
export type ConsentState = (typeof CONSENT_STATES)[number];

/** The family's generalist agent. It gets no wider reach than any other agent. */
export const CHIEF_OF_STAFF_AGENT = 'chief_of_staff';

/** Agent ids as the twin memory migration's CHECK accepts them. */
export const AGENT_ID_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
export const MAX_AGENT_IDS = 16;

/** Mirrors the twin memory migration's content CHECK (the service writes at most this much). */
export const MAX_MEMORY_CONTENT = 2000;

export type MemberRole = 'parent' | 'adult' | 'teen' | 'child' | 'caregiver' | 'guest';
export type ViewerRole = MemberRole | 'system';

/** The person (or system run) a read or write is for, plus the agent doing it, if any. */
export type MemoryViewer = {
  familyId: string;
  role: ViewerRole;
  /** `family_members.id` of the person; null for a system run. */
  memberId: string | null;
  /** auth user id of the person; null for a system run. */
  userId: string | null;
  /** Set when an agent is acting. It acts FOR `memberId`. */
  agentId?: string | null;
};

/** The columns the rules read, plus the owner's role in this family. */
export type MemoryAccessRow = {
  family_id: string;
  scope: MemoryScope | string;
  owner_member_id: string | null;
  /** The owner's role in this family; undefined/null when unknown (fails closed). */
  owner_role?: MemberRole | string | null;
  subject_member_id: string | null;
  created_by: string | null;
  is_sensitive: boolean;
  agent_ids: readonly string[] | null;
  consent_state: ConsentState | string;
  expires_at: string | null;
};

export function isMemoryCategory(value: unknown): value is MemoryCategory {
  return typeof value === 'string' && (MEMORY_CATEGORIES as readonly string[]).includes(value);
}

export function isMemoryScope(value: unknown): value is MemoryScope {
  return typeof value === 'string' && (MEMORY_SCOPES as readonly string[]).includes(value);
}

export function isManagerRole(role: string | null | undefined): boolean {
  return role === 'parent' || role === 'adult';
}

/** A child or teen account: the ones a guardian has a say over. */
export function isMinorRole(role: string | null | undefined): boolean {
  return role === 'child' || role === 'teen';
}

export function isValidAgentId(value: unknown): value is string {
  return typeof value === 'string' && AGENT_ID_PATTERN.test(value);
}

/** Lower-cased, de-duplicated agent ids; null when any is malformed or there are too many. */
export function normalizeAgentIds(ids: readonly unknown[] | null | undefined): string[] | null {
  if (ids == null) return [];
  const out: string[] = [];
  for (const raw of ids) {
    if (typeof raw !== 'string') return null;
    const id = raw.trim().toLowerCase();
    if (!isValidAgentId(id)) return null;
    if (!out.includes(id)) out.push(id);
  }
  return out.length > MAX_AGENT_IDS ? null : out;
}

function isSelf(viewer: MemoryViewer, memberId: string | null): boolean {
  return Boolean(viewer.memberId) && memberId !== null && viewer.memberId === memberId;
}

/** The person-level read rule: the twin memory migration's `may_read_member_memory`, for the viewer's own role. */
export function personMayRead(row: MemoryAccessRow, viewer: MemoryViewer): boolean {
  if (row.family_id !== viewer.familyId) return false;
  // A system run (service role) is not a person; it reads what RLS would not
  // filter for it. It never reads on an agent's behalf without a person — an
  // agent run is scoped to the person it acts for (see mayRead).
  if (viewer.role === 'system') return true;
  switch (row.scope) {
    case 'family':
      return !row.is_sensitive
        || isManagerRole(viewer.role)
        || isSelf(viewer, row.subject_member_id)
        || (Boolean(viewer.userId) && row.created_by === viewer.userId);
    case 'private':
      return isSelf(viewer, row.owner_member_id)
        || (isManagerRole(viewer.role) && row.owner_role === 'child');
    case 'guardians':
      return isSelf(viewer, row.owner_member_id)
        || (isManagerRole(viewer.role) && isMinorRole(row.owner_role));
    default:
      return false;
  }
}

function namesAgent(row: Pick<MemoryAccessRow, 'agent_ids'>, agentId: string): boolean {
  return (row.agent_ids ?? []).includes(agentId);
}

/** Whether `agent_ids` admits this agent: empty admits any agent. */
export function agentListAdmits(row: Pick<MemoryAccessRow, 'agent_ids'>, agentId: string): boolean {
  const ids = row.agent_ids ?? [];
  return ids.length === 0 || ids.includes(agentId);
}

/**
 * The full read rule. Without an agent it is the person rule. With one, the
 * person must be able to read the row AND the agent rules hold.
 */
export function mayRead(row: MemoryAccessRow, viewer: MemoryViewer): boolean {
  const agent = viewer.agentId ?? null;
  if (agent === null) return personMayRead(row, viewer);
  if (!isValidAgentId(agent)) return false;
  // An agent acting for nobody reads nothing personal and nothing sensitive.
  if (!personMayRead(row, viewer)) return false;
  if (!agentListAdmits(row, agent)) return false;
  if (row.scope === 'family') {
    return !row.is_sensitive || namesAgent(row, agent);
  }
  // Personal memory: the acting-for person's own, or a row that names this agent.
  return isSelf(viewer, row.owner_member_id) || namesAgent(row, agent);
}

/** the twin memory migration's `may_change_member_memory`: readable, and a household row is a manager's, its author's or its subject's. */
export function personMayChange(row: MemoryAccessRow, viewer: MemoryViewer): boolean {
  if (!personMayRead(row, viewer)) return false;
  if (viewer.role === 'system') return true;
  if (row.scope !== 'family') return true;
  return isManagerRole(viewer.role)
    || (Boolean(viewer.userId) && row.created_by === viewer.userId)
    || isSelf(viewer, row.subject_member_id);
}

/** Forgetting is a person's act (or a system sweep's), never an agent's. */
export function mayForget(row: MemoryAccessRow, viewer: MemoryViewer): boolean {
  if (viewer.agentId) return false;
  return personMayChange(row, viewer);
}

/** Confirming or rejecting a proposal is a person's act: agents and system runs cannot consent. */
export function mayDecideProposal(row: MemoryAccessRow, viewer: MemoryViewer): boolean {
  if (viewer.agentId || viewer.role === 'system') return false;
  if (row.consent_state !== 'proposed') return false;
  return personMayChange(row, viewer);
}

/**
 * Correcting a memory: a person who may change it writes a confirmed
 * replacement; an agent acting for someone who may change it proposes one
 * (and must be able to read the row itself).
 */
export function mayCorrect(row: MemoryAccessRow, viewer: MemoryViewer): boolean {
  if (row.consent_state !== 'confirmed') return false;
  if (viewer.agentId && !mayRead(row, viewer)) return false;
  return personMayChange(row, viewer);
}

export type WriteTarget = {
  familyId: string;
  scope: MemoryScope;
  ownerMemberId: string | null;
  /** The owner's role in this family; null when the owner is not a member here. */
  ownerRole: MemberRole | string | null;
  subjectMemberId: string | null;
  /** False when a subject was named and is not a member of this family. */
  subjectInFamily: boolean;
  isSensitive: boolean;
};

export type WriteActor = MemoryViewer & {
  /** 'member' = a signed-in person, 'ai' = an assistant turn, 'system' = a run with nobody in it. */
  actorKind: 'member' | 'ai' | 'system';
  /** What the caller says the words are. An agent's are always 'agent'. */
  source: MemorySource;
};

export type WriteDecision =
  | { ok: true; consentState: Extract<ConsentState, 'confirmed' | 'proposed'>; source: MemorySource }
  | { ok: false; reason: 'wrong_family' | 'scope_owner' | 'owner_not_member' | 'subject_not_member' | 'guardians_need_minor' | 'not_yours' | 'guest_household' };

/**
 * May this actor file this memory, and in which consent state? The structural
 * half is the twin memory migration's `may_add_member_memory`; the consent half is this module's:
 * an agent, an assistant turn or a run with nobody in it only ever PROPOSES.
 */
export function decideWrite(target: WriteTarget, actor: WriteActor): WriteDecision {
  if (target.familyId !== actor.familyId) return { ok: false, reason: 'wrong_family' };
  if ((target.scope === 'family') !== (target.ownerMemberId === null)) return { ok: false, reason: 'scope_owner' };
  if (target.subjectMemberId !== null && !target.subjectInFamily) return { ok: false, reason: 'subject_not_member' };
  if (target.scope !== 'family' && !target.ownerRole) return { ok: false, reason: 'owner_not_member' };

  const system = actor.role === 'system';
  if (!system) {
    const self = isSelf(actor, target.ownerMemberId);
    const manager = isManagerRole(actor.role);
    switch (target.scope) {
      case 'family':
        if (actor.role === 'guest') return { ok: false, reason: 'guest_household' };
        break;
      case 'private':
        if (!self && !(manager && target.ownerRole === 'child')) return { ok: false, reason: 'not_yours' };
        break;
      case 'guardians':
        if (!isMinorRole(target.ownerRole)) return { ok: false, reason: 'guardians_need_minor' };
        if (!self && !manager) return { ok: false, reason: 'not_yours' };
        break;
    }
  } else if (target.scope === 'guardians' && !isMinorRole(target.ownerRole)) {
    return { ok: false, reason: 'guardians_need_minor' };
  }

  const byAgent = Boolean(actor.agentId) || actor.actorKind !== 'member' || actor.source === 'agent';
  if (byAgent) return { ok: true, consentState: 'proposed', source: 'agent' };
  return { ok: true, consentState: 'confirmed', source: actor.source === 'import' ? 'import' : 'user' };
}

// ── Lifecycle helpers ─────────────────────────────────────────────────────────

/** A memory whose shelf life has run out. Null `expires_at` means "still true". */
export function isExpired(row: Pick<MemoryAccessRow, 'expires_at'>, now: Date): boolean {
  if (!row.expires_at) return false;
  const at = Date.parse(row.expires_at);
  return Number.isFinite(at) && at <= now.getTime();
}

/**
 * Whether a row may steer an agent at all: confirmed, unexpired, and not
 * replaced by a confirmed correction (`supersededIds` holds the ids of rows a
 * confirmed row supersedes).
 */
export function isRecallable(
  row: Pick<MemoryAccessRow, 'consent_state' | 'expires_at'> & { id: string },
  now: Date,
  supersededIds: ReadonlySet<string> = new Set(),
): boolean {
  return row.consent_state === 'confirmed' && !isExpired(row, now) && !supersededIds.has(row.id);
}

/** Confidence as the twin memory migration (20261218184500) stores it: an integer 0..100; a person's own words default to 100, an agent's to 50. */
export function clampConfidence(value: number | null | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(100, Math.max(0, Math.round(value)));
}

export function meetsConfidence(row: { confidence: number | null }, minimum: number | null | undefined): boolean {
  if (minimum == null) return true;
  return (row.confidence ?? 0) >= minimum;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const ZONED_DATETIME = /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

/**
 * An expiry a caller offered, read the way lib/services/memory `readExpiry`
 * reads one: absent/blank means none; a real calendar date (midnight UTC) or a
 * datetime with an explicit zone is accepted (up to microseconds, as Postgres
 * writes a timestamptz back); anything else — a zoneless
 * datetime, 2026-02-30 — is refused rather than guessed.
 */
export function readExpiry(value: string | Date | null | undefined): { ok: true; at: string | null } | { ok: false } {
  if (value === null || value === undefined) return { ok: true, at: null };
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? { ok: true, at: value.toISOString() } : { ok: false };
  if (typeof value !== 'string') return { ok: false };
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, at: null };
  const shape = DATE_ONLY.exec(trimmed) ?? ZONED_DATETIME.exec(trimmed);
  if (!shape) return { ok: false };
  const [year, month, day] = [Number(shape[1]), Number(shape[2]), Number(shape[3])];
  const back = new Date(Date.UTC(year, month - 1, day));
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return { ok: false };
  const at = Date.parse(trimmed);
  return Number.isFinite(at) ? { ok: true, at: new Date(at).toISOString() } : { ok: false };
}
