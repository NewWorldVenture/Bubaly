import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import type { UserContext } from '@/lib/supabase/auth';
import type { ServiceScope } from '@/lib/services/types';

// Privacy Center › "Export my family's data".
//
// The export is a view of what the caller could already open, written down —
// role-scoped through the services, all-or-nothing on a failed read, and
// recorded in trust_audit_logs BEFORE a byte is sent. Each of those is a
// promise the Privacy Center makes in words, so each is pinned here.

const mocks = vi.hoisted(() => ({
  getUserContext: vi.fn(),
  createServer: vi.fn(),
  ledgerWriter: vi.fn(),
}));

vi.mock('@/lib/supabase/auth', () => ({ getUserContext: mocks.getUserContext }));
vi.mock('@/lib/supabase/server', () => ({ createServer: mocks.createServer }));
vi.mock('@/lib/trust/ledger', () => ({ ledgerWriter: mocks.ledgerWriter }));

import { EXPORT_SECTIONS, buildFamilyExport, exportFilename, sectionsForRole, serializeExport } from '@/lib/privacy/export';
import { GET as route } from '@/app/api/privacy/export/route';

// The Privacy Center's own fetch, as the browser marks it. A navigation or
// another site's request is refused first (tests/an-export-is-not-a-cross-site-navigation.test.ts).
const GET = () => route(new NextRequest('https://app.example.invalid/api/privacy/export', {
  headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', accept: 'application/json' },
}));

const FAMILY = 'fam-1';
const FAMILY_TZ = 'America/New_York';

// Seed in the FAMILY's zone, because that is the zone the export queries in:
// the finances section reads `to: dayKey(scope, 0)`, and `dayKey` resolves
// through `dayKeyInTz(now, scope.tz)`. Seeding with a UTC day made this test
// fail for the four hours a day when UTC has rolled over and New York has not
// — a row dated "today" in UTC is tomorrow in the family's zone, and falls
// outside a range that ends today. Calendar never noticed, because its window
// is ±365 days; finances is the one section capped at the current day.
const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: FAMILY_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

type Aal = { currentLevel: string; nextLevel: string };

function household(aal: Aal = { currentLevel: 'aal1', nextLevel: 'aal1' }, maxRows?: number) {
  const db = createInMemorySupabase({
    userId: 'user-parent',
    maxRows,
    rpc: { rate_limit_hit: () => [{ allowed: true, retry_after: 0 }] },
  });
  // Explicit synthetic session receipt; real cookie/provider authority is covered
  // by server-assurance-ignores-cookie-factor-claims.test.ts.
  Object.assign(db.auth, { getSession: async () => ({ data: { session: { access_token: 'synthetic-assurance-token' } }, error: null }), mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: aal, error: null }) } });

  db.seed('families', [{ id: FAMILY, name: 'The Riveras', timezone: FAMILY_TZ }]);
  db.seed('family_members', [
    { id: 'mem-parent', family_id: FAMILY, user_id: 'user-parent', display_name: 'Jordan', role: 'parent', is_active: true, birthday: null, color: 'teal', avatar_url: null },
    { id: 'mem-teen', family_id: FAMILY, user_id: 'user-teen', display_name: 'Sam', role: 'teen', is_active: true, birthday: '2011-04-02', color: 'amber', avatar_url: null },
  ]);
  db.seed('calendar_events', [{ id: 'ev-1', family_id: FAMILY, title: 'Soccer', all_day: false, starts_at: `${today}T15:00:00Z`, ends_at: `${today}T16:00:00Z`, category: 'sports', assignee_id: 'mem-teen' }]);
  db.seed('transactions', [{ id: 'tx-1', family_id: FAMILY, name: 'Groceries', merchant: 'Market', amount: 84.2, category: 'food', date: today, type: 'expense', member_id: null, account_id: null }]);
  db.seed('documents', [
    { id: 'doc-1', family_id: FAMILY, title: 'School calendar', category: 'school', mime_type: 'application/pdf', size_bytes: 10, expires_at: null, member_id: null, asset_id: null, is_secure: false, storage_path: `${FAMILY}/a.pdf` },
    { id: 'doc-2', family_id: FAMILY, title: 'Passports', category: 'identity', mime_type: 'application/pdf', size_bytes: 10, expires_at: null, member_id: null, asset_id: null, is_secure: true, storage_path: `${FAMILY}/b.pdf` },
  ]);
  return db;
}

