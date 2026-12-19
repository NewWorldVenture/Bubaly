// A family can take everything with them.
//
// Families switching apps care that they can leave with everything they put
// in. The export used to carry twelve sections and list most of the household
// (health, journal, chores, locations, wallets and forty more modules) as "not
// included". It now carries every family table the app writes, under the same
// access rules the app applies (lib/privacy/export-areas.ts), with a README
// that says what is in the file, whose rows each part holds, and what is left
// out on purpose and why.
//
// Pinned here:
//   - the guard: every table in lib/database.types.ts with a `family_id` is
//     exported or left out on purpose, so a new module has to decide on the
//     day it ships;
//   - every listed area is in the file, with a README line;
//   - a private journal goes only to the person who wrote it;
//   - health and the other private areas reach a parent or adult whole and
//     anyone else only for themselves, and a guest never the 0509 tables;
//   - no token, password, key or other secret reaches the file, even nested
//     in a settings blob or a signed link, and the secret-only tables are
//     never read at all;
//   - a table the deployment lacks is written down, and a big table says
//     where it was cut.
//
// Driven through the real export builder and the real services against the
// in-memory database.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import type { ServiceScope } from '@/lib/services/types';

vi.mock('@/lib/supabase/server', () => ({ createServer: async () => null }));
const { EXPORT_SECTIONS, buildFamilyExport, serializeExport } = await import('@/lib/privacy/export');
const { EXPORT_AREAS, EXPORT_LEFT_OUT, EXPORT_LEFT_OUT_GROUPS, GUEST_WITHHELD_TABLES, isSecretColumn } = await import('@/lib/privacy/export-areas');
const { EXPORT_CORE_SECTION_TABLES, EXPORT_NOT_INCLUDED } = await import('@/lib/privacy/export-coverage');
const { AREA_TABLE_ROW_CAP } = await import('@/lib/privacy/export-area-reader');
const { README_ABOUT_KEYS, readmeAreaKey, readmeLeftOutKey, readmeLeftOutWhyKey } = await import('@/lib/privacy/export-readme');

const FAMILY = 'fam-1';
const OTHER = 'fam-2';
const NOW = new Date('2026-12-18T12:00:00.000Z');
type Role = 'parent' | 'adult' | 'teen' | 'child' | 'guest';
type Row = Record<string, unknown>;

// ── The schema, as lib/database.types.ts declares it ──────────────────────────

