import { readFileSync, readdirSync } from 'node:fs';
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = dir + '/' + entry.name;
    return entry.isDirectory() ? sourceFiles(file) : entry.isFile() ? [file] : [];
  });
}

import { describe, expect, it } from 'vitest';

/**
 * Audit C1-S9-70 — the one upsert shape that CAN silently do nothing.
 *
 * Both write ratchets exclude upserts, because an upsert inserts or updates and
 * cannot match zero rows — except with `ignoreDuplicates: true`, where a
 * conflict resolves with no error and no row. A caller that reports what it
 * wrote from the INPUT rather than the RESULT is then wrong on every duplicate:
 * the playbook refresh toasted "Found 5 things Bubaly noticed" when every one
 * was already there.
 *
 * Every such site is listed here with how it knows what it wrote. A new one
 * fails until it is classified; a removed one fails until it is pruned.
 */
const CLASSIFIED: Record<string, { count: number; how: string }> = {
  'app/api/ai/route.ts': { count: 1, how: 'readback: re-reads the conversation with ownership' },
  'app/api/ai/chat/route.ts': { count: 1, how: 'readback: re-reads the conversation with ownership' },
  'app/(app)/dashboard/moments/page.tsx': { count: 1, how: 'best-effort log; reports nothing; error now logged' },
  'app/(app)/dashboard/playbook/playbook-actions.ts': { count: 1, how: '.select(): counts only inserted rows (fixed C1-S9-70)' },
  'app/(app)/dashboard/independence/actions.ts': { count: 1, how: '.select(): insert-only start; an empty result is a rung already on the ladder, left as it is and answered alreadyOnLadder (never "Added", never audited); the module refreshes to its real state' },
  'app/onboarding/actions.ts': { count: 1, how: '.select() + readback of the existing token on a duplicate' },
  'lib/admin/service-capacity/store.ts': { count: 1, how: '.select(): claims the first alert for a meter; an empty result means another run claimed it, so nothing is sent' },
  'lib/chores/server.ts': { count: 1, how: '.select(): returns only newly earned badges' },
  'lib/planning/prep-server.ts': { count: 1, how: 'idempotent regeneration; reports plans, not steps' },
  'lib/contact-center/member-bots.ts': { count: 2, how: 'inbox: .select() reports inserted, and a redelivery reads back the existing row; report: one per inbox row, a duplicate IS the goal state and reports nothing' },
  'lib/contact-center/urgent-delivery.ts': { count: 1, how: 'readback: verifies the notification identity' },
  'lib/marketing/automation-events.ts': { count: 1, how: '.select() claim, then reads the existing run on a duplicate' },
  'lib/marketing/platform.ts': { count: 1, how: '.select(): an embedding counts and checks only the chunks it inserted; one an overlapping run inserted first is reported skipped and left to that run (RV62-EMBED-OVERLAP-DUPLICATE-KEY)' },
  'lib/server/feature-tiers.ts': { count: 1, how: '.select(): an empty result is a lost insert race, so the save re-reads and retries' },
  'lib/family-os/supabase-store.ts': { count: 1, how: 'readback: a member bot made on first use; a duplicate is the goal state, so it re-reads the row in this family and returns that' },
  'lib/server/push.ts': { count: 1, how: 'delivery receipt (0440): a duplicate IS the goal state — already recorded; reports nothing' },
};

function found(): Map<string, number> {
  const m = new Map<string, number>();
  for (const file of ['app', 'lib'].flatMap(sourceFiles).filter(file => /\.tsx?$/.test(file))) {
    const n = readFileSync(file, 'utf8').split('\n').filter(line => line.includes('ignoreDuplicates: true')).length;
    if (n > 0) m.set(file, n);
  }
  return m;
}

describe('every ignoreDuplicates upsert knows what it actually wrote (C1-S9-70)', () => {
  const sites = found();

  it('no unclassified site', () => {
    const unknown = [...sites.keys()].filter((f) => !(f in CLASSIFIED));
    expect(unknown, 'classify how this upsert learns what it wrote').toEqual([]);
  });

  it('counts match exactly', () => {
    const off: string[] = [];
    for (const [f, { count }] of Object.entries(CLASSIFIED)) {
      if ((sites.get(f) ?? 0) !== count) off.push(`${f}: ${sites.get(f) ?? 0} != ${count}`);
    }
    expect(off, 'update CLASSIFIED to match the code').toEqual([]);
  });

  it('the independence start reports what it inserted, not what it was asked to', () => {
    const src = readFileSync('app/(app)/dashboard/independence/actions.ts', 'utf8');
    expect(src).toContain("ignoreDuplicates: true }).select('id');");
    expect(src).toContain("if (wroteNoRows(started)) return { ok: false, code: 'alreadyOnLadder'");
  });

  it('the playbook reports what it inserted, not what it offered', () => {
    const src = readFileSync('app/(app)/dashboard/playbook/playbook-actions.ts', 'utf8');
    expect(src).toContain("ignoreDuplicates: true })\n    .select('id');");
    // main (merged in Audit C1-S9-89) goes further: a missing representation
    // is "could not count", not zero, so the count is only ever the real one.
    expect(src).toContain('return { ok: true, added: inserted.length };');
    expect(src).toContain('if (!inserted) {');
    expect(src).not.toContain('added: rows.length');
  });
});
