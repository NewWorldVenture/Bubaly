import 'server-only';
// Whether a parent or adult may open the Chief of Staff chat on the Family OS
// Chat tab. The Chief of Staff is the family assistant behind
// /dashboard/assistant, so the gate is that page's own plan gate, resolved the
// same way requireFeature does (super administrators pass, a locked or off
// family does not). Role is checked by the caller with parseChatPartner.
import { isSuperAdmin } from '@/lib/supabase/auth';
import { createServer } from '@/lib/supabase/server';
import { resolveFeatureEntitlement } from '@/lib/server/feature-entitlement';

export const CHIEF_OF_STAFF_FEATURE = '/dashboard/assistant';

export type ChiefChatState = 'ready' | 'not_on_plan' | 'unavailable';

export async function readChiefChatState(familyId: string): Promise<ChiefChatState> {
  try {
    if (await isSuperAdmin()) return 'ready';
    const entitlement = await resolveFeatureEntitlement(await createServer(), familyId, CHIEF_OF_STAFF_FEATURE);
    return entitlement.allowed ? 'ready' : 'not_on_plan';
  } catch {
    return 'unavailable';
  }
}
