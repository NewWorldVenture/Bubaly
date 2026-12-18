import { describe, expect, it } from 'vitest';
import { auditSupabaseSchema } from '../scripts/audit-supabase-schema.mjs';

// The audit sends the service key on every request. Plain http is for the
// isolated CI stack on this machine; anywhere else it would be cleartext.
const ok = async () => new Response(null, { status: 200 });

describe('the schema audit sends its key over plain http only to this machine', () => {
  it.each(['http://example.supabase.co', 'http://10.0.0.5:54321', 'http://kong:8000'])('refuses %s before any request', async (url) => {
    let calls = 0;
    await expect(auditSupabaseSchema({ url, key: 'k', fetchImpl: async () => { calls += 1; return ok(); }, checks: [['families', '0001']] }))
      .rejects.toThrow(/HTTPS/);
    expect(calls).toBe(0);
  });

  it.each(['http://127.0.0.1:54321', 'http://localhost:54321', 'http://[::1]:54321', 'https://example.supabase.co'])('accepts %s', async (url) => {
    let calls = 0;
    await auditSupabaseSchema({ url, key: 'k', fetchImpl: async () => { calls += 1; return ok(); }, checks: [['families', '0001']] });
    expect(calls).toBe(1);
  });
});
