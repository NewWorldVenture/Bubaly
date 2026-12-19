import { describe, expect, it } from 'vitest';
import { writeWasRefused } from '@/lib/supabase/write-outcome';

/**
 * `writeWasRefused` decides whether a failed write certainly did not happen.
 * Four modules (inventory, medical records, closet, reminders) ask it before
 * they undo the rest of a change or delete what the write would have pointed
 * at, so a wrong "yes" deletes a photo or takes back a wear that is actually
 * saved. It had no test of its own.
 *
 * The rule: the database answered and refused only when the error carries a
 * code PostgREST sends, a Postgres SQLSTATE or one of its own `PGRST…` codes.
 * A dropped connection or a gateway timeout comes back from supabase-js with
 * `code: ''` or no code at all, and the statement may have committed.
 */
describe('a refused write is told apart from a lost reply', () => {
  it('a SQLSTATE the database raised means the write did not happen', () => {
    expect(writeWasRefused({ code: '23503', message: 'insert or update violates foreign key constraint' })).toBe(true);
    expect(writeWasRefused({ code: '42501', message: 'new row violates row-level security policy' })).toBe(true);
    expect(writeWasRefused({ code: '23505', message: 'duplicate key value violates unique constraint' })).toBe(true);
  });

  it("a PostgREST code of its own counts as an answer too", () => {
    expect(writeWasRefused({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' })).toBe(true);
    expect(writeWasRefused({ code: 'PGRST204', message: 'Could not find the column in the schema cache' })).toBe(true);
  });

  it('the empty code supabase-js gives a lost connection is not a refusal', () => {
    // What supabase-js resolves when fetch itself throws: the request may
    // have reached the database and committed; only the reply was lost.
    expect(writeWasRefused({ message: 'TypeError: fetch failed', details: '', hint: '', code: '' })).toBe(false);
    expect(writeWasRefused({ code: '   ', message: 'gateway timeout' })).toBe(false);
  });

  it('an error with no code at all is not a refusal', () => {
    expect(writeWasRefused({ message: 'upstream request timeout' })).toBe(false);
    expect(writeWasRefused(new Error('socket hang up'))).toBe(false);
  });

  it('a code that is not text is not trusted as an answer', () => {
    // An HTTP status or a parsed number is not something PostgREST puts in
    // `code`, so it says nothing about whether the statement ran.
    expect(writeWasRefused({ code: 504, message: 'Gateway Timeout' })).toBe(false);
    expect(writeWasRefused({ code: null, message: 'no code' })).toBe(false);
  });

  it('no error, or something that is not an error object, is not a refusal', () => {
    expect(writeWasRefused(null)).toBe(false);
    expect(writeWasRefused(undefined)).toBe(false);
    expect(writeWasRefused('23503')).toBe(false);
    expect(writeWasRefused(42501)).toBe(false);
  });
});
