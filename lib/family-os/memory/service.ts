// Digital twin memory service (spec section 9): remember, consent, correct,
// recall, forget, sweep and export — over the twin memory migration's `member_memories`.
//
// Every query names `family_id` explicitly, whichever client the scope holds
// (lib/services/types.ts: the RLS-bound client and the service client both flow
// through here). Every row the database returns is put through
// ./policy.ts again before it leaves this module, so an agent is never handed a
// row because RLS happened to admit its PERSON: the agent rules (which RLS
// cannot see) are applied here, and the person rules twice.
//
// Consent: what an agent (or an assistant turn, or a run with nobody in it)
// writes is a PROPOSAL. Only a person confirms or rejects one. A correction is
// a new row naming the one it replaces; the old row is kept and stops being
// recalled once a confirmed correction exists.
//
// Embeddings: the free local provider by default, an operator-configured HTTP
// provider when EMBEDDINGS_* are set (./embeddings-server.ts). A memory whose
// embedding could not be made is still stored, and recalled by recency.
import 'server-only';
import type { Database } from '@/lib/database.types';
import { isSensitiveMemory } from '@/lib/memory/facts';
import { describeDbError } from '@/lib/supabase/errors';
import { loadAISettings } from '@/lib/services/ai-settings';
import { fail, ok, SERVICE_CODES, type ServiceResult, type ServiceScope } from '@/lib/services/types';
import { isUsableVector, toPgVector, type EmbeddingProvider } from './embeddings';
import { getEmbeddingProvider } from './embeddings-server';
import {
  CHIEF_OF_STAFF_AGENT, clampConfidence, decideWrite, isMemoryCategory, isMemoryScope, isRecallable,
  isValidAgentId, MAX_MEMORY_CONTENT, mayCorrect, mayDecideProposal, mayForget, mayRead, meetsConfidence,
  normalizeAgentIds, personMayRead, readExpiry,
  type MemoryAccessRow, type MemoryCategory, type MemoryScope, type MemoryViewer, type WriteActor,
} from './policy';

type MemoryRow = Database['public']['Tables']['member_memories']['Row'];

/** A memory as this service returns it: every column but the vector itself. */
export type MemoryRecord = Omit<MemoryRow, 'embedding'>;
export type RecallHit = MemoryRecord & { similarity: number | null };

/** The columns read back everywhere. The embedding is never sent to a caller. */
export const MEMORY_COLUMNS = 'id, family_id, owner_member_id, subject_member_id, scope, category, content, embedding_model, confidence, source, consent_state, is_sensitive, agent_ids, supersedes_id, expires_at, confirmed_by, confirmed_at, created_by, created_at, updated_at, last_recalled_at';

export type MemoryDeps = {
  /** Defaults to getEmbeddingProvider(): local unless EMBEDDINGS_* are configured. */
  embeddings?: EmbeddingProvider;
  /** Whether the family lets Bubaly keep what it learns. Defaults to a strict read of family AI settings. */
  memoryEnabled?: (scope: ServiceScope) => Promise<ServiceResult<boolean>>;
};

/** Who is acting. `agentId` names the agent; an assistant turn with none is the Chief of Staff. */
export type MemoryActor = { agentId?: string | null };

const DENIED = SERVICE_CODES.denied;

function viewerOf(scope: ServiceScope, actor?: MemoryActor): ServiceResult<MemoryViewer & { actorKind: ServiceScope['actorKind'] }> {
  const requested = actor?.agentId?.trim().toLowerCase() || null;
  if (requested !== null && !isValidAgentId(requested)) {
    return fail('That agent name is not one Bubaly knows.', { code: SERVICE_CODES.invalidInput });
  }
  const agentId = requested ?? (scope.actorKind === 'ai' ? CHIEF_OF_STAFF_AGENT : null);
  return ok({
    familyId: scope.familyId,
    role: scope.viewer?.role ?? scope.role,
    memberId: scope.viewer?.memberId ?? scope.memberId,
    userId: scope.userId,
    agentId,
    actorKind: scope.actorKind,
  });
}

function nowOf(scope: ServiceScope): Date {
  return scope.now ? new Date(scope.now.getTime()) : new Date();
}

