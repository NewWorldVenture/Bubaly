// Fixture answers for the Supabase REST calls a screen makes. The bundled
// Supabase client talks to /__supabase on the preview origin (harness/env.ts),
// so a screen stubs a table like this:
//
//   api: {
//     ...supabaseTable('calendar_events', [{ id: 'e1', title: 'Soccer', ... }]),
//     ...supabaseEmpty(),            // every other table answers no rows
//   }
//
// Filters in the query string are not applied: the rows you give are the rows
// the screen gets. `.single()` / `.maybeSingle()` get the first row.
import type { FixtureHandler, FixtureRequest, FixtureResponse } from '../define-screen';

function answer(rows: unknown[], request: FixtureRequest): FixtureResponse {
  const headers = { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' };
  const wantsObject = (request.headers.get('accept') ?? '').includes('vnd.pgrst.object');
  if (wantsObject) return rows.length ? { json: rows[0], headers } : { status: 406, json: { code: 'PGRST116', message: 'No rows' }, headers };
  return { json: rows, headers };
}

/** GET/HEAD for one table answer `rows`; writes answer the rows they sent. */
export function supabaseTable(table: string, rows: unknown[]): Record<string, FixtureHandler> {
  return {
    [`/__supabase/rest/v1/${table}`]: (request) => (request.method === 'GET' || request.method === 'HEAD'
      ? answer(rows, request)
      : { status: 201, json: Array.isArray(request.body) ? request.body : [request.body] }),
  };
}

/** An RPC (`supabase.rpc(name)`) answers `result`. */
export function supabaseRpc(name: string, result: unknown): Record<string, FixtureHandler> {
  return { [`POST /__supabase/rest/v1/rpc/${name}`]: { json: result } };
}

/** Every table and RPC not stubbed above answers no rows (a brand-new family). */
export function supabaseEmpty(): Record<string, FixtureHandler> {
  return {
    '/__supabase/rest/v1/*': (request) => answer([], request),
    '/__supabase/auth/v1/*': { status: 401, json: { message: 'Preview: no session' } },
  };
}
