import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HELPER_SECTIONS, HELPER_TEMPLATES, MAX_PASS_MINUTES, TEMPLATE_SPECS } from '../lib/helpers/templates';

const ROOT = join(__dirname, '..');
const MIGRATION_PATH = 'supabase/migrations/20261218162646_helper_passes.sql';
const RAW = readFileSync(join(ROOT, MIGRATION_PATH), 'utf8');
const TYPES = readFileSync(join(ROOT, 'lib/helpers/types.ts'), 'utf8');
const PROBE = readFileSync(join(ROOT, 'docs/audit/helper-passes-check.sql'), 'utf8');
const PENDING = readFileSync(join(ROOT, 'docs/PENDING_PROD_MIGRATIONS.md'), 'utf8');
/** The newest migration that redefines the event kinds (a child's worry about a helper). */
const KIND_SQL = readFileSync(
  join(ROOT, 'supabase/migrations/20261219023230_a_childs_worry_about_a_helper_goes_to_the_parents.sql'), 'utf8',
).replace(/--[^\n]*/g, '');

/** The migration with its comments removed, so prose cannot satisfy an assertion. */
const SQL = RAW.replace(/--[^\n]*/g, '');

const TABLES = ['helper_passes', 'helper_pass_events', 'helper_pass_questions'] as const;

/**
 * A HELPER PASS IS A PARENT'S TO MAKE.
 *
 * A babysitter, a grandparent, a tutor or a house sitter is handed a link to a
 * card about the children, not a family membership. Three things have to stay
 * true for that to be safe, and they live in two languages:
 *
 *  - The ceiling on how long a pass may run is chosen in TypeScript
 *    (TEMPLATE_SPECS.maxMinutes) and enforced in SQL
 *    (helper_pass_max_duration). If they drift, the create screen offers a
 *    length the database refuses, or the database accepts a 30-day babysitter.
 *  - The sections a pass may carry and the kinds of event it logs are lists in
 *    TypeScript and CHECK constraints in SQL. A new section added on one side
 *    only either fails every insert or stores a section no card builder knows.
 *  - Only a parent or adult of the family reads or writes a pass; the log and
 *    the questions are written by the server alone; nobody deletes a pass from
 *    a client. That is RLS plus grants, checked here by shape and proved on a
 *    live database by docs/audit/helper-passes-check.sql.
 */

function intervalToMinutes(text: string): number {
  const m = /^(\d+)\s+(minutes?|hours?|days?)$/.exec(text.trim());
  if (!m) throw new Error(`unparsed interval: ${text}`);
  const n = Number(m[1]);
  if (m[2].startsWith('minute')) return n;
  if (m[2].startsWith('hour')) return n * 60;
  return n * 24 * 60;
}