function dbFail(error: unknown, fallback: string): ServiceResult<never> {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === '42501') return fail('You do not have permission to change that memory.', { code: DENIED });
  return fail(describeDbError(error, fallback), { code: SERVICE_CODES.db });
}

async function defaultMemoryEnabled(scope: ServiceScope): Promise<ServiceResult<boolean>> {
  const read = await loadAISettings(scope);
  return read.ok ? ok(read.data.memoryEnabled) : read;
}

/** Roles of the named members, within this family only. */
async function rolesOf(scope: ServiceScope, ids: (string | null | undefined)[]): Promise<ServiceResult<Map<string, string>>> {
  const wanted = [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0))];
  if (wanted.length === 0) return ok(new Map());
  const { data, error } = await scope.db
    .from('family_members')
    .select('id, role')
    .eq('family_id', scope.familyId)
    .in('id', wanted);
  if (error) return dbFail(error, 'Could not check the family roster.');
  return ok(new Map((data ?? []).map((m: { id: string; role: string }): [string, string] => [m.id, m.role])));
}

function accessRow(row: MemoryRecord, roles: Map<string, string>): MemoryAccessRow {
  return { ...row, owner_role: row.owner_member_id ? roles.get(row.owner_member_id) ?? null : null };
}

async function embedOne(provider: EmbeddingProvider, text: string): Promise<{ model: string; vector: number[] } | null> {
  try {
    const result = await provider.embed([text]);
    const vector = result.vectors[0];
    return isUsableVector(vector, provider.dimensions) ? { model: result.model, vector } : null;
  } catch (error) {
    console.warn('[family-os:memory] embedding failed; the memory is kept without one', error instanceof Error ? error.message : 'unknown');
    return null;
  }
}

function providerOf(deps?: MemoryDeps): EmbeddingProvider | null {
  if (deps?.embeddings) return deps.embeddings;
  try {
    return getEmbeddingProvider();
  } catch (error) {
    console.warn('[family-os:memory] embeddings are misconfigured; memories are kept without vectors', error instanceof Error ? error.message : 'unknown');
    return null;
  }
}

async function loadOne(scope: ServiceScope, id: string): Promise<ServiceResult<MemoryRecord>> {
  if (typeof id !== 'string' || !id) return fail('Which memory?', { code: SERVICE_CODES.invalidInput });
  const { data, error } = await scope.db
    .from('member_memories')
    .select(MEMORY_COLUMNS)
    .eq('family_id', scope.familyId)
    .eq('id', id)
    .maybeSingle();
  if (error) return dbFail(error, 'Could not read that memory.');
  if (!data) return fail('That memory could not be found.', { code: SERVICE_CODES.notFound });
  return ok(data as unknown as MemoryRecord);
}

// ── Remember ──────────────────────────────────────────────────────────────────

export type RememberMemoryInput = {
  content: string;
  category: MemoryCategory | string;
  /** Defaults to 'private' when an owner is named, 'family' otherwise. */
  scope?: MemoryScope | string;
  ownerMemberId?: string | null;
  subjectMemberId?: string | null;
  /** Which agents may read it; empty or omitted = any agent acting for someone allowed to see it. */
  agentIds?: string[] | null;
  confidence?: number | null;
  /** YYYY-MM-DD or a zoned ISO datetime. */
  expiresAt?: string | null;
  /** A person's own words ('user') or an import they ran. Agents always write 'agent'. */
  source?: 'user' | 'import';
  /** Internal: set by `correctMemory`. */
  supersedesId?: string | null;
};

export type RememberResult = { memory: MemoryRecord; embedded: boolean };

