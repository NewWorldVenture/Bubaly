import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createClient } from '@supabase/supabase-js';
import { requireLocalOrigin } from './durable-session';

/** Secrets remain in an untracked local fixture file, never reports or browser. */
export function runtimeFixture() {
  const file = process.env.BUBALY_INTEGRATION_FIXTURE;
  if (!file) throw new Error('BUBALY_INTEGRATION_FIXTURE must identify a disposable private fixture');
  const config = JSON.parse(readFileSync(file, 'utf8'));
  if (!config.state?.includes('/.runtime/e2e') || !config.runtimeAdminUrl?.includes('bubaly_acceptance_runtime')) throw new Error('Not the disposable acceptance fixture');
  const { Client } = createRequire(config.botRoot + '/packages/db/package.json')('pg');
  async function sql(major: 15 | 18, statement: string, values: unknown[] = []) {
    const connectionString = major === 18 ? config.runtimeAdminUrl : config.runtimeAdminUrl
      .replace(/fixture_admin18:[^@]+@/, `fixture_admin15:${config.admin15}@`)
      .replace(':15418/', ':15415/').replace('bubaly_acceptance_runtime', 'bubaly_acceptance_app').replaceAll('s18', 's15');
    const db = new Client({ connectionString });
    await db.connect();
    try { return (await db.query(statement, values)).rows; } finally { await db.end(); }
  }
  async function control(path: string, body = {}) {
    const response = await fetch('http://127.0.0.1:15470/' + path, { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-fixture-secret': config.controlSecret }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error('Private fixture control failed: ' + response.status);
    return response.json();
  }
  const admin = createClient(requireLocalOrigin(config.appEnv.NEXT_PUBLIC_SUPABASE_URL), config.serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: (input, init) => fetch(input, { ...init, redirect: 'error' }) },
  });
  return { sql, control, admin };
}