/** Every table in the Tables block, with the column names of its Row type. */
function typedTables(): Map<string, string[]> {
  const src = readFileSync('lib/database.types.ts', 'utf8');
  const start = src.indexOf('    Tables: {');
  const body = src.slice(start, src.indexOf('    Views:', start));
  const heads = [...body.matchAll(/^ {6}([a-z_0-9]+): (?:T<|\{)/gm)];
  const tables = new Map<string, string[]>();
  heads.forEach((head, i) => {
    const chunk = body.slice(head.index, i + 1 < heads.length ? heads[i + 1].index : body.length);
    const open = chunk.indexOf('{', chunk.indexOf(':'));
    let depth = 0;
    let close = open;
    for (; close < chunk.length; close += 1) {
      if (chunk[close] === '{') depth += 1;
      else if (chunk[close] === '}') { depth -= 1; if (!depth) break; }
    }
    const row = chunk.slice(open, close + 1);
    tables.set(head[1], [...row.matchAll(/([a-z_0-9]+)\??:/g)].map((m) => m[1]));
  });
  return tables;
}

/**
 * AUTHZ-020's sixteen: no application code writes them, and naming one in
 * lib/ trips tests/authz-020-unreferenced-tables-stay-unreferenced.test.ts.
 * Nothing of a family's is in them to take.
 */
const NEVER_WRITTEN_BY_THE_APP = [
  'family_stress_predictions', 'social_campaigns', 'social_post_assets', 'sync_calendar_shares', 'sync_change_logs',
  'sync_conflict_resolutions', 'sync_event_attendees', 'sync_note_folders', 'sync_notes', 'sync_settings',
  'vacation_activity_logs', 'vacation_activity_tickets', 'vacation_audit_logs', 'vacation_checklists',
  'vacation_destinations', 'vacation_notifications',
];

const schema = typedTables();
const familyTables = [...schema].filter(([, columns]) => columns.includes('family_id')).map(([name]) => name);
const areaTables = EXPORT_AREAS.flatMap((area) => area.tables.map((t) => t.table));
const coreTables = Object.values(EXPORT_CORE_SECTION_TABLES).flat();
const leftOut = Object.values(EXPORT_LEFT_OUT).flat();

describe('the guard: a new family table has to be exported or left out on purpose', () => {
  it('reads the real schema (guards the guard)', () => {
    expect(familyTables.length).toBeGreaterThan(300);
    for (const table of ['journal_entries', 'medications', 'family_credentials', 'chores']) expect(familyTables).toContain(table);
  });

  it('every table with a family_id in lib/database.types.ts is exported or listed as deliberately left out', () => {
    const accounted = new Set([...areaTables, ...coreTables, ...leftOut, ...NEVER_WRITTEN_BY_THE_APP]);
    const missing = familyTables.filter((table) => !accounted.has(table)).sort();
    expect(missing, 'add each to an area in lib/privacy/export-areas.ts, or to EXPORT_LEFT_OUT with its group').toEqual([]);
  });

  it('names only tables the schema has, never one twice, and never one both exported and left out', () => {
    expect([...areaTables, ...leftOut].filter((table) => !schema.has(table))).toEqual([]);
    expect(areaTables.filter((table, i) => areaTables.indexOf(table) !== i)).toEqual([]);
    expect(leftOut.filter((table, i) => leftOut.indexOf(table) !== i)).toEqual([]);
    expect(leftOut.filter((table) => areaTables.includes(table) || coreTables.includes(table))).toEqual([]);
  });

  it('the sixteen tables no code writes are still in the schema and named by neither list', () => {
    for (const table of NEVER_WRITTEN_BY_THE_APP) {
      expect(schema.has(table), table).toBe(true);
      expect(areaTables.includes(table) || leftOut.includes(table), table).toBe(false);
    }
  });
});

describe('the catalogue is readable as written', () => {
  it('every area table names real columns: whose row it is, its parent link, its filter and its page order', () => {
    for (const area of EXPORT_AREAS) {
      for (const [index, spec] of area.tables.entries()) {
        const columns = schema.get(spec.table)!;
        expect(columns, spec.table).toContain(spec.order ?? 'id');
        if (spec.owner) expect(columns, `${spec.table}.${spec.owner.column}`).toContain(spec.owner.column);
        if (spec.via) {
          expect(columns, `${spec.table}.${spec.via.column}`).toContain(spec.via.column);
          const parent = area.tables.findIndex((t) => t.table === spec.via!.parent);
          expect(parent, `${spec.table}'s parent is read first, in the same area`).toBeGreaterThan(-1);
          expect(parent).toBeLessThan(index);
        }
        if (spec.where) expect(columns).toContain(spec.where.column);
        if (spec.redactWhen) expect(columns).toContain(spec.redactWhen.when);
        for (const dropped of spec.drop ?? []) expect(columns).toContain(dropped);
      }
    }
  });

  it('a table whose rule is "own" or "parents, or your own" always says how its rows are recognised as yours', () => {
    for (const area of EXPORT_AREAS) {
      for (const spec of area.tables) {
        const access = spec.access ?? area.access;
        if (access === 'own' || access === 'managerOrOwn') expect(Boolean(spec.owner || spec.via), spec.table).toBe(true);
      }
    }
  });

  it('the private areas carry the rules the app applies', () => {
    const rule = (key: string) => EXPORT_AREAS.find((a) => a.key === key)!.access;
    expect(rule('journal')).toBe('own');
    for (const key of ['health', 'sleep', 'locations', 'wallet', 'schoolwork', 'growth']) expect(rule(key), key).toBe('managerOrOwn');
    for (const key of ['money', 'insurance', 'emergency', 'inbox', 'settings']) expect(rule(key), key).toBe('manager');
  });

  it('no column of an exported table that is named like a secret reaches the file', () => {
    for (const name of ['token', 'secret', 'access_token_enc', 'refresh_token_enc', 'token_hash', 'api_key', 'password', 'feed_token', 'phone_number_sid', 'private_key', 'pin']) {
      expect(isSecretColumn(name), name).toBe(true);
    }
    for (const name of ['is_pinned', 'idempotency_key', 'title', 'member_id', 'notes', 'secretary']) expect(isSecretColumn(name), name).toBe(false);
  });

  it('the tables that exist only to hold secrets are left out, for every role', () => {
    for (const table of ['family_credentials', 'child_logins', 'sync_tokens', 'social_account_tokens', 'assistant_links', 'push_devices', 'invites']) {
      expect(EXPORT_LEFT_OUT.secrets, table).toContain(table);
    }
  });

  it('a guest is refused the same tables 0509 refuses them', () => {
    const sql = readFileSync('supabase/reserved/0509_a_guest_does_not_read_the_households_most_sensitive_areas.sql', 'utf8');
    const listed = [...(/guest_withheld constant text\[\] := array\[([\s\S]*?)\];/.exec(sql)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(listed.length).toBeGreaterThan(50);
    expect([...GUEST_WITHHELD_TABLES].sort()).toEqual([...listed].sort());
  });
});

describe('the README inside the file', () => {
  const LOCALES = ['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'];
  const catalogue = (locale: string) => JSON.parse(readFileSync(`lib/i18n/messages/${locale}.json`, 'utf8')) as Record<string, string>;

  it.each(LOCALES)('every section, every left-out group and every line has words in %s', (locale) => {
    const messages = catalogue(locale);
    const keys = [
      'exportReadme.title', ...README_ABOUT_KEYS,
      'exportReadme.scopeFamily', 'exportReadme.scopeOwn', 'exportReadme.scopeMixed', 'exportReadme.scopeWithheld',
      ...EXPORT_SECTIONS.map((s) => readmeAreaKey(s.key)),
      ...EXPORT_LEFT_OUT_GROUPS.flatMap((g) => [readmeLeftOutKey(g), readmeLeftOutWhyKey(g)]),
    ];
    for (const key of keys) expect(messages[key], `${locale} ${key}`).toBeTruthy();
    if (locale !== 'en-US') {
      const english = catalogue('en-US');
      expect(messages['exportReadme.aboutPrivate']).not.toBe(english['exportReadme.aboutPrivate']);
      expect(messages['exportReadme.leftOutWhy.secrets']).not.toBe(english['exportReadme.leftOutWhy.secrets']);
    }
  });
});

// ── Behaviour, through the real builder ───────────────────────────────────────

const MEMBERS: Record<Role, string> = { parent: 'mem-parent', adult: 'mem-adult', teen: 'mem-teen', child: 'mem-child', guest: 'mem-guest' };

function household(): InMemorySupabase {
  const db = createInMemorySupabase({ userId: 'user-parent' });
  db.seed('families', [{ id: FAMILY, name: 'Synthetic Household', timezone: 'UTC' }]);
  db.seed('family_members', (Object.keys(MEMBERS) as Role[]).map((role) => ({
    id: MEMBERS[role], family_id: FAMILY, user_id: `user-${role}`, display_name: `Member ${role}`, role, is_active: true, birthday: null, color: null, avatar_url: null,
  })));
  // Journals: one each, all private, plus another family's.
  db.seed('journal_entries', [
    ...(Object.keys(MEMBERS) as Role[]).map((role) => ({ id: `journal-${role}`, family_id: FAMILY, member_id: MEMBERS[role], is_private: true, title: `JOURNAL_OF_${role.toUpperCase()}` })),
    { id: 'journal-other', family_id: OTHER, member_id: 'mem-other', is_private: true, title: 'JOURNAL_OF_ANOTHER_FAMILY' },
  ]);
  // Health: the teen's and the parent's, and a schedule under each medication.
  db.seed('medical_profiles', [
    { id: 'mp-teen', family_id: FAMILY, member_id: MEMBERS.teen, conditions: 'CONDITION_OF_TEEN' },
    { id: 'mp-parent', family_id: FAMILY, member_id: MEMBERS.parent, conditions: 'CONDITION_OF_PARENT' },
  ]);
  db.seed('medications', [
    { id: 'med-teen', family_id: FAMILY, member_id: MEMBERS.teen, name: 'MEDICATION_OF_TEEN' },
    { id: 'med-parent', family_id: FAMILY, member_id: MEMBERS.parent, name: 'MEDICATION_OF_PARENT' },
  ]);
  db.seed('medication_schedules', [
    { id: 'sched-teen', family_id: FAMILY, medication_id: 'med-teen', time_of_day: 'SCHEDULE_OF_TEEN' },
    { id: 'sched-parent', family_id: FAMILY, medication_id: 'med-parent', time_of_day: 'SCHEDULE_OF_PARENT' },
  ]);
  // A shared module, a manager-only one and a location ping.
  db.seed('chores', [{ id: 'chore-1', family_id: FAMILY, title: 'CHORE_EVERYONE_SEES' }]);
  db.seed('bills', [{ id: 'bill-1', family_id: FAMILY, name: 'BILL_FOR_MANAGERS' }]);
  db.seed('member_locations', [{ id: 'loc-teen', family_id: FAMILY, member_id: MEMBERS.teen, place_name: 'LOCATION_OF_TEEN' }]);
  // Secrets, in their own tables and tucked into ordinary ones.
  db.seed('family_credentials', [{ id: 'cred-1', family_id: FAMILY, label: 'Router', username: 'admin', secret: 'VAULT_PASSWORD_VALUE' }]);
  db.seed('child_logins', [{ id: 'kid-1', family_id: FAMILY, member_id: MEMBERS.child, user_id: 'user-child', username: 'KID_LOGIN_NAME' }]);
  db.seed('sync_tokens', [{ id: 'tok-1', family_id: FAMILY, account_id: 'acc-1', user_id: 'user-parent', access_token_enc: 'SYNC_ACCESS_TOKEN', refresh_token_enc: 'SYNC_REFRESH_TOKEN' }]);
  db.seed('invites', [{ id: 'inv-1', family_id: FAMILY, email: 'someone@example.invalid', token: 'INVITE_TOKEN_VALUE' }]);
  db.seed('family_app_installs', [{ id: 'app-1', family_id: FAMILY, app_id: 'weather', config: { api_key: 'NESTED_API_KEY', nested: { access_token: 'NESTED_ACCESS_TOKEN', units: 'KEPT_SETTING' } } }]);
  db.seed('sync_calendars', [{ id: 'cal-1', family_id: FAMILY, name: 'Shared calendar', feed_token: 'CALENDAR_FEED_TOKEN', sync_token: 'CALENDAR_SYNC_TOKEN' }]);
  db.seed('calendar_feeds', [{ id: 'feed-1', family_id: FAMILY, name: 'School feed', url: 'https://calendar.example.invalid/private/FEED_SECRET_PATH/basic.ics' }]);
  db.seed('gift_links', [{ id: 'gift-1', family_id: FAMILY, child_wallet_id: 'wallet-teen', token: 'GIFT_LINK_TOKEN' }]);
  db.seed('child_wallets', [{ id: 'wallet-teen', family_id: FAMILY, member_id: MEMBERS.teen }]);
  db.seed('family_photos', [{ id: 'photo-1', family_id: FAMILY, storage_path: 'p/1.jpg', url: 'https://files.example.invalid/p/1.jpg?token=SIGNED_LINK_TOKEN', caption: 'PHOTO_CAPTION' }]);
  db.seed('household_info', [
    { id: 'info-1', family_id: FAMILY, label: 'Alarm', value: 'ALARM_CODE_VALUE', is_sensitive: true },
    { id: 'info-2', family_id: FAMILY, label: 'Bin day', value: 'BIN_DAY_VALUE', is_sensitive: false },
  ]);
  return db;
}

const scopeFor = (db: InMemorySupabase, role: Role): ServiceScope => ({
  db: db as unknown as ServiceScope['db'], familyId: FAMILY, userId: `user-${role}`, memberId: MEMBERS[role],
  role, actorKind: 'member', tz: 'UTC', now: NOW,
});

async function exportFor(role: Role, db = household()) {
  const built = await buildFamilyExport(scopeFor(db, role));
  expect(built.ok, built.ok ? '' : JSON.stringify(built.failed)).toBe(true);
  if (!built.ok) throw new Error('export failed');
  const raw = await new Response(serializeExport(built.data)).text();
  return { file: built.data, raw, db };
}
const tableRows = (file: { sections: { key: string; data: unknown }[] }, area: string, table: string): Row[] =>
  ((file.sections.find((s) => s.key === area)?.data as { tables: Record<string, { rows: Row[] }> } | undefined)?.tables[table]?.rows) ?? [];

describe('every listed area is in the file', () => {
  it('a parent\'s file holds every section, in catalogue order, and withholds nothing', async () => {
    const { file, raw } = await exportFor('parent');
    expect(file.sections.map((s) => s.key)).toEqual(EXPORT_SECTIONS.map((s) => s.key));
    expect(file.withheld).toEqual([]);
    expect(JSON.parse(raw).sections.map((s: { key: string }) => s.key)).toEqual(EXPORT_SECTIONS.map((s) => s.key));
  });

  it('a teen\'s file holds every area except the parents-and-adults ones, and names those as withheld', async () => {
    const { file } = await exportFor('teen');
    const managerOnly = EXPORT_SECTIONS.filter((s) => s.managerOnly).map((s) => s.key);
    expect(file.withheld).toEqual(managerOnly);
    expect(file.sections.map((s) => s.key)).toEqual(EXPORT_SECTIONS.filter((s) => !s.managerOnly).map((s) => s.key));
    for (const key of ['money', 'insurance', 'emergency', 'inbox']) expect(file.withheld).toContain(key);
  });

  it('the README lists every section, says whose rows each holds, and lists every left-out group with its reason', async () => {
    const { file } = await exportFor('teen');
    expect(file.version).toBe(2);
    expect(file.readme.title).toBe('About this file');
    expect(file.readme.about).toHaveLength(README_ABOUT_KEYS.length);
    expect(file.readme.included.map((i) => i.section).sort()).toEqual(EXPORT_SECTIONS.map((s) => s.key).sort());
    const holds = Object.fromEntries(file.readme.included.map((i) => [i.section, i.holds]));
    expect(holds.journal).toBe('Only your own records');
    expect(holds.chores).toBe('What you can open in the app');
    expect(holds.money).toMatch(/^Not in your file/);
    expect(file.readme.leftOut.map((g) => g.group)).toEqual([...EXPORT_LEFT_OUT_GROUPS]);
    for (const group of file.readme.leftOut) expect(group.why.length, group.group).toBeGreaterThan(40);
    expect(file.notIncluded).toEqual([...EXPORT_NOT_INCLUDED]);
  });

  it('the README is written in the language it is handed', async () => {
    const built = await buildFamilyExport(scopeFor(household(), 'parent'), { t: (key) => `de:${key}` });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.data.readme.title).toBe('de:exportReadme.title');
    expect(built.data.readme.leftOut[0].why).toBe(`de:exportReadme.leftOutWhy.${EXPORT_LEFT_OUT_GROUPS[0]}`);
  });
});

describe('private journals stay private', () => {
  it.each(['parent', 'adult', 'teen', 'child', 'guest'] as Role[])('a %s\'s file holds their own journal entry and nobody else\'s', async (role) => {
    const { file, raw } = await exportFor(role);
    expect(tableRows(file, 'journal', 'journal_entries').map((r) => r.id)).toEqual([`journal-${role}`]);
    for (const other of Object.keys(MEMBERS).filter((r) => r !== role)) expect(raw).not.toContain(`JOURNAL_OF_${other.toUpperCase()}`);
    expect(raw).not.toContain('JOURNAL_OF_ANOTHER_FAMILY');
  });
});

describe('health and the other private areas follow the app\'s own rule', () => {
  it.each(['parent', 'adult'] as Role[])('a %s receives the whole family\'s health records, schedules included', async (role) => {
    const { raw } = await exportFor(role);
    for (const marker of ['CONDITION_OF_TEEN', 'CONDITION_OF_PARENT', 'MEDICATION_OF_TEEN', 'MEDICATION_OF_PARENT', 'SCHEDULE_OF_TEEN', 'SCHEDULE_OF_PARENT', 'LOCATION_OF_TEEN']) {
      expect(raw, marker).toContain(marker);
    }
  });

  it('a teen receives their own health records and schedules, and nobody else\'s', async () => {
    const { raw } = await exportFor('teen');
    for (const marker of ['CONDITION_OF_TEEN', 'MEDICATION_OF_TEEN', 'SCHEDULE_OF_TEEN', 'LOCATION_OF_TEEN']) expect(raw, marker).toContain(marker);
    for (const marker of ['CONDITION_OF_PARENT', 'MEDICATION_OF_PARENT', 'SCHEDULE_OF_PARENT']) expect(raw, marker).not.toContain(marker);
  });

  it('a child receives none of a sibling\'s health or location rows', async () => {
    const { raw } = await exportFor('child');
    for (const marker of ['CONDITION_OF_TEEN', 'MEDICATION_OF_TEEN', 'SCHEDULE_OF_TEEN', 'LOCATION_OF_TEEN', 'CONDITION_OF_PARENT']) expect(raw, marker).not.toContain(marker);
  });

  it('a guest never receives a table the guest rule withholds, and the file says so', async () => {
    const { file, db } = await exportFor('guest');
    const read = new Set(db.log.map((entry) => entry.table));
    for (const table of GUEST_WITHHELD_TABLES) expect(read.has(table), table).toBe(false);
    const health = file.sections.find((s) => s.key === 'health')!.data as { tables: Record<string, { status: string }> };
    expect(health.tables.medications.status).toBe('withheld');
  });

  it('a shared module reaches every role, and a manager-only one only parents and adults', async () => {
    for (const role of ['parent', 'teen', 'child', 'guest'] as Role[]) {
      const { raw } = await exportFor(role);
      expect(raw, role).toContain('CHORE_EVERYONE_SEES');
      if (role === 'parent') expect(raw).toContain('BILL_FOR_MANAGERS');
      else expect(raw, role).not.toContain('BILL_FOR_MANAGERS');
    }
  });

  it('a helper pass reaches a parent or adult without its link or the family\'s code word, and nobody else at all', async () => {
    const withPass = () => {
      const db = household();
      db.seed('helper_passes', [{ id: 'pass-1', family_id: FAMILY, template: 'babysitter', helper_name: 'HELPER_ON_THE_PASS', token_hash: 'HELPER_LINK_HASH', code_word: 'FAMILY_CODE_WORD' }]);
      db.seed('helper_pass_questions', [{ id: 'ask-1', family_id: FAMILY, pass_id: 'pass-1', question: 'QUESTION_FROM_THE_HELPER' }]);
      return db;
    };
    for (const role of ['parent', 'adult'] as Role[]) {
      const { raw } = await exportFor(role, withPass());
      for (const kept of ['HELPER_ON_THE_PASS', 'QUESTION_FROM_THE_HELPER']) expect(raw, `${role} ${kept}`).toContain(kept);
      for (const held of ['HELPER_LINK_HASH', 'FAMILY_CODE_WORD']) expect(raw, `${role} ${held}`).not.toContain(held);
    }
    for (const role of ['teen', 'child', 'guest'] as Role[]) {
      const { raw, db } = await exportFor(role, withPass());
      for (const held of ['HELPER_ON_THE_PASS', 'QUESTION_FROM_THE_HELPER', 'FAMILY_CODE_WORD']) expect(raw, `${role} ${held}`).not.toContain(held);
      expect(db.log.some((entry) => entry.table.startsWith('helper_pass')), role).toBe(false);
    }
  });

  it('a member\'s switch for their own bot in the family chat goes to that member only, and what the bots did goes with the chat', async () => {
    const withBots = () => {
      const db = household();
      db.seed('family_chat_bot_settings', [
        { id: 'switch-teen', family_id: FAMILY, member_id: MEMBERS.teen, conversation_id: null, mode: 'muted' },
        { id: 'switch-parent', family_id: FAMILY, member_id: MEMBERS.parent, conversation_id: null, mode: 'off' },
      ]);
      db.seed('family_chat_bot_actions', [{ id: 'act-1', family_id: FAMILY, conversation_id: 'conv-1', member_id: MEMBERS.parent, kind: 'reminder', status: 'done', summary: 'BOT_ACTION_IN_THE_CHAT' }]);
      return db;
    };
    for (const role of ['parent', 'teen'] as Role[]) {
      const { file } = await exportFor(role, withBots());
      expect(tableRows(file, 'assistant', 'family_chat_bot_settings').map((r) => r.id), role).toEqual([`switch-${role}`]);
      expect(tableRows(file, 'messages', 'family_chat_bot_actions').map((r) => r.summary), role).toEqual(['BOT_ACTION_IN_THE_CHAT']);
    }
  });
});

describe('no secret leaves Bubaly', () => {
  const SECRETS = [
    'VAULT_PASSWORD_VALUE', 'KID_LOGIN_NAME', 'SYNC_ACCESS_TOKEN', 'SYNC_REFRESH_TOKEN', 'INVITE_TOKEN_VALUE',
    'NESTED_API_KEY', 'NESTED_ACCESS_TOKEN', 'CALENDAR_FEED_TOKEN', 'CALENDAR_SYNC_TOKEN', 'FEED_SECRET_PATH',
    'GIFT_LINK_TOKEN', 'SIGNED_LINK_TOKEN', 'ALARM_CODE_VALUE',
  ];

  it.each(['parent', 'teen'] as Role[])('a %s\'s file carries no token, password, key or alarm code, nested or not', async (role) => {
    const { raw } = await exportFor(role);
    for (const secret of SECRETS) expect(raw, secret).not.toContain(secret);
  });

  it('the rows around the secrets are still there: the setting, the photo, the bin day, the gift link', async () => {
    const { raw, file } = await exportFor('parent');
    for (const kept of ['KEPT_SETTING', 'PHOTO_CAPTION', 'BIN_DAY_VALUE', 'gift-1', 'School feed']) expect(raw, kept).toContain(kept);
    const alarm = tableRows(file, 'home', 'household_info').find((r) => r.id === 'info-1');
    expect(alarm).toMatchObject({ label: 'Alarm', value: null });
  });

  it('the tables that only hold secrets are never even read', async () => {
    const { db } = await exportFor('parent');
    const read = new Set(db.log.map((entry) => entry.table));
    for (const table of EXPORT_LEFT_OUT.secrets) expect(read.has(table), table).toBe(false);
  });

  it('another family\'s rows never reach the file', async () => {
    const db = household();
    db.seed('chores', [{ id: 'chore-other', family_id: OTHER, title: 'CHORE_OF_ANOTHER_FAMILY' }]);
    const { raw } = await exportFor('parent', db);
    expect(raw).not.toContain('CHORE_OF_ANOTHER_FAMILY');
  });
});

describe('the file stays honest about size and about what the deployment has', () => {
  it('a table bigger than the cap is cut at the cap and says how many rows it holds in total', async () => {
    const db = household();
    db.seed('pets', Array.from({ length: AREA_TABLE_ROW_CAP + 25 }, (_, i) => ({ id: `pet-${String(i).padStart(5, '0')}`, family_id: FAMILY, name: 'Pet' })));
    const { file } = await exportFor('parent', db);
    const pets = file.sections.find((s) => s.key === 'pets')!;
    const table = (pets.data as { tables: Record<string, { rows: Row[]; total: number; truncated: boolean }> }).tables.pets;
    expect(table.rows).toHaveLength(AREA_TABLE_ROW_CAP);
    expect(table.total).toBe(AREA_TABLE_ROW_CAP + 25);
    expect(table.truncated).toBe(true);
    expect(pets.truncated).toBe(true);
  });

  it('a table this deployment does not have yet is written down as not set up, and the download still works', async () => {
    const db = household();
    const realFrom = db.from.bind(db);
    (db as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      if (t !== 'pet_care_records') return realFrom(t);
      const missing = { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.pet_care_records' in the schema cache" }, count: null };
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'in', 'order', 'range']) chain[method] = () => chain;
      chain.then = (resolve: (v: unknown) => unknown) => resolve(missing);
      return chain;
    };
    const { file } = await exportFor('parent', db);
    const pets = file.sections.find((s) => s.key === 'pets')!.data as { tables: Record<string, { status: string }> };
    expect(pets.tables.pet_care_records.status).toBe('notSetUp');
  });

  it('any other read error fails the export instead of writing an empty part', async () => {
    const db = household();
    const realFrom = db.from.bind(db);
    (db as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      if (t !== 'pets') return realFrom(t);
      const broken = { data: null, error: { code: 'XX000', message: 'synthetic failure' }, count: null };
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'in', 'order', 'range']) chain[method] = () => chain;
      chain.then = (resolve: (v: unknown) => unknown) => resolve(broken);
      return chain;
    };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const built = await buildFamilyExport(scopeFor(db, 'parent'));
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.failed.map((f) => f.key)).toEqual(['pets']);
  });
});