export async function rememberMemory(
  scope: ServiceScope,
  input: RememberMemoryInput,
  actor?: MemoryActor,
  deps?: MemoryDeps,
): Promise<ServiceResult<RememberResult>> {
  const who = viewerOf(scope, actor);
  if (!who.ok) return who;
  const viewer = who.data;

  const content = typeof input.content === 'string' ? input.content.trim() : '';
  if (!content) return fail('A memory needs something to remember.', { code: SERVICE_CODES.invalidInput });
  if (content.length > MAX_MEMORY_CONTENT) return fail('That is too long to keep as one memory.', { code: SERVICE_CODES.invalidInput });
  if (!isMemoryCategory(input.category)) return fail('Unknown memory category.', { code: SERVICE_CODES.invalidInput });
  const ownerMemberId = input.ownerMemberId || null;
  const subjectMemberId = input.subjectMemberId || null;
  const memoryScope = input.scope ?? (ownerMemberId ? 'private' : 'family');
  if (!isMemoryScope(memoryScope)) return fail('Unknown memory scope.', { code: SERVICE_CODES.invalidInput });
  const agentIds = normalizeAgentIds(input.agentIds);
  if (agentIds === null) return fail('An agent name in that list is not valid.', { code: SERVICE_CODES.invalidInput });
  const expiry = readExpiry(input.expiresAt);
  if (!expiry.ok) {
    return fail('That expiry date could not be read. Give a date as 2026-09-30, or a time with its zone.', { code: SERVICE_CODES.invalidInput });
  }

  const roles = await rolesOf(scope, [ownerMemberId, subjectMemberId]);
  if (!roles.ok) return roles;
  const isSensitive = isSensitiveMemory({ key: '', content });
  const writer: WriteActor = { ...viewer, source: input.source === 'import' ? 'import' : 'user' };
  const decision = decideWrite({
    familyId: scope.familyId,
    scope: memoryScope,
    ownerMemberId,
    ownerRole: ownerMemberId ? roles.data.get(ownerMemberId) ?? null : null,
    subjectMemberId,
    subjectInFamily: subjectMemberId === null || roles.data.has(subjectMemberId),
    isSensitive,
  }, writer);
  if (!decision.ok) return fail(writeRefusal(decision.reason), { code: DENIED });

  // What Bubaly notices is kept only when the family allows it (Settings → Bubaly
  // AI, "Allow memory"), read strictly: a failed read keeps nothing.
  if (decision.consentState === 'proposed') {
    const enabled = await (deps?.memoryEnabled ?? defaultMemoryEnabled)(scope);
    if (!enabled.ok) return fail('Bubaly could not read the family memory settings, so it kept nothing.', { code: SERVICE_CODES.db, retryable: true });
    if (!enabled.data) return fail('This family has memory switched off, so Bubaly does not keep what it notices.', { code: DENIED });
  }

  const provider = providerOf(deps);
  const embedded = provider ? await embedOne(provider, content) : null;
  const confidence = clampConfidence(input.confidence, decision.consentState === 'confirmed' ? 100 : 50);

  const { data, error } = await scope.db
    .from('member_memories')
    .insert({
      family_id: scope.familyId,
      owner_member_id: ownerMemberId,
      subject_member_id: subjectMemberId,
      scope: memoryScope,
      category: input.category,
      content,
      embedding: embedded ? toPgVector(embedded.vector) : null,
      embedding_model: embedded ? embedded.model : null,
      confidence,
      source: decision.source,
      consent_state: decision.consentState,
      is_sensitive: isSensitive,
      agent_ids: agentIds,
      supersedes_id: input.supersedesId ?? null,
      expires_at: expiry.at,
      created_by: scope.userId,
    })
    .select(MEMORY_COLUMNS)
    .single();
  if (error) return dbFail(error, 'Could not save that memory.');
  return ok({ memory: data as unknown as MemoryRecord, embedded: embedded !== null });
}

function writeRefusal(reason: string): string {
  switch (reason) {
    case 'guest_household': return 'A guest cannot add to the household memory.';
    case 'guardians_need_minor': return 'Only a child or teen account has memories shared with guardians.';
    case 'owner_not_member': return 'That person is not a member of this family.';
    case 'subject_not_member': return 'That person is not a member of this family.';
    case 'scope_owner': return 'A household memory has no owner, and a personal memory needs one.';
    default: return 'You can only keep personal memories for yourself, or for a child in your care.';
  }
}

// ── Consent ───────────────────────────────────────────────────────────────────

