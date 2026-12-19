// Server entry for the Family OS: the signed-in member asks, the Chief of Staff
// answers, on the family's real data, only when the family's switch is on.
//
// Who is asking comes from the session (lib/supabase/auth.ts), never from the
// request body. The store writes with the service role because members may not
// write family_os_* rows themselves; lib/family-os/policy.ts decides what the
// member may do before anything is written.
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createChiefOfStaff, type DecideResult, type RequestResult } from './chief-of-staff';
import { defaultFamilyBotEngine, type BotEngine } from './engine';
import { SupabaseFamilyOsStore } from './supabase-store';

export type FamilyOsGate = { on: true } | { on: false; reason: 'switch_off' | 'unavailable' };

/** Is the family OS on for this family? Off unless a family_os_settings row says enabled. */
export async function familyOsGate(db: SupabaseClient, familyId: string): Promise<FamilyOsGate> {
  const { data, error } = await db.from('family_os_settings').select('enabled').eq('family_id', familyId).maybeSingle();
  if (error) return { on: false, reason: 'unavailable' };
  return data?.enabled === true ? { on: true } : { on: false, reason: 'switch_off' };
}

export type FamilyOsCaller = { familyId: string; memberId: string };

async function chiefOfStaff(db: SupabaseClient, engine?: BotEngine) {
  return createChiefOfStaff({ store: new SupabaseFamilyOsStore(db), engine: engine ?? defaultFamilyBotEngine() });
}

export type FamilyOsAnswer<T> = { ok: true; result: T } | { ok: false; reason: 'switch_off' | 'unavailable' };

/** "Bubaly, schedule a family dinner next Friday", from a signed-in member. */
export async function askChiefOfStaff(
  db: SupabaseClient, caller: FamilyOsCaller, text: string, engine?: BotEngine,
): Promise<FamilyOsAnswer<RequestResult>> {
  const gate = await familyOsGate(db, caller.familyId);
  if (!gate.on) return { ok: false, reason: gate.reason };
  const cos = await chiefOfStaff(db, engine);
  return { ok: true, result: await cos.handleRequest({ familyId: caller.familyId, requestedBy: caller.memberId, text }) };
}

/** A parent or adult approves one of the offered times, or declines. */
export async function decideFamilyPlan(
  db: SupabaseClient, caller: FamilyOsCaller, input: { approvalId: string; decision: 'approve' | 'reject'; option?: number },
): Promise<FamilyOsAnswer<DecideResult>> {
  const gate = await familyOsGate(db, caller.familyId);
  if (!gate.on) return { ok: false, reason: gate.reason };
  const cos = await chiefOfStaff(db);
  return { ok: true, result: await cos.decide({ familyId: caller.familyId, decidedBy: caller.memberId, ...input }) };
}
