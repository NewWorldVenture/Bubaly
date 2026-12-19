import { describe, expect, it } from 'vitest';
import { MADE_BUMP_ATTEMPTS, markRecipeMade, type TimesMadeStore } from '@/lib/recipes/times-made';

/**
 * "Made it today" on a recipe used to write `(snapshot.times_made ?? 0) + 1`,
 * so a second tap in the same modal, or two members marking one recipe, wrote
 * the same number and lost a cook. `markRecipeMade` is now a compare-and-swap
 * on the live count (the closet wear count's pattern) and had no test.
 *
 * The store behaves like PostgREST: a filtered UPDATE whose `times_made = expected`
 * no longer matches answers `[]`, not an error.
 */
type Opts = {
  /** Runs once, after our read and before our write: another member's cook lands. */
  interleave?: (state: { count: number }) => void;
  /** Another writer beats every write. */
  alwaysBeaten?: boolean;
  readError?: unknown;
  writeError?: unknown;
  missing?: boolean;
};

function store(initial: number, opts: Opts = {}) {
  const state = { count: initial, reads: 0, writes: 0, writesSeen: [] as { expected: number; next: number; madeAt: string }[] };
  let interleaved = false;
  const s: TimesMadeStore = {
    async readTimesMade() {
      state.reads++;
      if (opts.readError) return { data: null, error: opts.readError };
      if (opts.missing) return { data: null, error: null };
      return { data: { times_made: state.count }, error: null };
    },
    async writeTimesMade(_id, expected, next, madeAt) {
      if (opts.interleave && !interleaved) { interleaved = true; opts.interleave(state); }
      if (opts.alwaysBeaten) state.count += 1;
      state.writes++;
      state.writesSeen.push({ expected, next, madeAt });
      if (opts.writeError) return { data: null, error: opts.writeError };
      if (state.count !== expected) return { data: [], error: null };
      state.count = next;
      return { data: [{ id: 'recipe-1' }], error: null };
    },
  };
  return { s, state };
}

const MADE_AT = '2026-12-19T18:30:00.000Z';

describe('made it today adds exactly one cook', () => {
  it('an uncontended tap is one read and one write of +1', async () => {
    const { s, state } = store(4);
    expect(await markRecipeMade(s, 'recipe-1', MADE_AT)).toEqual({ data: { timesMade: 5 }, error: null });
    expect(state).toMatchObject({ count: 5, reads: 1, writes: 1 });
    expect(state.writesSeen).toEqual([{ expected: 4, next: 5, madeAt: MADE_AT }]);
  });

  it('two members marking the same recipe both count', async () => {
    // The other member's cook lands between our read (4) and our write.
    const { s, state } = store(4, { interleave: (st) => { st.count += 1; } });
    const result = await markRecipeMade(s, 'recipe-1', MADE_AT);
    // The snapshot write would leave 5: one cook lost. Both are here.
    expect(result).toEqual({ data: { timesMade: 6 }, error: null });
    expect(state.count).toBe(6);
    expect(state.reads).toBe(2);
    // The losing write was conditioned on the count it read, so it changed nothing.
    expect(state.writesSeen.map((w) => w.expected)).toEqual([4, 5]);
  });

  it('a second tap in the same modal adds a second cook, not the same number again', async () => {
    const { s, state } = store(2);
    await markRecipeMade(s, 'recipe-1', MADE_AT);
    const again = await markRecipeMade(s, 'recipe-1', MADE_AT);
    expect(again).toEqual({ data: { timesMade: 4 }, error: null });
    expect(state.count).toBe(4);
  });

  it('a recipe never made before counts its first cook', async () => {
    // family_recipes.times_made is `not null default 0` (0014).
    const { s, state } = store(0);
    expect(await markRecipeMade(s, 'recipe-1', MADE_AT)).toEqual({ data: { timesMade: 1 }, error: null });
    expect(state.writesSeen[0]).toMatchObject({ expected: 0, next: 1 });
  });

  it('a failed read writes nothing and hands back the error', async () => {
    const readError = { code: '', message: 'fetch failed' };
    const { s, state } = store(3, { readError });
    expect(await markRecipeMade(s, 'recipe-1', MADE_AT)).toEqual({ data: null, error: readError, reason: 'error' });
    expect(state.writes).toBe(0);
    expect(state.count).toBe(3);
  });

  it('a refused write hands back the error and does not retry', async () => {
    const writeError = { code: '42501', message: 'new row violates row-level security policy' };
    const { s, state } = store(3, { writeError });
    expect(await markRecipeMade(s, 'recipe-1', MADE_AT)).toEqual({ data: null, error: writeError, reason: 'error' });
    expect(state.writes).toBe(1);
    expect(state.reads).toBe(1);
  });

  it('a recipe that is gone, or not this member\'s to see, is not reported as made', async () => {
    const { s, state } = store(3, { missing: true });
    expect(await markRecipeMade(s, 'recipe-1', MADE_AT)).toEqual({ data: null, error: null, reason: 'missing' });
    expect(state.writes).toBe(0);
  });

  it('gives up after a bounded number of lost races and says so, without overwriting', async () => {
    const { s, state } = store(7, { alwaysBeaten: true });
    expect(await markRecipeMade(s, 'recipe-1', MADE_AT)).toEqual({ data: null, error: null, reason: 'contended' });
    expect(state.reads).toBe(MADE_BUMP_ATTEMPTS);
    expect(state.writes).toBe(MADE_BUMP_ATTEMPTS);
    // Only the other writers' cooks landed; ours never overwrote one.
    expect(state.count).toBe(7 + MADE_BUMP_ATTEMPTS);
  });
});