async function decideProposal(
  scope: ServiceScope, id: string, next: 'confirmed' | 'rejected', actor?: MemoryActor,
): Promise<ServiceResult<MemoryRecord>> {
  const who = viewerOf(scope, actor);
  if (!who.ok) return who;
  const loaded = await loadOne(scope, id);
  if (!loaded.ok) return loaded;
  const roles = await rolesOf(scope, [loaded.data.owner_member_id]);
  if (!roles.ok) return roles;
  if (loaded.data.consent_state !== 'proposed') {
    return fail('That memory is not waiting for a decision.', { code: SERVICE_CODES.invalidInput });
  }
  if (!mayDecideProposal(accessRow(loaded.data, roles.data), who.data)) {
    return fail('Only a person who may change this memory can accept or decline it.', { code: DENIED });
  }
  const { data, error } = await scope.db
    .from('member_memories')
    .update({ consent_state: next })
    .eq('family_id', scope.familyId)
    .eq('id', id)
    .eq('consent_state', 'proposed')
    .select(MEMORY_COLUMNS)
    .maybeSingle();
  if (error) return dbFail(error, 'Could not record that decision.');
  // RLS filters an UPDATE rather than refusing it: no row back is a refusal
  // (or someone else decided first).
  if (!data) return fail('That memory was not changed. It may have been decided already, or it is not yours to decide.', { code: DENIED });
  return ok(data as unknown as MemoryRecord);
}

export function confirmMemory(scope: ServiceScope, id: string, actor?: MemoryActor) {
  return decideProposal(scope, id, 'confirmed', actor);
}

export function rejectMemory(scope: ServiceScope, id: string, actor?: MemoryActor) {
  return decideProposal(scope, id, 'rejected', actor);
}

/** The proposals waiting for this person: the consent inbox. */
export async function listProposals(scope: ServiceScope, opts: { limit?: number } = {}): Promise<ServiceResult<MemoryRecord[]>> {
  const who = viewerOf(scope);
  if (!who.ok) return who;
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const { data, error } = await scope.db
    .from('member_memories')
    .select(MEMORY_COLUMNS)
    .eq('family_id', scope.familyId)
    .eq('consent_state', 'proposed')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit);
  if (error) return dbFail(error, 'Could not read the memories waiting for you.');
  const rows = (data ?? []) as unknown as MemoryRecord[];
  const roles = await rolesOf(scope, rows.map((r) => r.owner_member_id));
  if (!roles.ok) return roles;
  return ok(rows.filter((r) => r.family_id === scope.familyId && mayDecideProposal(accessRow(r, roles.data), who.data)));
}

// ── Correct ───────────────────────────────────────────────────────────────────

export type CorrectMemoryInput = { content: string; confidence?: number | null; expiresAt?: string | null };

/**
 * A correction: a NEW row in the corrected row's place (same family, scope,
 * owner, subject, category and agent list) that names it in `supersedes_id`.
 * A person's correction is confirmed at once and hides the old row from
 * recall; an agent's is a proposal and hides nothing until a person accepts it.
 */
export async function correctMemory(
  scope: ServiceScope, id: string, input: CorrectMemoryInput, actor?: MemoryActor, deps?: MemoryDeps,
): Promise<ServiceResult<RememberResult>> {
  const who = viewerOf(scope, actor);
  if (!who.ok) return who;
  const loaded = await loadOne(scope, id);
  if (!loaded.ok) return loaded;
  const old = loaded.data;
  const roles = await rolesOf(scope, [old.owner_member_id]);
  if (!roles.ok) return roles;
  if (!mayCorrect(accessRow(old, roles.data), who.data)) {
    return fail('Only someone who may change this memory can correct it.', { code: DENIED });
  }
  return rememberMemory(scope, {
    content: input.content,
    category: old.category,
    scope: old.scope,
    ownerMemberId: old.owner_member_id,
    subjectMemberId: old.subject_member_id,
    agentIds: old.agent_ids,
    confidence: input.confidence,
    expiresAt: input.expiresAt === undefined ? old.expires_at : input.expiresAt,
    source: 'user',
    supersedesId: old.id,
  }, actor, deps);
}

// ── Recall ────────────────────────────────────────────────────────────────────

export type RecallInput = {
  /** Words to search by meaning. Without one, the most recent memories come back. */
  query?: string | null;
  limit?: number;
  /** Cosine similarity floor, -1..1. Default 0.1 for a query. */
  minSimilarity?: number;
  minConfidence?: number;
  categories?: (MemoryCategory | string)[];
};

