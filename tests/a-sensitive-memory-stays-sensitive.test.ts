// 20261219001000: the member a sensitive family memory is about cannot clear
// its is_sensitive flag; only someone who can manage the family can. The
// Database CI job replays the migration and runs
// docs/audit/a-child-cannot-unmark-a-sensitive-memory-check.sql against it
// (child refused, parent allowed); this file holds the migration's text to
// "the old trigger body plus one guard", so nothing else in it can drift.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { at } from './helpers/source-order';

const MIGRATIONS = 'supabase/migrations';
const original = readFileSync(`${MIGRATIONS}/20261218184500_a_twin_remembers_only_what_its_person_may_see.sql`, 'utf8');
const fix = readFileSync(`${MIGRATIONS}/20261219001000_a_sensitive_memory_stays_sensitive.sql`, 'utf8');
const probe = readFileSync('docs/audit/a-child-cannot-unmark-a-sensitive-memory-check.sql', 'utf8');

function triggerBody(sql: string): string {
  const start = sql.indexOf('create or replace function public.member_memory_keeps_its_place()');
  expect(start, 'member_memory_keeps_its_place is defined').toBeGreaterThan(-1);
  return sql.slice(start, sql.indexOf('$$;', start) + 3);
}

const before = triggerBody(original);
const after = triggerBody(fix);
const strip = (s: string) => s.replace(/--[^\n]*\n/g, '\n').replace(/\s+/g, ' ').trim();

describe('20261219001000 a sensitive memory stays sensitive', () => {
  it('refuses a client that cannot manage the family turning is_sensitive from true to false', () => {
    const code = strip(after);
    expect(code).toMatch(
      /if old\.is_sensitive and not coalesce\(new\.is_sensitive, false\) and current_user in \('authenticated', 'anon'\) and not coalesce\(public\.can_manage_family\(old\.family_id\), false\) then raise exception '[^']+' using errcode = '42501'; end if;/,
    );
    // The guard sits in the UPDATE half, after the INSERT branch has returned.
    expect(at(after, 'if old.is_sensitive')).toBeGreaterThan(at(after, '-- UPDATE'));
  });

  it('is otherwise the same function: same header, same body, still security invoker with its search_path', () => {
    const guard = /\n {2}-- 20261219001000:[\s\S]*?\n {2}end if;\n/;
    expect(after).toMatch(guard);
    expect(after.replace(guard, '\n')).toBe(before);
    expect(after).toMatch(/language plpgsql\nset search_path = public\nas \$\$/);
    expect(strip(after)).not.toMatch(/security definer/);
  });

  it('changes nothing but that function and keeps it out of client hands', () => {
    const code = fix.replace(/--[^\n]*/g, '');
    expect(code.match(/create or replace function/g)).toHaveLength(1);
    expect(code).not.toMatch(/\b(drop|alter|create)\s+(table|policy|trigger|index)\b/i);
    expect(code).toMatch(/revoke all on function public\.member_memory_keeps_its_place\(\) from public, anon, authenticated/);
  });

  it('is proven against a real database: the child is refused, the parent is not', () => {
    expect(probe).toMatch(/set is_sensitive = false where id = rKid[\s\S]*BREACH: a child unmarked a sensitive memory/);
    expect(probe).toMatch(/exception when insufficient_privilege then null;/);
    expect(probe).toMatch(/set is_sensitive = false where id = rPar[\s\S]*CONTROL FAILED: a parent could not unmark/);
    expect(probe).toMatch(/raise exception 'UNPROVEN/);
  });
});
