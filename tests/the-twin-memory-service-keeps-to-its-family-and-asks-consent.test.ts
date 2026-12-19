// Digital twin memory service (lib/family-os/memory/service.ts) over a small
// in-memory stand-in for PostgREST.
//
// The stand-in has NO row level security, on purpose: every row of every
// family and scope is handed back to the service, so what these tests see is
// the service's own boundary — the explicit family filter and the policy it
// re-applies to each row — not the twin memory migration's RLS doing the work for it.
import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import type { ServiceResult, ServiceScope } from '@/lib/services/types';
import {
  cosineSimilarity, localHashEmbedding, LOCAL_EMBEDDING_MODEL, parsePgVector, toPgVector,
} from '@/lib/family-os/memory/embeddings';
import {
  confirmMemory, correctMemory, exportMemoriesForMember, forgetMemory, listProposals, recallMemories,
  rejectMemory, rememberMemory, sweepExpiredMemories, type MemoryDeps,
} from '@/lib/family-os/memory/service';
import { CHIEF_OF_STAFF_AGENT, createLocalEmbeddingProvider } from '@/lib/family-os/memory';

type Row = Record<string, unknown>;
type Filter = ['eq' | 'in' | 'lte', string, unknown];
type Query = { table: string; op: 'select' | 'insert' | 'update' | 'delete'; filters: Filter[]; payload?: Row };

const FAMILY = 'fam-1';
const OTHER = 'fam-2';
const NOW = new Date('2026-12-18T12:00:00Z');

const MEMBERS: Row[] = [
  { id: 'm-parent', family_id: FAMILY, user_id: 'u-parent', role: 'parent' },
  { id: 'm-adult', family_id: FAMILY, user_id: 'u-adult', role: 'adult' },
  { id: 'm-teen', family_id: FAMILY, user_id: 'u-teen', role: 'teen' },
  { id: 'm-child', family_id: FAMILY, user_id: 'u-child', role: 'child' },
  { id: 'm-sibling', family_id: FAMILY, user_id: 'u-sibling', role: 'child' },
  { id: 'm-guest', family_id: FAMILY, user_id: 'u-guest', role: 'guest' },
  { id: 'm-other', family_id: OTHER, user_id: 'u-other', role: 'parent' },
];