export type RecallResult = { memories: RecallHit[]; mode: 'semantic' | 'recent'; model: string | null };

/** Ids among `ids` that a CONFIRMED row of this family supersedes. */
async function supersededAmong(scope: ServiceScope, ids: string[]): Promise<ServiceResult<Set<string>>> {
  if (ids.length === 0) return ok(new Set());
  const { data, error } = await scope.db
    .from('member_memories')
    .select('supersedes_id')
    .eq('family_id', scope.familyId)
    .eq('consent_state', 'confirmed')
    .in('supersedes_id', ids);
  if (error) return dbFail(error, 'Could not check which memories were corrected.');
  return ok(new Set((data ?? []).map((r: { supersedes_id: string | null }) => r.supersedes_id).filter((v: string | null): v is string => Boolean(v))));
}

export async function recallMemories(
  scope: ServiceScope, input: RecallInput = {}, actor?: MemoryActor, deps?: MemoryDeps,
): Promise<ServiceResult<RecallResult>> {
  const who = viewerOf(scope, actor);
  if (!who.ok) return who;
  const viewer = who.data;
  const now = nowOf(scope);
  const limit = Math.min(Math.max(Math.round(input.limit ?? 8), 1), 50);
  const categories = input.categories?.filter(isMemoryCategory) ?? null;
  const query = input.query?.trim() ?? '';

  let rows: RecallHit[] = [];
  let mode: RecallResult['mode'] = 'recent';
  let model: string | null = null;

  const provider = query ? providerOf(deps) : null;
  const embedded = provider ? await embedOne(provider, query) : null;
  if (embedded) {
    mode = 'semantic';
    model = embedded.model;
    const { data, error } = await scope.db.rpc('match_member_memories', {
      p_family_id: scope.familyId,
      p_embedding: toPgVector(embedded.vector),
      p_model: embedded.model,
      p_agent: viewer.agentId ?? null,
      // Over-fetch: the policy below may drop rows RLS admitted for the person.
      p_limit: Math.min(limit * 3, 50),
      p_min_similarity: input.minSimilarity ?? 0.1,
    });
    if (error) return dbFail(error, 'Could not search the family memory.');
    rows = ((data ?? []) as unknown as RecallHit[]).filter((r) => r.embedding_model === embedded.model);
  } else {
    const { data, error } = await scope.db
      .from('member_memories')
      .select(MEMORY_COLUMNS)
      .eq('family_id', scope.familyId)
      .eq('consent_state', 'confirmed')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(Math.min(limit * 4, 200));
    if (error) return dbFail(error, 'Could not read the family memory.');
    rows = ((data ?? []) as unknown as MemoryRecord[]).map((r) => ({ ...r, similarity: null }));
  }

  const superseded = await supersededAmong(scope, rows.map((r) => r.id));
  if (!superseded.ok) return superseded;
  const roles = await rolesOf(scope, rows.map((r) => r.owner_member_id));
  if (!roles.ok) return roles;

  const memories = rows
    .filter((r) => r.family_id === scope.familyId)
    .filter((r) => isRecallable(r, now, superseded.data))
    .filter((r) => !categories || categories.includes(r.category as MemoryCategory))
    .filter((r) => meetsConfidence(r, input.minConfidence))
    .filter((r) => mayRead(accessRow(r, roles.data), viewer))
    .slice(0, limit);

  if (memories.length > 0) {
    // Best effort: a recall that cannot stamp last_recalled_at still answers.
    try {
      const { error } = await scope.db.rpc('touch_member_memories', { p_family_id: scope.familyId, p_ids: memories.map((m) => m.id) });
      if (error) console.warn('[family-os:memory] could not stamp last_recalled_at', error.message);
    } catch {
      // ignore
    }
  }
  return ok({ memories, mode, model });
}

// ── Forget, sweep, export ─────────────────────────────────────────────────────

