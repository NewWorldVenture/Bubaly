import 'server-only';
import { isAIConfigured } from '@/lib/ai/provider';
import type { AIRequestIntake } from '@/lib/ai/chat-request';
import { submitRequest } from '@/lib/ai/runs/intake';
import { assertAIAccess } from '@/lib/server/ai-access';
import { scopeFromUserContext } from '@/lib/services/scope';
import type { requireUserContext } from '@/lib/supabase/auth';

// Both member-facing durable Ask transports use this boundary after authenticating,
// rate-limiting, and parsing their own transport. The actor and household come
// from the authenticated context, never from the submitted request. Keep
// webhook/system admission separate until its actor and approval rules are proven.
export async function submitBubalyMemberRequest(
  ctx: Awaited<ReturnType<typeof requireUserContext>>,
  db: Parameters<typeof scopeFromUserContext>[1],
  input: AIRequestIntake,
  startedAtMs: number,
) {
  const access = await assertAIAccess(ctx, { db });
  if (!access.ok) return { kind: 'denied', access } as const;

  if (!(await isAIConfigured())) return { kind: 'not_configured' } as const;

  const result = await submitRequest(scopeFromUserContext(ctx, db), input, { startedAtMs });
  return { kind: 'submitted', result } as const;
}