function seedRoutines(db: InMemorySupabase, count: number) {
  const rows = Array.from({ length: count }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    family_id: FAMILY, name: `Routine ${i + 1}`, action_config: { prompt: `Request ${i + 1}` },
    is_enabled: i % 2 === 0, schedule_kind: 'cron', schedule_expr: '0 17 * * 0',
    said: 'every Sunday at 5pm', next_run_at: null, created_at: '2026-09-01T00:00:00Z',
  }));
  db.seed('family_automation_rules', [
    ...rows,
    { ...rows[0], id: 'foreign-rule', family_id: 'other-family', schedule_kind: 'cron', name: 'Foreign marker' },
    { ...rows[0], id: 'unscheduled-rule', family_id: FAMILY, schedule_kind: null, name: 'Unscheduled marker' },
  ]);
  return rows;
}

function failSecondRoutinePage(db: InMemorySupabase) {
  const realFrom = db.from.bind(db);
  let routineReads = 0;
  db.from = ((table: string) => {
    if (table === 'family_automation_rules' && ++routineReads === 2) {
      // Use the existing failing builder without changing the first page.
      const failedDb = createInMemorySupabase();
      failing(failedDb, table, { code: '57014', message: 'synthetic later-page timeout' });
      return failedDb.from(table);
    }
    return realFrom(table);
  }) as typeof db.from;
}

function scopeFor(db: InMemorySupabase, role: 'parent' | 'teen'): ServiceScope {
  return {
    db: db as unknown as ServiceScope['db'],
    familyId: FAMILY,
    userId: role === 'parent' ? 'user-parent' : 'user-teen',
    memberId: role === 'parent' ? 'mem-parent' : 'mem-teen',
    role,
    actorKind: 'member',
    tz: FAMILY_TZ,
  };
}

function ctxFor(role: 'parent' | 'teen', userId = role === 'parent' ? 'user-parent' : 'user-teen'): UserContext {
  const memberId = role === 'parent' ? 'mem-parent' : 'mem-teen';
  return {
    user: { id: userId, email: `${role}@example.com` },
    memberships: [],
    active: { familyId: FAMILY, role, member: { id: memberId }, family: { id: FAMILY, name: 'The Riveras', timezone: FAMILY_TZ } },
  } as unknown as UserContext;
}

/** A builder for one table that answers every terminal call with `error`. */
function failing(db: InMemorySupabase, table: string, error: { code: string; message: string }) {
  const realFrom = db.from.bind(db);
  const reply = { data: null, error, count: null, status: 500, statusText: 'Internal Server Error' };
  const chain: Record<string, unknown> = {};
  const proxy: unknown = new Proxy(chain, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => unknown) => Promise.resolve(reply).then(resolve);
      if (prop === 'single' || prop === 'maybeSingle') return () => Promise.resolve(reply);
      return () => proxy;
    },
  });
  (db as unknown as { from: (t: string) => unknown }).from = (t: string) => (t === table ? proxy : realFrom(t));
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}

/** The sections only parents and adults receive: the finances, and every area whose rule is parents-and-adults. */
const MANAGER_ONLY = EXPORT_SECTIONS.filter((s) => s.managerOnly).map((s) => s.key);

describe('sectionsForRole', () => {
  it('gives parents and adults every section and withholds the finances and the other parents-only areas from everyone else', () => {
    const all = EXPORT_SECTIONS.map((s) => s.key);
    expect(MANAGER_ONLY).toContain('finances');
    expect(sectionsForRole('parent')).toEqual(all);
    expect(sectionsForRole('adult')).toEqual(all);
    for (const role of ['teen', 'child', 'caregiver', 'guest', null]) {
      const keys = sectionsForRole(role);
      expect(keys, String(role)).not.toContain('finances');
      expect(keys).toEqual(all.filter((key) => !MANAGER_ONLY.includes(key)));
    }
  });
});

