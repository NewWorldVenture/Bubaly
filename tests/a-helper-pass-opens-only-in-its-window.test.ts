import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, withFaults } from './helpers/in-memory-supabase';

/**
 * A HELPER PASS OPENS ONLY IN ITS WINDOW.
 *
 * findUsablePass is the one gate every public helper read and write goes
 * through. It must answer each state of a pass from the row and the clock
 * alone, look the link up by its hash (never the token itself), refuse a
 * family whose account is locked, and call a failed read "try again" rather
 * than "this link is dead".
 */

const mocks = vi.hoisted(() => ({ familyLockedCode: vi.fn() }));
vi.mock('@/lib/server/account-standing', () => ({ familyLockedCode: mocks.familyLockedCode }));

import { findUsablePass } from '@/lib/helpers/server';
import { hashPassToken, newPassToken } from '@/lib/helpers/token';

const FAMILY = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-18T18:00:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();

type Db = Parameters<typeof findUsablePass>[0];

function passRow(hash: string, over: Record<string, unknown> = {}) {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    family_id: FAMILY,
    template: 'babysitter',
    helper_name: 'Maya',
    covered_member_ids: [],
    sections: ['emergency'],
    starts_at: at(-30),
    ends_at: at(240),
    token_hash: hash,
    code_word: null,
    parent_note: null,
    revoked_at: null,
    ended_by_helper_at: null,
    last_opened_at: null,
    ...over,
  };
}

function dbWith(rowOver: Record<string, unknown> = {}) {
  const { token, hash } = newPassToken();
  const db = createInMemorySupabase();
  db.seed('helper_passes', [passRow(hash, rowOver)]);
  return { token, db };
}

beforeEach(() => {
  mocks.familyLockedCode.mockReset();
  mocks.familyLockedCode.mockResolvedValue(null);
});

describe('a helper pass opens only in its window', () => {
  it('opens an active pass, found by the hash of its token', async () => {
    const { token, db } = dbWith();
    const found = await findUsablePass(db as unknown as Db, token, NOW);
    expect('pass' in found && found.pass.helper_name).toBe('Maya');
    // The stored column is the hash; the token itself never appears in it.
    expect(db.table('helper_passes')[0].token_hash).toBe(hashPassToken(token));
    expect(db.table('helper_passes')[0].token_hash).not.toBe(token);
  });

  it('opens up to an hour early so a sitter can read up, and not before', async () => {
    const early = dbWith({ starts_at: at(45), ends_at: at(300) });
    expect('pass' in await findUsablePass(early.db as unknown as Db, early.token, NOW)).toBe(true);

    const tooEarly = dbWith({ starts_at: at(90), ends_at: at(300) });
    const found = await findUsablePass(tooEarly.db as unknown as Db, tooEarly.token, NOW);
    expect(found).toEqual({ error: 'scheduled', startsAt: at(90) });
  });

  it('refuses a pass whose time is up', async () => {
    const { token, db } = dbWith({ starts_at: at(-300), ends_at: at(-1) });
    expect(await findUsablePass(db as unknown as Db, token, NOW)).toEqual({ error: 'ended' });
  });

  it('refuses a pass the helper ended themselves', async () => {
    const { token, db } = dbWith({ ended_by_helper_at: at(-5) });
    expect(await findUsablePass(db as unknown as Db, token, NOW)).toEqual({ error: 'ended' });
  });

  it('refuses a pass a parent switched off, even inside its window', async () => {
    const { token, db } = dbWith({ revoked_at: at(-5) });
    expect(await findUsablePass(db as unknown as Db, token, NOW)).toEqual({ error: 'revoked' });
  });

  it('refuses a pass from a family whose account is locked', async () => {
    mocks.familyLockedCode.mockResolvedValue('family_closed');
    const { token, db } = dbWith();
    expect(await findUsablePass(db as unknown as Db, token, NOW)).toEqual({ error: 'locked' });
    expect(mocks.familyLockedCode).toHaveBeenCalledWith(db, FAMILY);
  });

  it('answers not_found for a well-formed token that matches no pass', async () => {
    const { db } = dbWith();
    const other = newPassToken().token;
    expect(await findUsablePass(db as unknown as Db, other, NOW)).toEqual({ error: 'not_found' });
  });

  it('answers not_found for a malformed token without reading anything', async () => {
    const { db } = dbWith();
    for (const bad of ['', 'short', 'x'.repeat(44), `${'a'.repeat(42)}!`, null, 42, undefined]) {
      expect(await findUsablePass(db as unknown as Db, bad, NOW)).toEqual({ error: 'not_found' });
    }
    expect(db.log).toEqual([]);
    expect(mocks.familyLockedCode).not.toHaveBeenCalled();
  });

  it('calls a failed read unavailable, not a dead link', async () => {
    const { token, db } = dbWith();
    const faulty = withFaults(db, (table) => (table === 'helper_passes' ? { message: 'timeout' } : null));
    expect(await findUsablePass(faulty as unknown as Db, token, NOW)).toEqual({ error: 'unavailable' });

    mocks.familyLockedCode.mockRejectedValue(new Error('standing read failed'));
    expect(await findUsablePass(db as unknown as Db, token, NOW)).toEqual({ error: 'unavailable' });
  });
});