function fakeDb(memories: Row[] = [], opts: { leakyMatch?: Row[] } = {}) {
  const tables: Record<string, Row[]> = { family_members: MEMBERS.map((m) => ({ ...m })), member_memories: memories };
  const queries: Query[] = [];
  const rpcs: { fn: string; args: Record<string, unknown> }[] = [];
  let seq = 0;

  const from = (table: string) => {
    const q: Query = { table, op: 'select', filters: [] };
    queries.push(q);
    let columns: string[] | null = null;
    let limit = Infinity;
    const orders: [string, boolean][] = [];
    const matches = (r: Row) => q.filters.every(([op, col, val]) => (
      op === 'eq' ? r[col] === val
        : op === 'in' ? (val as unknown[]).includes(r[col])
          : r[col] != null && String(r[col]) <= String(val)));
    const project = (r: Row) => (columns ? Object.fromEntries(columns.map((c) => [c, r[c] ?? null])) : { ...r });
    const run = (): Row[] => {
      const rows = tables[table];
      if (q.op === 'insert') {
        seq += 1;
        const rec: Row = {
          id: `mem-new-${seq}`, embedding: null, embedding_model: null, supersedes_id: null, expires_at: null,
          confirmed_by: null, confirmed_at: null, last_recalled_at: null,
          created_at: new Date(NOW.getTime() + seq * 1000).toISOString(), updated_at: NOW.toISOString(), ...q.payload,
        };
        rows.push(rec);
        return [project(rec)];
      }
      const hit = rows.filter(matches);
      if (q.op === 'update') { hit.forEach((r) => Object.assign(r, q.payload)); return hit.map(project); }
      if (q.op === 'delete') { tables[table] = rows.filter((r) => !hit.includes(r)); return hit.map(project); }
      const sorted = [...hit].sort((a, b) => {
        for (const [col, asc] of orders) {
          const cmp = String(a[col]).localeCompare(String(b[col]));
          if (cmp !== 0) return asc ? cmp : -cmp;
        }
        return 0;
      });
      return sorted.slice(0, limit).map(project);
    };
    const b: Record<string, unknown> = {};
    Object.assign(b, {
      select: (cols?: string) => { columns = cols && cols !== '*' ? cols.split(',').map((c) => c.trim()) : null; return b; },
      insert: (payload: Row) => { q.op = 'insert'; q.payload = payload; return b; },
      update: (payload: Row) => { q.op = 'update'; q.payload = payload; return b; },
      delete: () => { q.op = 'delete'; return b; },
      eq: (c: string, v: unknown) => { q.filters.push(['eq', c, v]); return b; },
      in: (c: string, v: unknown[]) => { q.filters.push(['in', c, v]); return b; },
      lte: (c: string, v: unknown) => { q.filters.push(['lte', c, v]); return b; },
      order: (c: string, o?: { ascending?: boolean }) => { orders.push([c, o?.ascending ?? true]); return b; },
      limit: (n: number) => { limit = n; return b; },
      single: async () => { const r = run(); return r.length === 1 ? { data: r[0], error: null } : { data: null, error: { message: 'not one row' } }; },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(resolve, reject),
    });
    return b;
  };

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    rpcs.push({ fn, args });
    if (fn === 'touch_member_memories') return { data: (args.p_ids as string[]).length, error: null };
    if (fn !== 'match_member_memories') return { data: null, error: { message: `unknown rpc ${fn}` } };
    const query = parsePgVector(args.p_embedding)!;
    const superseded = new Set(tables.member_memories
      .filter((r) => r.consent_state === 'confirmed' && r.supersedes_id)
      .map((r) => r.supersedes_id));
    // the twin memory migration's function, minus RLS: family, model, confirmed, unexpired, agent list, not superseded.
    const hits = tables.member_memories
      .filter((r) => r.family_id === args.p_family_id && r.embedding && r.embedding_model === args.p_model)
      .filter((r) => r.consent_state === 'confirmed' && !(r.expires_at && Date.parse(String(r.expires_at)) <= NOW.getTime()))
      .filter((r) => {
        const ids = (r.agent_ids as string[]) ?? [];
        return ids.length === 0 || args.p_agent == null || ids.includes(String(args.p_agent));
      })
      .filter((r) => !superseded.has(r.id))
      .map((r) => {
        const { embedding, ...rest } = r;
        return { ...rest, similarity: cosineSimilarity(query, parsePgVector(embedding)!) };
      })
      .filter((r) => r.similarity >= Number(args.p_min_similarity ?? -1))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, Number(args.p_limit ?? 8));
    return { data: [...hits, ...(opts.leakyMatch ?? [])], error: null };
  };

  return { db: { from, rpc } as unknown as SupabaseClient<Database>, tables, queries, rpcs };
}

function memory(over: Row): Row {
  const content = String(over.content ?? 'something');
  return {
    id: 'mem', family_id: FAMILY, owner_member_id: null, subject_member_id: null, scope: 'family',
    category: 'household_knowledge', content, embedding: toPgVector(localHashEmbedding(content)),
    embedding_model: LOCAL_EMBEDDING_MODEL, confidence: 100, source: 'user', consent_state: 'confirmed',
    is_sensitive: false, agent_ids: [], supersedes_id: null, expires_at: null, confirmed_by: null,
    confirmed_at: NOW.toISOString(), created_by: 'u-parent', created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z', last_recalled_at: null, ...over,
  };
}

type Person = 'parent' | 'adult' | 'teen' | 'child' | 'sibling' | 'guest';
function scopeFor(db: SupabaseClient<Database>, who: Person, extra: Partial<ServiceScope> = {}): ServiceScope {
  const role = who === 'sibling' ? 'child' : who;
  return {
    db, familyId: FAMILY, userId: `u-${who}`, memberId: `m-${who}`, role,
    actorKind: 'member', tz: 'UTC', now: NOW, ...extra,
  };
}
const agentScope = (db: SupabaseClient<Database>, who: Person) => scopeFor(db, who, { actorKind: 'ai' });