describe('buildFamilyExport', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => vi.restoreAllMocks());

  it.each([3, 101, 501])('exports all A/B-week classes within its declared cap (%i saved)', async count => {
    const db = household(undefined, 37);
    const classes = Array.from({ length: count }, (_, i) => ({
      id: `class-${String(i).padStart(4, '0')}`, family_id: FAMILY, member_id: 'mem-teen',
      subject: `Subject ${String(i).padStart(4, '0')}`, teacher: null, room: null,
      day_of_week: 1, time_slot: '09:00', week_pattern: ['a', 'b', 'all'][i % 3],
    }));
    db.seed('school_classes', [...classes, { ...classes[0], id: 'foreign-class', family_id: 'other-family' }]);
    const built = await buildFamilyExport(scopeFor(db, 'parent'));
    expect(built.ok).toBe(true);
    if (!built.ok) throw new Error('export failed');
    const school = built.data.sections.find(section => section.key === 'school')!;
    const exported = (school.data as { classes: { id: string }[] }).classes;
    expect(exported.map(row => row.id)).toEqual(classes.slice(0, 500).map(row => row.id));
    expect(school).toMatchObject({ count: Math.min(count, 500), limit: 500, truncated: count >= 500 });
  });

  it('refuses a school export when the class roster cannot be read', async () => {
    const db = household();
    failing(db, 'school_classes', { code: '57014', message: 'synthetic class read failure' });
    expect(await buildFamilyExport(scopeFor(db, 'parent'))).toEqual({
      ok: false, failed: [{ key: 'school', error: expect.any(String) }],
    });
  });

  it.each([0, 101, 500, 1001])('exports all %i scheduled routines, including paused ones, through a server cap', async (count) => {
    // A deliberately small server cap catches pagination that assumes a
    // short page means the table is exhausted. IDs, not insertion offsets,
    // keep pages stable when timestamps are identical.
    const db = household(undefined, 37);
    const rows = seedRoutines(db, count);
    const built = await buildFamilyExport(scopeFor(db, 'parent'));
    expect(built.ok).toBe(true);
    if (!built.ok) throw new Error('export failed');
    const section = built.data.sections.find((s) => s.key === 'routines')!;
    expect(section).toMatchObject({ count, limit: null, truncated: false });
    expect((section.data as { id: string }[]).map((r) => r.id)).toEqual(rows.map((r) => r.id));
    expect(new Set((section.data as { id: string }[]).map((r) => r.id)).size).toBe(count);
  });

  it('refuses a partial export when a later routine page fails', async () => {
    const db = household();
    seedRoutines(db, 501);
    failSecondRoutinePage(db);
    expect(await buildFamilyExport(scopeFor(db, 'parent'))).toEqual({
      ok: false, failed: [{ key: 'routines', error: expect.any(String) }],
    });
  });

  it('builds a parent\'s export through the services: finances present, both documents listed, nothing withheld', async () => {
    const db = household();
    const built = await buildFamilyExport(scopeFor(db, 'parent'));
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const data = built.data;
    expect(data.format).toBe('bubaly-family-export');
    expect(data.family).toEqual({ id: FAMILY, name: 'The Riveras', timezone: FAMILY_TZ });
    expect(data.exportedBy).toEqual({ userId: 'user-parent', memberId: 'mem-parent', role: 'parent' });
    expect(data.withheld).toEqual([]);
    expect(data.sections.map((s) => s.key)).toEqual(EXPORT_SECTIONS.map((s) => s.key));

    const by = Object.fromEntries(data.sections.map((s) => [s.key, s]));
    expect(by.members.count).toBe(2);
    expect(by.calendar.count).toBe(1);
    expect(by.finances.count).toBe(1);
    expect((by.finances.data as { transactions: { name: string }[] }).transactions[0].name).toBe('Groceries');
    expect(by.documents.count).toBe(2);
    // A window that did not hit the service ceiling says so.
    expect(by.calendar).toMatchObject({ limit: 200, truncated: false });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('builds a teen\'s export with the finances withheld and the sensitive document omitted by the documents service', async () => {
    const db = household();
    const built = await buildFamilyExport(scopeFor(db, 'teen'));
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.data.withheld).toEqual(MANAGER_ONLY);
    expect(built.data.sections.map((s) => s.key)).not.toContain('finances');
    const docs = built.data.sections.find((s) => s.key === 'documents')!;
    expect(docs.count).toBe(1);
    expect((docs.data as { title: string }[]).map((d) => d.title)).toEqual(['School calendar']);
  });

  it('fails the whole export when one section cannot be read, naming the section and logging it', async () => {
    const db = household();
    failing(db, 'transactions', { code: '57014', message: 'canceling statement due to statement timeout' });
    const built = await buildFamilyExport(scopeFor(db, 'parent'));
    expect(built).toEqual({ ok: false, failed: [{ key: 'finances', error: expect.any(String) }] });
    expect(errorSpy.mock.calls.map((c: unknown[]) => String(c[0]))).toContain('[privacy] export finances read failed');
  });
});

