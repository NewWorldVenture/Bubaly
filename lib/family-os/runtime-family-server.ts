// Which engine reads a person's request to the Chief of Staff.
//
// The same rules as the specialists (./specialists/runtime-server): Bubaly_Bot's
// runtime only when FAMILY_OS_SPECIALISTS_ON_RUNTIME=1, the bridge is
// configured, and the person is an adult account admitted to a personal bot.
// One switch moves the whole family OS onto the runtime, so the Chief of Staff
// and its specialists never run on different engines. Otherwise the offline
// engine answers and the workflow records `mock`.
import 'server-only';
import { createHash } from 'node:crypto';
import { createServiceClient } from '@/lib/supabase/server';
import { createPersonalRuntimeClient, personalRuntimeConfig } from '@/lib/bubaly-runtime/personal-client';
import { personalBotEligible } from '@/lib/bubaly-runtime/personal-server';
import { defaultFamilyBotEngine, type BotEngine } from './engine';
import { RuntimeFamilyBotEngine } from './runtime-family-engine';
import { specialistsOnRuntime } from './specialists/runtime-server';

export async function familyBotEngineFor(userId: string | null): Promise<BotEngine> {
  if (!specialistsOnRuntime() || !userId) return defaultFamilyBotEngine();
  const config = personalRuntimeConfig();
  if (!config) return defaultFamilyBotEngine();
  const admin = createServiceClient();
  const { data, error } = await admin.auth.admin.getUserById(userId);
  const user = data?.user;
  if (error || !user?.email || !await personalBotEligible(user)) return defaultFamilyBotEngine();
  const authority = {
    accountId: user.id,
    email: user.email,
    scopeKey: createHash('sha256').update('chief-of-staff:' + user.id).digest('hex'),
  };
  const client = createPersonalRuntimeClient(config);
  return new RuntimeFamilyBotEngine((request) => client.propose(authority, request));
}
