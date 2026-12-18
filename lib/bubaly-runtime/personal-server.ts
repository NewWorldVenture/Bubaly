import 'server-only';
import { createHash } from 'node:crypto';
import { createServer, createServiceClient } from '@/lib/supabase/server';
import { isChildLoginAccount } from '@/lib/server/child-account';
import { createPersonalRuntimeClient, personalRuntimeConfig } from './personal-client';
import type { SupabaseClient, User } from '@supabase/supabase-js';

export async function personalBotEligible(user: User) {
  if (!user.email || !user.email_confirmed_at || user.is_anonymous !== false || user.app_metadata?.bubaly_kid_login === true) return false;
  const admin = createServiceClient();
  if (await isChildLoginAccount(admin, user)) return false;
  const admission = await (admin as unknown as SupabaseClient).rpc('personal_bot_eligible', { p_account_id: user.id });
  return !admission.error && admission.data === true;
}

export async function authenticatedPersonalRuntime() {
  const config = personalRuntimeConfig();
  if (!config) throw new Error('Bot runtime is not configured');
  const db = await createServer();
  const { data, error } = await db.auth.getUser();
  const user = data.user;
  if (error || !user || !await personalBotEligible(user) || !user.email) throw new Error('Personal bot is not available for this account');
  const { data: session, error: sessionError } = await db.auth.getSession();
  if (sessionError || !session.session?.access_token) throw new Error('Session unavailable');
  const authority = { accountId: user.id, email: user.email,
    scopeKey: createHash('sha256').update(user.id + ':' + session.session.access_token).digest('hex') };
  return { client: createPersonalRuntimeClient(config), authority };
}

/** Called after confirmed signup and on onboarding retries. Failure is never a claimed binding. */
export async function ensureAuthenticatedPersonalBot() {
  const { client, authority } = await authenticatedPersonalRuntime();
  return client.ensure(authority);
}