/** Hard delete. The owner, a guardian of a child's memory, or a household row's manager/author/subject. Never an agent. */
export async function forgetMemory(scope: ServiceScope, id: string, actor?: MemoryActor): Promise<ServiceResult<{ id: string }>> {
  const who = viewerOf(scope, actor);
  if (!who.ok) return who;
  const loaded = await loadOne(scope, id);
  if (!loaded.ok) return loaded;
  const roles = await rolesOf(scope, [loaded.data.owner_member_id]);
  if (!roles.ok) return roles;
  if (!mayForget(accessRow(loaded.data, roles.data), who.data)) {
    return fail('Only a person who may change this memory can forget it.', { code: DENIED });
  }
  const { data, error } = await scope.db
    .from('member_memories')
    .delete()
    .eq('family_id', scope.familyId)
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (error) return dbFail(error, 'Could not forget that memory.');
  if (!data) return fail('That memory was not removed. It may already be gone, or it is not yours to remove.', { code: DENIED });
  return ok({ id: data.id as string });
}

/** Delete this family's expired memories (those the caller may delete; all of them on the service client). */
export async function sweepExpiredMemories(scope: ServiceScope, actor?: MemoryActor): Promise<ServiceResult<{ deleted: number }>> {
  const who = viewerOf(scope, actor);
  if (!who.ok) return who;
  if (who.data.agentId) return fail('An agent cannot delete memories.', { code: DENIED });
  const { data, error } = await scope.db
    .from('member_memories')
    .delete()
    .eq('family_id', scope.familyId)
    .lte('expires_at', nowOf(scope).toISOString())
    .select('id');
  if (error) return dbFail(error, 'Could not clear expired memories.');
  return ok({ deleted: (data ?? []).length });
}

const EXPORT_CAP = 5000;

/**
 * Everything kept about or for one member that the caller may read: memories
 * they own and memories about them, every consent state, newest first. Defaults
 * to the caller. A person exports their own; a guardian exports a child's or
 * teen's (and sees only what the scopes let them see). Agents cannot export.
 */
export async function exportMemoriesForMember(
  scope: ServiceScope, memberId?: string | null, actor?: MemoryActor,
): Promise<ServiceResult<{ memberId: string; memories: MemoryRecord[]; truncated: boolean }>> {
  const who = viewerOf(scope, actor);
  if (!who.ok) return who;
  const viewer = who.data;
  if (viewer.agentId) return fail('An agent cannot export memories.', { code: DENIED });
  const target = memberId || viewer.memberId;
  if (!target) return fail('Whose memories?', { code: SERVICE_CODES.invalidInput });
  const roles = await rolesOf(scope, [target]);
  if (!roles.ok) return roles;
  const targetRole = roles.data.get(target);
  if (!targetRole) return fail('That person is not a member of this family.', { code: SERVICE_CODES.notFound });
  const self = viewer.memberId === target;
  const guardian = (viewer.role === 'parent' || viewer.role === 'adult') && (targetRole === 'child' || targetRole === 'teen');
  if (!self && !guardian && viewer.role !== 'system') {
    return fail('You can export your own memories, or those of a child in your care.', { code: DENIED });
  }

  const read = async (column: 'owner_member_id' | 'subject_member_id') => scope.db
    .from('member_memories')
    .select(MEMORY_COLUMNS)
    .eq('family_id', scope.familyId)
    .eq(column, target)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(EXPORT_CAP + 1);
  const [owned, about] = await Promise.all([read('owner_member_id'), read('subject_member_id')]);
  if (owned.error) return dbFail(owned.error, 'Could not export those memories.');
  if (about.error) return dbFail(about.error, 'Could not export those memories.');

  const byId = new Map<string, MemoryRecord>();
  for (const row of [...(owned.data ?? []), ...(about.data ?? [])] as unknown as MemoryRecord[]) byId.set(row.id, row);
  const allRoles = await rolesOf(scope, [...byId.values()].map((r) => r.owner_member_id));
  if (!allRoles.ok) return allRoles;
  const visible = [...byId.values()]
    .filter((r) => r.family_id === scope.familyId && personMayRead(accessRow(r, allRoles.data), viewer))
    .sort((a, b) => (b.created_at.localeCompare(a.created_at)) || b.id.localeCompare(a.id));
  const truncated = (owned.data ?? []).length > EXPORT_CAP || (about.data ?? []).length > EXPORT_CAP || visible.length > EXPORT_CAP;
  return ok({ memberId: target, memories: visible.slice(0, EXPORT_CAP), truncated });
}
