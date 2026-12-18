// 20261218184500: the database half of digital twin memory. The Database CI job replays
// it on pgvector/pgvector:pg16 and runs its self-check; this file holds the
// text to the rules lib/family-os/memory/policy.ts restates, so the two cannot
// drift apart unnoticed.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MEMORY_CATEGORIES, MEMORY_SCOPES, CONSENT_STATES, MEMORY_SOURCES } from '@/lib/family-os/memory/policy';
import { EMBEDDING_DIMENSIONS } from '@/lib/family-os/memory/embeddings';

const sql = readFileSync('supabase/migrations/20261218184500_a_twin_remembers_only_what_its_person_may_see.sql', 'utf8');
const code = sql.replace(/--[^\n]*/g, '');

function fn(name: string): string {
  const start = code.indexOf(`create or replace function public.${name}(`);
  expect(start, `${name} is defined`).toBeGreaterThan(-1);
  const end = code.indexOf('$$;', start);
  return code.slice(start, end);
}

describe('20261218184500 member_memories', () => {
  it('is additive: it creates, and drops nothing but its own policies and trigger', () => {
    expect(code).toMatch(/create table if not exists public\.member_memories/);
    expect(code).not.toMatch(/drop\s+table/i);
    expect(code).not.toMatch(/alter\s+table\s+public\.(?!member_memories)/i);
    for (const m of code.matchAll(/drop\s+(policy|trigger)\s+if\s+exists\s+\w+\s+on\s+public\.(\w+)/gi)) {
      expect(m[2]).toBe('member_memories');
    }
  });

  it('stores what the TypeScript rules speak of: the same categories, scopes, sources, consent states and dimensions', () => {
    for (const value of [...MEMORY_CATEGORIES, ...MEMORY_SCOPES, ...CONSENT_STATES, ...MEMORY_SOURCES]) {
      expect(code, value).toContain(`'${value}'`);
    }
    expect(code).toContain(`embedding extensions.vector(${EMBEDDING_DIMENSIONS})`);
    expect(code).toMatch(/check \(\(scope = 'family'\) = \(owner_member_id is null\)\)/);
    expect(code).toMatch(/using hnsw \(embedding extensions\.vector_cosine_ops\)/);
  });

  it('cascades with the family and indexes family_id first', () => {
    expect(code).toMatch(/family_id uuid not null references public\.families\(id\) on delete cascade/);
    expect(code).toMatch(/on public\.member_memories \(family_id, created_at desc, id\)/);
    expect(code).toMatch(/owner_member_id uuid references public\.family_members\(id\) on delete cascade/);
  });

  it('has RLS on, with one policy per command and no blanket one', () => {
    expect(code).toMatch(/alter table public\.member_memories enable row level security/);
    for (const cmd of ['select', 'insert', 'update', 'delete']) {
      expect(code).toMatch(new RegExp(`create policy member_memories_${cmd} on public\\.member_memories\\s+for ${cmd} to authenticated`));
    }
    expect(code).not.toMatch(/using \(true\)|with check \(true\)/i);
    expect(code).toMatch(/revoke all on public\.member_memories from public, anon/);
  });

  it('reads private memory as its owner\'s, a child\'s also as the guardians\', and never a parent over an adult', () => {
    const read = fn('may_read_member_memory');
    expect(read).toMatch(/when 'private' then[\s\S]*is_self_member\(p_owner_member_id\)[\s\S]*can_manage_family\(p_family_id\)[\s\S]*= 'child'/);
    expect(read).toMatch(/when 'guardians' then[\s\S]*in \('child', 'teen'\)/);
    // The private branch must not admit a manager for an adult or teen owner.
    const privateBranch = read.slice(read.indexOf("when 'private'"), read.indexOf("when 'guardians'"));
    expect(privateBranch).not.toMatch(/'teen'|'adult'/);
    expect(read).toMatch(/not coalesce\(p_is_sensitive, true\)/);
  });

  it('owner roles are read only within the named family, and only by its members', () => {
    const owner = fn('member_memory_owner_role');
    expect(owner).toMatch(/security definer/);
    expect(owner).toMatch(/set search_path = public/);
    expect(owner).toMatch(/fm\.family_id = p_family_id/);
    expect(owner).toMatch(/public\.is_family_member\(p_family_id\)/);
  });

  it('an agent row is never born confirmed, and confirmation is stamped by the database', () => {
    const trigger = fn('member_memory_keeps_its_place');
    expect(trigger).toMatch(/new\.source = 'agent' and new\.consent_state = 'confirmed'[\s\S]*raise exception/);
    expect(trigger).toMatch(/new\.confirmed_by := coalesce\(auth\.uid\(\)/);
    expect(trigger).toMatch(/new\.family_id is distinct from old\.family_id/);
    expect(trigger).toMatch(/new\.owner_member_id is distinct from old\.owner_member_id/);
    expect(code).toMatch(/revoke all on function public\.member_memory_keeps_its_place\(\) from public, anon, authenticated/);
  });

  it('searches as the caller, inside one family and one model, over confirmed, unexpired, un-superseded rows', () => {
    const match = fn('match_member_memories');
    expect(match).toMatch(/security invoker/);
    expect(match).not.toMatch(/security definer/);
    expect(match).toMatch(/set search_path = public, extensions/);
    expect(match).toMatch(/m\.family_id = p_family_id/);
    expect(match).toMatch(/m\.embedding_model = p_model/);
    expect(match).toMatch(/m\.consent_state = 'confirmed'/);
    expect(match).toMatch(/m\.expires_at is null or m\.expires_at > now\(\)/);
    expect(match).toMatch(/n\.supersedes_id = m\.id[\s\S]*n\.consent_state = 'confirmed'/);
    expect(match).toMatch(/operator\(extensions\.<=>\)/);
    expect(match).toMatch(/as materialized/);
    expect(code).toMatch(/revoke all on function public\.match_member_memories\([^)]*\) from public, anon/);
  });

  it('the recall stamp re-checks the read rule and changes nothing else', () => {
    const touch = fn('touch_member_memories');
    expect(touch).toMatch(/security definer/);
    expect(touch).toMatch(/set last_recalled_at = now\(\)/);
    expect(touch).toMatch(/public\.may_read_member_memory\(/);
    expect(touch).toMatch(/m\.family_id = p_family_id/);
  });

  it('every security definer function pins its search_path', () => {
    for (const m of code.matchAll(/create or replace function public\.(\w+)\(([\s\S]*?)\$\$/g)) {
      if (/security definer/.test(m[2])) expect(m[2], m[1]).toMatch(/set search_path = public/);
    }
  });
});