const allowMemory: MemoryDeps = { embeddings: createLocalEmbeddingProvider(), memoryEnabled: async () => ({ ok: true, data: true }) };

function expectOk<T>(result: ServiceResult<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.error} (${result.code})`);
  return result.data;
}

/** Every query this service made names the family, whatever client it held. */
function expectFamilyScoped(queries: Query[]) {
  for (const q of queries) {
    if (q.op === 'insert') {
      expect(q.payload?.family_id, `${q.table} insert`).toBe(FAMILY);
    } else {
      expect(q.filters.some(([op, col, val]) => op === 'eq' && col === 'family_id' && val === FAMILY), `${q.table} ${q.op} without family_id`).toBe(true);
    }
  }
}

describe('remembering', () => {
  it('a person\'s own words are kept confirmed, embedded with the free local model, in their family', async () => {
    const { db, tables, queries } = fakeDb();
    const out = expectOk(await rememberMemory(scopeFor(db, 'parent'), {
      content: 'Maya has swim practice every Thursday', category: 'routines', subjectMemberId: 'm-child',
    }, undefined, allowMemory));
    expect(out.embedded).toBe(true);
    expect(out.memory).toMatchObject({ family_id: FAMILY, scope: 'family', consent_state: 'confirmed', source: 'user', confidence: 100 });
    expect(out.memory).not.toHaveProperty('embedding');
    const stored = tables.member_memories[0];
    expect(stored.embedding_model).toBe(LOCAL_EMBEDDING_MODEL);
    expect(parsePgVector(stored.embedding)).toHaveLength(384);
    expect(stored.created_by).toBe('u-parent');
    expectFamilyScoped(queries);
  });

  it('whatever an agent writes is a proposal, at the agent\'s confidence, even when it claims the user said it', async () => {
    const { db, tables } = fakeDb();
    const out = expectOk(await rememberMemory(agentScope(db, 'parent'), {
      content: 'Dad likes the 6am gym slot', category: 'preferences', ownerMemberId: 'm-parent', source: 'user',
    }, undefined, allowMemory));
    expect(out.memory).toMatchObject({ consent_state: 'proposed', source: 'agent', confidence: 50, scope: 'private' });
    expect(tables.member_memories).toHaveLength(1);
  });

  it('flags sensitive words and still only proposes them when an agent heard them', async () => {
    const { db } = fakeDb();
    const out = expectOk(await rememberMemory(scopeFor(db, 'parent'), { content: 'Leo is allergic to peanuts', category: 'household_knowledge' }, { agentId: 'health_agent' }, allowMemory));
    expect(out.memory).toMatchObject({ is_sensitive: true, consent_state: 'proposed', source: 'agent' });
  });

  it('keeps nothing an agent noticed when the family switched memory off, or when the setting cannot be read', async () => {
    const off = fakeDb();
    const refused = await rememberMemory(agentScope(off.db, 'parent'), { content: 'x likes y', category: 'preferences' }, undefined,
      { ...allowMemory, memoryEnabled: async () => ({ ok: true, data: false }) });
    expect(refused).toMatchObject({ ok: false, code: 'denied' });
    expect(off.tables.member_memories).toHaveLength(0);
    const broken = fakeDb();
    const unreadable = await rememberMemory(agentScope(broken.db, 'parent'), { content: 'x likes y', category: 'preferences' }, undefined,
      { ...allowMemory, memoryEnabled: async () => ({ ok: false, error: 'timeout' }) });
    expect(unreadable).toMatchObject({ ok: false, retryable: true });
    expect(broken.tables.member_memories).toHaveLength(0);
  });

  it('refuses a personal memory for someone who is not yours, and a household memory from a guest', async () => {
    const { db, tables } = fakeDb();
    expect(await rememberMemory(scopeFor(db, 'sibling'), { content: 'secret', category: 'individual_private', ownerMemberId: 'm-child' }, undefined, allowMemory))
      .toMatchObject({ ok: false, code: 'denied' });
    expect(await rememberMemory(scopeFor(db, 'parent'), { content: 'teen diary', category: 'individual_private', ownerMemberId: 'm-teen' }, undefined, allowMemory))
      .toMatchObject({ ok: false, code: 'denied' });
    expect(await rememberMemory(scopeFor(db, 'guest'), { content: 'wifi is slow', category: 'household_knowledge' }, undefined, allowMemory))
      .toMatchObject({ ok: false, code: 'denied' });
    // A member of another family is not a member here.
    expect(await rememberMemory(scopeFor(db, 'parent'), { content: 'x', category: 'relationships', subjectMemberId: 'm-other' }, undefined, allowMemory))
      .toMatchObject({ ok: false, code: 'denied' });
    expect(tables.member_memories).toHaveLength(0);
    // A guardian may keep a child's memory.
    expectOk(await rememberMemory(scopeFor(db, 'parent'), { content: 'Maya is nervous about the dentist', category: 'individual_private', ownerMemberId: 'm-child' }, undefined, allowMemory));
  });

  it('refuses unknown categories, empty content and unreadable expiries', async () => {
    const { db } = fakeDb();
    expect(await rememberMemory(scopeFor(db, 'parent'), { content: 'x', category: 'medical' }, undefined, allowMemory)).toMatchObject({ ok: false, code: 'invalid_input' });
    expect(await rememberMemory(scopeFor(db, 'parent'), { content: '  ', category: 'routines' }, undefined, allowMemory)).toMatchObject({ ok: false, code: 'invalid_input' });
    expect(await rememberMemory(scopeFor(db, 'parent'), { content: 'x', category: 'routines', expiresAt: '2026-02-30' }, undefined, allowMemory)).toMatchObject({ ok: false, code: 'invalid_input' });
  });

  it('keeps the memory without a vector when the embedding provider fails', async () => {
    const { db, tables } = fakeDb();
    const out = expectOk(await rememberMemory(scopeFor(db, 'parent'), { content: 'bins go out Tuesday', category: 'routines' }, undefined, {
      ...allowMemory,
      embeddings: { model: 'broken', dimensions: 384, embed: async () => { throw new Error('down'); } },
    }));
    expect(out.embedded).toBe(false);
    expect(tables.member_memories[0]).toMatchObject({ embedding: null, embedding_model: null });
  });
});

describe('recalling', () => {
  const household = () => [
    memory({ id: 'swim', content: 'Maya has swim practice every Thursday at the community pool', subject_member_id: 'm-child' }),
    memory({ id: 'bins', content: 'The recycling bins go out on Tuesday night' }),
    memory({ id: 'dad-text', content: 'Dad prefers text messages over phone calls', scope: 'private', owner_member_id: 'm-parent', created_by: 'u-parent' }),
    memory({ id: 'child-secret', content: 'Maya is scared of swim practice at the deep end', scope: 'private', owner_member_id: 'm-child', created_by: 'u-child' }),
    memory({ id: 'adult-private', content: 'Swim practice makes me late for work', scope: 'private', owner_member_id: 'm-adult', created_by: 'u-adult' }),
    memory({ id: 'proposal', content: 'Maya swim practice moved to Friday', consent_state: 'proposed', source: 'agent' }),
    memory({ id: 'expired', content: 'Swim practice cancelled this week', expires_at: '2026-12-01T00:00:00Z' }),
    memory({ id: 'foreign', family_id: OTHER, content: 'Swim practice is on Thursday' }),
  ];

  it('ranks by meaning and returns only what the person may read', async () => {
    const { db, queries, rpcs } = fakeDb(household());
    const out = expectOk(await recallMemories(scopeFor(db, 'parent'), { query: 'when is swim practice?' }, undefined, allowMemory));
    expect(out.mode).toBe('semantic');
    expect(out.model).toBe(LOCAL_EMBEDDING_MODEL);
    const ids = out.memories.map((m) => m.id);
    // Both swim memories lead; unrelated household facts trail, in similarity order.
    expect(new Set(ids.slice(0, 2))).toEqual(new Set(['swim', 'child-secret']));
    const sims = out.memories.map((m) => m.similarity);
    expect(sims).toEqual([...sims].sort((a, b) => (b ?? 0) - (a ?? 0)));
    // The parent reads the child's private memory (a guardian), never the adult's,
    // never a proposal, an expired memory or another family's.
    expect(ids).toContain('child-secret');
    for (const hidden of ['adult-private', 'proposal', 'expired', 'foreign']) expect(ids).not.toContain(hidden);
    expect(out.memories.every((m) => typeof m.similarity === 'number')).toBe(true);
    expect(rpcs.find((r) => r.fn === 'match_member_memories')?.args).toMatchObject({ p_family_id: FAMILY, p_model: LOCAL_EMBEDDING_MODEL, p_agent: null });
    expect(rpcs.find((r) => r.fn === 'touch_member_memories')?.args).toMatchObject({ p_family_id: FAMILY });
    expectFamilyScoped(queries);
  });

  it('the Chief of Staff acting for a parent does not get the child\'s private memory, though the parent could open it', async () => {
    const { db, rpcs } = fakeDb(household());
    const out = expectOk(await recallMemories(agentScope(db, 'parent'), { query: 'swim practice' }, undefined, allowMemory));
    const ids = out.memories.map((m) => m.id);
    expect(ids).toContain('swim');
    expect(ids).not.toContain('child-secret');
    expect(ids).not.toContain('adult-private');
    expect(rpcs[0].args.p_agent).toBe(CHIEF_OF_STAFF_AGENT);
    // Acting for the child it reads the child's own.
    const forChild = expectOk(await recallMemories(agentScope(fakeDb(household()).db, 'child'), { query: 'swim practice' }, undefined, allowMemory));
    expect(forChild.memories.map((m) => m.id)).toContain('child-secret');
  });

  it('a sibling reads the household\'s memory and nobody\'s private memory', async () => {
    const { db } = fakeDb(household());
    const ids = expectOk(await recallMemories(scopeFor(db, 'sibling'), { query: 'swim practice' }, undefined, allowMemory)).memories.map((m) => m.id);
    expect(ids).toContain('swim');
    expect(ids).not.toContain('child-secret');
    expect(ids).not.toContain('dad-text');
  });

  it('drops a row from another family even if the search hands one back', async () => {
    const leak = { ...memory({ id: 'leak', family_id: OTHER, content: 'Swim practice' }), similarity: 0.99 };
    delete (leak as Row).embedding;
    const { db } = fakeDb(household(), { leakyMatch: [leak] });
    const ids = expectOk(await recallMemories(scopeFor(db, 'parent'), { query: 'swim practice' }, undefined, allowMemory)).memories.map((m) => m.id);
    expect(ids).not.toContain('leak');
  });

  it('honours agent_ids', async () => {
    const rows = [memory({ id: 'health-only', content: 'Swim practice needs an inhaler', agent_ids: ['health_agent'] }), ...household()];
    const forMeals = expectOk(await recallMemories(scopeFor(fakeDb(rows).db, 'parent'), { query: 'swim practice inhaler' }, { agentId: 'meal_planner' }, allowMemory));
    expect(forMeals.memories.map((m) => m.id)).not.toContain('health-only');
    const forHealth = expectOk(await recallMemories(scopeFor(fakeDb(rows).db, 'parent'), { query: 'swim practice inhaler' }, { agentId: 'health_agent' }, allowMemory));
    expect(forHealth.memories.map((m) => m.id)[0]).toBe('health-only');
  });

  it('compares vectors only within one model', async () => {
    const rows = [memory({ id: 'other-model', content: 'swim practice', embedding_model: 'some-remote-model' }), ...household()];
    const ids = expectOk(await recallMemories(scopeFor(fakeDb(rows).db, 'parent'), { query: 'swim practice' }, undefined, allowMemory)).memories.map((m) => m.id);
    expect(ids).not.toContain('other-model');
  });

  it('without a query, returns the most recent memories the person may read', async () => {
    const { db } = fakeDb(household());
    const out = expectOk(await recallMemories(scopeFor(db, 'teen'), { limit: 10 }, undefined, allowMemory));
    expect(out.mode).toBe('recent');
    const ids = out.memories.map((m) => m.id);
    expect(ids.sort()).toEqual(['bins', 'swim']);
  });
});

describe('consent and correction', () => {
  it('a person confirms a proposal; an agent cannot', async () => {
    const { db, tables } = fakeDb([memory({ id: 'p1', content: 'Maya likes pasta', consent_state: 'proposed', source: 'agent', confirmed_at: null })]);
    expect(await confirmMemory(agentScope(db, 'parent'), 'p1')).toMatchObject({ ok: false, code: 'denied' });
    expect(tables.member_memories[0].consent_state).toBe('proposed');
    expect(expectOk(await listProposals(scopeFor(db, 'parent'))).map((m) => m.id)).toEqual(['p1']);
    expect(expectOk(await confirmMemory(scopeFor(db, 'parent'), 'p1')).consent_state).toBe('confirmed');
    expect(await rejectMemory(scopeFor(db, 'parent'), 'p1')).toMatchObject({ ok: false, code: 'invalid_input' });
  });

  it('a rejected proposal is never recalled', async () => {
    const { db } = fakeDb([memory({ id: 'p1', content: 'Maya swims on Monday', consent_state: 'proposed', source: 'agent' })]);
    expectOk(await rejectMemory(scopeFor(db, 'parent'), 'p1'));
    expect(expectOk(await recallMemories(scopeFor(db, 'parent'), { query: 'swims monday' }, undefined, allowMemory)).memories).toEqual([]);
  });

  it('a person\'s correction supersedes the old memory at once; the old row is kept but no longer recalled', async () => {
    const { db, tables, queries } = fakeDb([memory({ id: 'old', content: 'Swim practice is on Thursday' })]);
    const fixed = expectOk(await correctMemory(scopeFor(db, 'parent'), 'old', { content: 'Swim practice is on Wednesday' }, undefined, allowMemory));
    expect(fixed.memory).toMatchObject({ supersedes_id: 'old', consent_state: 'confirmed', scope: 'family', category: 'household_knowledge' });
    expect(tables.member_memories.find((r) => r.id === 'old')).toBeDefined();
    const ids = expectOk(await recallMemories(scopeFor(db, 'parent'), { query: 'swim practice day' }, undefined, allowMemory)).memories.map((m) => m.id);
    expect(ids).toEqual([fixed.memory.id]);
    expectFamilyScoped(queries);
  });

  it('an agent\'s correction is only a proposal and hides nothing until a person accepts it', async () => {
    const { db } = fakeDb([memory({ id: 'old', content: 'Swim practice is on Thursday' })]);
    const proposed = expectOk(await correctMemory(agentScope(db, 'parent'), 'old', { content: 'Swim practice is on Wednesday' }, undefined, allowMemory));
    expect(proposed.memory).toMatchObject({ supersedes_id: 'old', consent_state: 'proposed', source: 'agent' });
    let ids = expectOk(await recallMemories(scopeFor(db, 'parent'), { query: 'swim practice' }, undefined, allowMemory)).memories.map((m) => m.id);
    expect(ids).toEqual(['old']);
    expectOk(await confirmMemory(scopeFor(db, 'parent'), proposed.memory.id));
    ids = expectOk(await recallMemories(scopeFor(db, 'parent'), { query: 'swim practice' }, undefined, allowMemory)).memories.map((m) => m.id);
    expect(ids).toEqual([proposed.memory.id]);
  });

  it('a parent cannot correct an adult\'s private memory', async () => {
    const { db, tables } = fakeDb([memory({ id: 'a1', scope: 'private', owner_member_id: 'm-adult', created_by: 'u-adult' })]);
    expect(await correctMemory(scopeFor(db, 'parent'), 'a1', { content: 'changed' }, undefined, allowMemory)).toMatchObject({ ok: false, code: 'denied' });
    expect(tables.member_memories).toHaveLength(1);
  });
});

describe('forgetting, expiry and export', () => {
  it('a guardian may forget a child\'s memory; nobody forgets an adult\'s private memory but the adult; agents never forget', async () => {
    const rows = () => [
      memory({ id: 'c1', scope: 'private', owner_member_id: 'm-child', created_by: 'u-child' }),
      memory({ id: 'a1', scope: 'private', owner_member_id: 'm-adult', created_by: 'u-adult' }),
    ];
    const one = fakeDb(rows());
    expectOk(await forgetMemory(scopeFor(one.db, 'parent'), 'c1'));
    expect(one.tables.member_memories.map((r) => r.id)).toEqual(['a1']);
    const deleteFilters = one.queries.find((q) => q.op === 'delete')!.filters;
    expect(deleteFilters).toEqual(expect.arrayContaining([['eq', 'family_id', FAMILY], ['eq', 'id', 'c1']]));

    const two = fakeDb(rows());
    expect(await forgetMemory(scopeFor(two.db, 'parent'), 'a1')).toMatchObject({ ok: false, code: 'denied' });
    expect(two.queries.some((q) => q.op === 'delete')).toBe(false);
    expect(await forgetMemory(agentScope(two.db, 'child'), 'c1')).toMatchObject({ ok: false, code: 'denied' });
    expectOk(await forgetMemory(scopeFor(two.db, 'adult'), 'a1'));
  });

  it('a memory of another family cannot be found here, by id or otherwise', async () => {
    const { db } = fakeDb([memory({ id: 'f1', family_id: OTHER })]);
    expect(await forgetMemory(scopeFor(db, 'parent'), 'f1')).toMatchObject({ ok: false, code: 'not_found' });
    expect(await confirmMemory(scopeFor(db, 'parent'), 'f1')).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('the sweep deletes this family\'s expired memories only', async () => {
    const { db, tables } = fakeDb([
      memory({ id: 'gone', expires_at: '2026-12-01T00:00:00.000Z' }),
      memory({ id: 'kept', expires_at: '2027-01-01T00:00:00.000Z' }),
      memory({ id: 'forever' }),
      memory({ id: 'theirs', family_id: OTHER, expires_at: '2026-12-01T00:00:00.000Z' }),
    ]);
    expect(expectOk(await sweepExpiredMemories(scopeFor(db, 'parent')))).toEqual({ deleted: 1 });
    expect(tables.member_memories.map((r) => r.id).sort()).toEqual(['forever', 'kept', 'theirs']);
    expect(await sweepExpiredMemories(agentScope(db, 'parent'))).toMatchObject({ ok: false, code: 'denied' });
  });

  it('a member exports their own memories; a guardian exports a teen\'s shared ones but not the teen\'s private ones', async () => {
    const rows = [
      memory({ id: 't-private', scope: 'private', owner_member_id: 'm-teen', created_by: 'u-teen' }),
      memory({ id: 't-shared', scope: 'guardians', owner_member_id: 'm-teen', created_by: 'u-teen' }),
      memory({ id: 't-about', subject_member_id: 'm-teen', created_at: '2026-12-02T00:00:00Z' }),
      memory({ id: 'not-teen', subject_member_id: 'm-child' }),
    ];
    const mine = expectOk(await exportMemoriesForMember(scopeFor(fakeDb(rows).db, 'teen')));
    expect(mine.memories.map((m) => m.id).sort()).toEqual(['t-about', 't-private', 't-shared']);
    const guardian = expectOk(await exportMemoriesForMember(scopeFor(fakeDb(rows).db, 'parent'), 'm-teen'));
    expect(guardian.memories.map((m) => m.id).sort()).toEqual(['t-about', 't-shared']);
    expect(await exportMemoriesForMember(scopeFor(fakeDb(rows).db, 'sibling'), 'm-teen')).toMatchObject({ ok: false, code: 'denied' });
    expect(await exportMemoriesForMember(scopeFor(fakeDb(rows).db, 'parent'), 'm-adult')).toMatchObject({ ok: false, code: 'denied' });
    expect(await exportMemoriesForMember(agentScope(fakeDb(rows).db, 'teen'))).toMatchObject({ ok: false, code: 'denied' });
  });
});
