// Which specialist engine a person's request runs on.
//
// The runtime engine is used only when all of these hold:
//   - FAMILY_OS_SPECIALISTS_ON_RUNTIME=1 (off until the bot server that
//     answers `propose` is deployed, so the switch can't outrun the server);
//   - the bot runtime bridge is configured (BOT_RUNTIME_ORIGIN, _KEY_ID,
//     _PRIVATE_KEY);
//   - the person is an adult account admitted to a personal bot. Child logins
//     never reach the runtime.
// Otherwise the mock answers, and every report says `engine: 'mock'`, so a
// demo answer is never shown as the real engine's.
import 'server-only';
import { createHash } from 'node:crypto';
import type { ServiceScope } from '@/lib/services/types';
import { createServiceClient } from '@/lib/supabase/server';
import { createPersonalRuntimeClient, personalRuntimeConfig } from '@/lib/bubaly-runtime/personal-client';
import { personalBotEligible } from '@/lib/bubaly-runtime/personal-server';
import { defaultSpecialistEngine, type SpecialistEngine } from './engine';
import { RuntimeSpecialistEngine } from './runtime-engine';

export function specialistsOnRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.FAMILY_OS_SPECIALISTS_ON_RUNTIME === '1';
}

export async function specialistEngineFor(scope: Pick<ServiceScope, 'userId'>): Promise<SpecialistEngine> {
  if (!specialistsOnRuntime() || !scope.userId) return defaultSpecialistEngine();
  const config = personalRuntimeConfig();
  if (!config) return defaultSpecialistEngine();
  const admin = createServiceClient();
  const { data, error } = await admin.auth.admin.getUserById(scope.userId);
  const user = data?.user;
  if (error || !user?.email || !await personalBotEligible(user)) return defaultSpecialistEngine();
  const authority = {
    accountId: user.id,
    email: user.email,
    scopeKey: createHash('sha256').update('specialists:' + user.id).digest('hex'),
  };
  const client = createPersonalRuntimeClient(config);
  return new RuntimeSpecialistEngine((request) => client.propose(authority, request));
}