describe('serializeExport', () => {
  it('streams ordinary JSON that parses back to the export, one section per chunk', async () => {
    const db = household();
    const built = await buildFamilyExport(scopeFor(db, 'teen'));
    if (!built.ok) throw new Error('export failed');
    const text = await readAll(serializeExport(built.data));
    const parsed = JSON.parse(text);
    expect(parsed.format).toBe('bubaly-family-export');
    expect(parsed.withheld).toEqual(MANAGER_ONLY);
    expect(parsed.sections.map((s: { key: string }) => s.key)).toEqual(built.data.sections.map((s) => s.key));
    expect(parsed.sections.find((s: { key: string }) => s.key === 'members').count).toBe(2);
  });

  it('names the file after the family and the day', () => {
    expect(exportFilename('The Riveras', '2026-09-07T12:00:00.000Z')).toBe('bubaly-export-the-riveras-2026-09-07.json');
    expect(exportFilename('  ', '2026-09-07T12:00:00.000Z')).toBe('bubaly-export-family-2026-09-07.json');
    expect(exportFilename('Ünïcode "quotes" & co', '2026-01-02T00:00:00Z')).toBe('bubaly-export-unicode-quotes-co-2026-01-02.json');
  });
});

describe('GET /api/privacy/export', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getUserContext.mockReset();
    mocks.createServer.mockReset();
    mocks.ledgerWriter.mockReset();
  });
  afterEach(() => vi.restoreAllMocks());

  function wire(db: InMemorySupabase, ctx: UserContext | null) {
    mocks.getUserContext.mockResolvedValue(ctx);
    mocks.createServer.mockResolvedValue(db);
    mocks.ledgerWriter.mockImplementation(async (fallback: unknown) => fallback);
  }

  it.each(['parent', 'teen'] as const)('downloads every routine for a %s and records the full count', async (role) => {
    const db = household(undefined, 1000);
    const rows = seedRoutines(db, 1251);
    wire(db, ctxFor(role, `user-routine-export-${role}`));
    const response = await GET();
    expect(response.status).toBe(200);
    const body = JSON.parse(await response.text());
    const section = body.sections.find((s: { key: string }) => s.key === 'routines');
    expect(section).toMatchObject({ count: 1251, limit: null, truncated: false });
    expect(section.data.map((r: { id: string }) => r.id)).toEqual(rows.map((r) => r.id));
    expect(db.table('trust_audit_logs')).toHaveLength(1);
    const context = db.table('trust_audit_logs')[0].context as { sections: Record<string, number>; truncated: string[] };
    expect(context.sections.routines).toBe(1251);
    expect(context.truncated).not.toContain('routines');
    expect(body.withheld).toEqual(role === 'parent' ? [] : MANAGER_ONLY);
  });

  it('sends no attachment or download audit when a later routine page fails', async () => {
    const db = household();
    seedRoutines(db, 501);
    failSecondRoutinePage(db);
    wire(db, ctxFor('parent', 'user-routine-page-failure'));
    const response = await GET();
    expect(response.status).toBe(502);
    expect(response.headers.get('Content-Disposition')).toBeNull();
    expect(await response.json()).toEqual({ error: 'export_failed', failed: ['routines'], retryable: true });
    expect(db.table('trust_audit_logs')).toHaveLength(0);
  });

  it('refuses a signed-out caller', async () => {
    wire(household(), null);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it('streams a parent\'s export as an attachment and records the download in the trust ledger first', async () => {
    const db = household();
    wire(db, ctxFor('parent', 'user-route-ok'));
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment; filename="bubaly-export-the-riveras-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(res.headers.get('Cache-Control')).toBe('no-store');

    const body = JSON.parse(await res.text());
    expect(body.sections.map((s: { key: string }) => s.key)).toContain('finances');

    const ledger = db.table('trust_audit_logs');
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      family_id: FAMILY,
      actor_kind: 'member',
      actor_id: 'mem-parent',
      domain: 'privacy',
      capability: 'export',
      decision: 'executed',
    });
    expect((ledger[0].context as { sections: Record<string, number>; role: string }).sections.finances).toBe(1);
    expect((ledger[0].context as { role: string }).role).toBe('parent');
  });

  it('asks a manager with an enrolled authenticator to step up before a whole-family download, and records nothing', async () => {
    const db = household({ currentLevel: 'aal1', nextLevel: 'aal2' });
    wire(db, ctxFor('parent', 'user-route-stepup'));
    const res = await GET();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'step_up_required', stepUp: '/auth/step-up?next=%2Fdashboard%2Fsettings%23privacy' });
    expect(db.table('trust_audit_logs')).toHaveLength(0);
  });

  it('fails closed with a retryable 502 when a section cannot be read — no partial file, no ledger row', async () => {
    const db = household();
    failing(db, 'calendar_events', { code: '42501', message: 'permission denied for table calendar_events' });
    wire(db, ctxFor('parent', 'user-route-fail'));
    const res = await GET();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'export_failed', failed: ['calendar'], retryable: true });
    expect(db.table('trust_audit_logs')).toHaveLength(0);
    expect(errorSpy.mock.calls.map((c: unknown[]) => String(c[0]))).toContain('[privacy] export calendar read failed');
  });

  it('refuses to send an export the ledger would not record', async () => {
    const db = household();
    wire(db, ctxFor('parent', 'user-route-ledger'));
    const ledgerDb = createInMemorySupabase();
    failing(ledgerDb, 'trust_audit_logs', { code: '42501', message: 'new row violates row-level security policy' });
    mocks.ledgerWriter.mockResolvedValue(ledgerDb);
    const res = await GET();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'audit_failed', retryable: true });
    expect(errorSpy.mock.calls.map((c: unknown[]) => String(c[0]))).toContain('[privacy] export ledger write failed');
  });

  it('scopes a teen\'s download to what a teen may read', async () => {
    const db = household();
    wire(db, ctxFor('teen'));
    const res = await GET();
    expect(res.status).toBe(200);
    const body = JSON.parse(await res.text());
    expect(body.withheld).toEqual(MANAGER_ONLY);
    expect(body.sections.map((s: { key: string }) => s.key)).not.toContain('finances');
    expect(db.table('trust_audit_logs')[0]).toMatchObject({ actor_id: 'mem-teen' });
  });
});

