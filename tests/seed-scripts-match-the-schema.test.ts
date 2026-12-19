import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertSeedUrl } from '../scripts/seed-client.mjs';

// The seed scripts are run by hand, so nothing else notices when one writes a
// value the database rejects. These checks read the enum definitions from the
// migrations and the values from the scripts.
const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), 'utf8');

function enumValues(type: string): Set<string> {
  const values = new Set<string>();
  const migrationsDir = 'supabase/migrations';
  const sources = [read(`${migrationsDir}/0001_extensions_enums.sql`), read(`${migrationsDir}/0103_enum_backfill.sql`)];
  for (const sql of sources) {
    const created = new RegExp(`type\\s+public\\.${type}\\s+as\\s+enum\\s*\\(([^)]*)\\)`, 'gi');
    for (const match of sql.matchAll(created)) {
      for (const value of match[1].matchAll(/'([^']+)'/g)) values.add(value[1]);
    }
    const added = new RegExp(`alter\\s+type\\s+public\\.${type}\\s+add\\s+value\\s+(?:if\\s+not\\s+exists\\s+)?'([^']+)'`, 'gi');
    for (const match of sql.matchAll(added)) values.add(match[1]);
  }
  return values;
}

describe('seed scripts write only values the schema accepts', () => {
  it('seed-cal uses event_category values only', () => {
    const allowed = enumValues('event_category');
    expect(allowed.size).toBeGreaterThan(0);
    const source = read('scripts/seed-cal.mjs');
    const used = new Set<string>();
    for (const m of source.matchAll(/cat:\s*'([^']+)'/g)) used.add(m[1]);
    const list = source.match(/const CAT = \[([^\]]*)\]/);
    expect(list).not.toBeNull();
    for (const m of list![1].matchAll(/'([^']+)'/g)) used.add(m[1]);
    expect(used.size).toBeGreaterThan(0);
    expect([...used].filter((value) => !allowed.has(value))).toEqual([]);
  });

  it('seed-notifs uses notification_type values only', () => {
    const allowed = enumValues('notification_type');
    expect(allowed.size).toBeGreaterThan(0);
    const used = [...read('scripts/seed-notifs.mjs').matchAll(/type:\s*'([^']+)'/g)].map((m) => m[1]);
    expect(used.length).toBe(20);
    expect(used.filter((value) => !allowed.has(value))).toEqual([]);
  });

  it('seed-core-platform declares every member id it uses', () => {
    const source = read('scripts/seed-core-platform.mjs');
    const used = new Set([...source.matchAll(/\b([A-Z][A-Z_]*_MID)\b/g)].map((m) => m[1]));
    expect(used.size).toBeGreaterThan(0);
    const undeclared = [...used].filter((name) => !new RegExp(`const\\s+${name}\\s*=`).test(source));
    expect(undeclared).toEqual([]);
  });
});

describe('seed client sends the service key only where it should', () => {
  it('accepts https anywhere and http only on loopback', () => {
    expect(() => assertSeedUrl('https://abc.supabase.co', 'staging')).not.toThrow();
    expect(() => assertSeedUrl('http://127.0.0.1:54321', 'local')).not.toThrow();
    expect(() => assertSeedUrl('http://localhost:54321', 'test')).not.toThrow();
    expect(() => assertSeedUrl('http://abc.supabase.co', 'staging')).toThrow(/https or to a loopback/);
    expect(() => assertSeedUrl('not a url', 'local')).toThrow(/not a valid URL/);
  });

  it('refuses SEED_ENVIRONMENT=local when the host is not this machine', () => {
    expect(() => assertSeedUrl('https://abc.supabase.co', 'local')).toThrow(/not this machine/);
    expect(() => assertSeedUrl('https://abc.supabase.co', 'LOCAL')).toThrow(/not this machine/);
  });
});

describe('seed data holds no credential-shaped values', () => {
  // Seed rows end up in demo households and screenshots. A password or
  // door code written into one reads as a real secret whatever its origin.
  it('no seed note stores a password, PIN or door code', () => {
    const source = read('scripts/seed.mjs');
    expect(source).not.toMatch(/Hughen(Home|NAS)\d{4}/);
    expect(source).not.toMatch(/(Alarm|Garage):\s*\d{4}/);
  });
});