function quotedList(source: string): string[] {
  return [...source.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
}

describe('a helper pass is a parent\'s to make', () => {
  it('the SQL ceiling for every kind of helper equals TEMPLATE_SPECS.maxMinutes', () => {
    const fn = /function public\.helper_pass_max_duration[\s\S]*?\$\$([\s\S]*?)\$\$/.exec(SQL);
    expect(fn, 'helper_pass_max_duration is defined').not.toBeNull();
    const ceilings = Object.fromEntries(
      [...fn![1].matchAll(/when '([a-z_]+)'\s+then interval '([^']+)'/g)].map((m) => [m[1], intervalToMinutes(m[2])]),
    );
    const expected = Object.fromEntries(HELPER_TEMPLATES.map((t) => [t, TEMPLATE_SPECS[t].maxMinutes]));
    expect(ceilings).toEqual(expected);
  });

  it('the table-wide ceiling is the longest any pass may run', () => {
    expect(SQL).toMatch(/ends_at - starts_at <= interval '30 days'/);
    expect(MAX_PASS_MINUTES).toBe(intervalToMinutes('30 days'));
    expect(Math.max(...HELPER_TEMPLATES.map((t) => TEMPLATE_SPECS[t].maxMinutes))).toBe(MAX_PASS_MINUTES);
  });

  it('the template CHECK names exactly HELPER_TEMPLATES', () => {
    const check = /template\s+text not null\s+check \(template in \(([^)]*)\)\)/.exec(SQL);
    expect(check).not.toBeNull();
    expect(quotedList(check![1]).sort()).toEqual([...HELPER_TEMPLATES].sort());
  });

  it('the sections CHECK names exactly HELPER_SECTIONS', () => {
    const check = /sections <@ array\[([^\]]*)\]::text\[\]/.exec(SQL);
    expect(check).not.toBeNull();
    expect(quotedList(check![1])).toEqual([...HELPER_SECTIONS]);
  });

  it('the event kind CHECK names exactly the HelperEventKind values', () => {
    const union = /export type HelperEventKind\s*=([\s\S]*?);/.exec(TYPES);
    expect(union, 'HelperEventKind is declared in lib/helpers/types.ts').not.toBeNull();
    const kinds = quotedList(union![1]);
    const check = /kind\s+text not null\s+check \(kind in \(([^)]*)\)\)/.exec(SQL);
    expect(check).not.toBeNull();
    // A later migration that re-adds the CHECK is what the database holds now.
    const later = /add constraint helper_pass_events_kind_check\s+check \(kind in \(([^)]*)\)\)/.exec(KIND_SQL);
    expect(later).not.toBeNull();
    expect(quotedList(later![1]).sort()).toEqual([...kinds].sort());
    expect(quotedList(later![1])).toEqual(expect.arrayContaining(quotedList(check![1])));
  });

  it('stores only the hash of a link token, never the token', () => {
    expect(SQL).toMatch(/token_hash\s+text not null unique\s+check \(token_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
    expect(SQL).not.toMatch(/\btoken\s+text\b/);
  });

  it('adds no member_id column (covered members are a list on the pass)', () => {
    expect(SQL).not.toMatch(/\bmember_id\b/);
  });

  it.each(TABLES)('%s has row level security and nothing for anon', (table) => {
    expect(SQL).toMatch(new RegExp(`alter table public\\.${table}\\s+enable row level security`));
    expect(SQL).toMatch(new RegExp(`revoke all on public\\.${table}\\s+from anon, authenticated`));
    expect(SQL).not.toMatch(new RegExp(`grant [^;]* on public\\.${table} to [^;]*\\banon\\b`));
    expect(SQL).not.toMatch(new RegExp(`create policy \\w+ on public\\.${table}[^;]*to anon`));
  });

  it('every policy on these tables is for authenticated callers who manage the family', () => {
    const policies = [...SQL.matchAll(/create policy (\w+) on public\.(\w+)([\s\S]*?);/g)];
    expect(policies.length).toBe(6);
    for (const [, name, table, body] of policies) {
      expect(TABLES as readonly string[], name).toContain(table);
      expect(body, name).toMatch(/to authenticated/);
      expect(body, name).toMatch(/public\.can_manage_family\(family_id\)/);
      expect(body, name).not.toMatch(/\bor\b/i);
    }
  });

  it('nobody deletes a pass from a client: no delete policy and no delete grant', () => {
    expect(SQL).not.toMatch(/create policy \w+ on public\.helper_passes\s+for (delete|all)/);
    expect(SQL).not.toMatch(/grant [^;]*\bdelete\b[^;]* on public\.helper_passes to authenticated/);
    expect(SQL).toMatch(/grant select, insert, update on public\.helper_passes to authenticated;/);
  });

  it('the log and the questions are filed by the server only: no client insert, update of events, or delete', () => {
    for (const table of ['helper_pass_events', 'helper_pass_questions']) {
      expect(SQL).not.toMatch(new RegExp(`create policy \\w+ on public\\.${table}\\s+for (insert|delete|all)`));
      expect(SQL).not.toMatch(new RegExp(`grant [^;]*\\b(insert|delete|all)\\b[^;]* on public\\.${table} to authenticated`));
    }
    expect(SQL).not.toMatch(/create policy \w+ on public\.helper_pass_events\s+for update/);
    expect(SQL).toMatch(/grant select on public\.helper_pass_events to authenticated;/);
    // a manager writes the answer; the guard stamps who and when
    expect(SQL).toMatch(/grant update \(answer, answered_by, answered_at\) on public\.helper_pass_questions to authenticated;/);
  });

  it('the guards act on client callers, raise 42501, and run before the row is written', () => {
    for (const fn of ['helper_pass_is_a_parents_to_make', 'helper_question_is_answered_not_rewritten']) {
      const body = new RegExp(`function public\\.${fn}\\(\\)[\\s\\S]*?\\$\\$([\\s\\S]*?)\\$\\$`).exec(SQL);
      expect(body, fn).not.toBeNull();
      expect(body![1]).toMatch(/current_user not in \('authenticated', 'anon'\)/);
      expect(body![1]).toMatch(/errcode = 'insufficient_privilege'/);
      expect(SQL).not.toMatch(new RegExp(`function public\\.${fn}\\(\\)[^$]*security definer`));
    }
    expect(SQL).toMatch(/before insert or update on public\.helper_passes\s+for each row execute function public\.helper_pass_is_a_parents_to_make\(\)/);
    expect(SQL).toMatch(/before update on public\.helper_pass_questions\s+for each row execute function public\.helper_question_is_answered_not_rewritten\(\)/);
  });

  it('a client cannot set the server-only marks, rewrite the link, or un-revoke', () => {
    const guard = /function public\.helper_pass_is_a_parents_to_make\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/.exec(SQL)![1];
    expect(guard).toMatch(/new\.created_by\s*:= auth\.uid\(\)/);
    expect(guard).toMatch(/new\.last_opened_at\s*:= null/);
    expect(guard).toMatch(/new\.ended_by_helper_at := null/);
    expect(guard).toMatch(/new\.token_hash is distinct from old\.token_hash/);
    expect(guard).toMatch(/old\.revoked_at is not null then\s+raise/);
    expect(guard).toMatch(/new\.revoked_by := auth\.uid\(\)/);
    expect(guard).toMatch(/fm\.family_id = new\.family_id\s+and fm\.is_active/);
  });

  it('events and questions are kept in their pass\'s family', () => {
    expect(SQL).toMatch(/before insert or update on public\.helper_pass_events\s+for each row execute function public\.helper_pass_row_follows_its_pass\(\)/);
    expect(SQL).toMatch(/before insert or update on public\.helper_pass_questions\s+for each row execute function public\.helper_pass_row_follows_its_pass\(\)/);
  });

  it('is idempotent', () => {
    expect(SQL).not.toMatch(/create table (?!if not exists)/);
    expect(SQL).not.toMatch(/create index (?!if not exists)/);
    expect(SQL).not.toMatch(/create function/);
    const policies = [...SQL.matchAll(/create policy (\w+) on (public\.\w+)/g)];
    for (const [, name, table] of policies) {
      expect(SQL).toContain(`drop policy if exists ${name} on ${table};`);
    }
    const triggers = [...SQL.matchAll(/create trigger (\w+)\s+[\s\S]*?on (public\.\w+)/g)];
    for (const [, name, table] of triggers) {
      expect(SQL).toContain(`drop trigger if exists ${name} on ${table};`);
    }
  });

  it('has a probe that runs in a rolled-back transaction and is recorded as pending for the owner', () => {
    expect(PROBE).toMatch(/^begin;$/m);
    expect(PROBE).toMatch(/^rollback;$/m);
    expect(PROBE).toMatch(/raise exception 'helper passes are not a parent''s alone/);
    expect(PENDING).toContain('`20261218162646_helper_passes.sql`');
    expect(PENDING).toContain('helper-passes-check.sql');
  });
});