// A file with no roster window promises the whole authorized roster, even
// when the server returns fewer rows than requested in each response.
describe('member export completeness through a server response cap', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  function seedRoster(db: InMemorySupabase, count: number) {
    db.replace('family_members', []);
    const rows = Array.from({ length: count }, (_, i) => ({
      id: `roster-${String(i).padStart(5, '0')}`, family_id: FAMILY,
      user_id: `synthetic-roster-user-${i}`, display_name: `Roster ${i}`,
      role: i === 0 ? 'parent' : 'teen', is_active: i % 2 === 0,
      birthday: null, color: null, avatar_url: null,
      created_at: '2026-09-01T00:00:00Z',
    }));
    db.seed('family_members', [...rows, {
      id: 'foreign-roster', family_id: 'other-family', user_id: 'foreign-user',
      display_name: 'FOREIGN-ROSTER-SENTINEL', role: 'parent', is_active: true,
      birthday: null, color: null, avatar_url: null,
      created_at: '2026-09-01T00:00:00Z',
    }]);
    return rows;
  }

  function failLaterRosterPage(db: InMemorySupabase) {
    const original = db.from.bind(db);
    let reads = 0;
    db.from = ((table: string) => {
      if (table === 'family_members' && ++reads === 2) {
        const failed = createInMemorySupabase();
        failing(failed, table, { code: '57014', message: 'synthetic later roster page timeout' });
        return failed.from(table);
      }
      return original(table);
    }) as typeof db.from;
    return () => reads;
  }

  it.each([0, 7, 501, 2000])('exports all %i active and removed manager-visible members through a cap', async count => {
    const db = household(undefined, 3);
    const rows = seedRoster(db, count);
    const result = await buildFamilyExport(scopeFor(db, 'parent'));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('complete roster export refused');
    const section = result.data.sections.find(s => s.key === 'members')!;
    expect(section).toMatchObject({ count, limit: null, truncated: false, includesRemovedMembers: true });
    const ids = (section.data as { id: string }[]).map(row => row.id);
    expect(ids).toEqual(rows.map(row => row.id));
    expect(new Set(ids).size).toBe(count);
    const text = await readAll(serializeExport(result.data));
    expect(text).not.toContain('FOREIGN-ROSTER-SENTINEL');
    expect(text).not.toContain('foreign-user');
  });

  it('exports every active member for a nonmanager without removed or foreign rows', async () => {
    const db = household(undefined, 3);
    const rows = seedRoster(db, 17);
    const active = rows.filter(row => row.is_active);
    const result = await buildFamilyExport(scopeFor(db, 'teen'));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('active roster export refused');
    const section = result.data.sections.find(s => s.key === 'members')!;
    expect(section).toMatchObject({ count: active.length, limit: null, truncated: false, includesRemovedMembers: false });
    expect((section.data as { id: string }[]).map(row => row.id)).toEqual(active.map(row => row.id));
    const text = await readAll(serializeExport(result.data));
    expect(text).not.toContain('FOREIGN-ROSTER-SENTINEL');
    for (const row of rows.filter(row => !row.is_active)) expect(text).not.toContain(JSON.stringify(row.user_id));
  });

  it('keeps an uncapped complete authorized roster unchanged', async () => {
    const db = household();
    const rows = seedRoster(db, 7);
    const result = await buildFamilyExport(scopeFor(db, 'parent'));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('healthy complete roster refused');
    const section = result.data.sections.find(s => s.key === 'members')!;
    expect(section).toMatchObject({ count: 7, limit: null, truncated: false, includesRemovedMembers: true });
    expect((section.data as { id: string }[]).map(row => row.id)).toEqual(rows.map(row => row.id));
  });

  it('refuses the whole export if a later roster page fails', async () => {
    const db = household(undefined, 3);
    seedRoster(db, 7);
    const reads = failLaterRosterPage(db);
    const result = await buildFamilyExport(scopeFor(db, 'parent'));
    expect(reads()).toBe(2);
    expect(result).toEqual({ ok: false, failed: [{ key: 'members', error: expect.any(String) }] });
  });

  it('refuses more than the existing 2000-member completeness ceiling', async () => {
    const db = household(undefined, 3);
    seedRoster(db, 2001);
    expect(await buildFamilyExport(scopeFor(db, 'parent'))).toEqual({
      ok: false, failed: [{ key: 'members', error: expect.any(String) }],
    });
  });
});
