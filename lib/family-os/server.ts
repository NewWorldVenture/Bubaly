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
import { familyBotEngineFor } from './runtime-family-server';
import { createSpecialistDesk, type DeskCaller } from './specialist-desk-runner';
import { runSpecialistForFamily } from './specialists/server';
import { SupabaseFamilyOsStore } from './supabase-store';

export type FamilyOsGate = { on: true } | { on: false; reason: 'switch_off' | 'unavailable' };

/** Is the family OS on for this family? Off unless a family_os_settings row says enabled. */
export async function familyOsGate(db: SupabaseClient, familyId: string): Promise<FamilyOsGate> {
  const { data, error } = await db.from('family_os_settings').select('enabled').eq('family_id', familyId).maybeSingle();
  if (error) return { on: false, reason: 'unavailable' };
  return data?.enabled === true ? { on: true } : { on: false, reason: 'switch_off' };
}

export type FamilyOsCaller = { familyId: string; memberId: string };

/**
 * The signed-in caller's own session, for the specialists. They read and write
 * the family's data through it, so a specialist can never see or change more
 * than the person asking could. Left out, requests that are not a family event
 * get the "family events only for now" answer.
 */
export type SpecialistSession = { userId: string; role: DeskCaller['role']; db: DeskCaller['db'] };

async function chiefOfStaff(db: SupabaseClient, engine?: BotEngine, specialists?: DeskCaller) {
  return createChiefOfStaff({
    store: new SupabaseFamilyOsStore(db),
    engine: engine ?? defaultFamilyBotEngine(),
    specialists: specialists
      ? createSpecialistDesk({ caller: specialists, run: (scope, agentKey, text, level) => runSpecialistForFamily(scope, agentKey, text, level) })
      : undefined,
  });
}

export type FamilyOsAnswer<T> = { ok: true; result: T } | { ok: false; reason: 'switch_off' | 'unavailable' };

/** "Bubaly, schedule a family dinner next Friday", from a signed-in member. */
export async function askChiefOfStaff(
  db: SupabaseClient, caller: FamilyOsCaller, text: string, engine?: BotEngine, session?: SpecialistSession,
): Promise<FamilyOsAnswer<RequestResult>> {
  const gate = await familyOsGate(db, caller.familyId);
  if (!gate.on) return { ok: false, reason: gate.reason };
  // With no engine given, the signed-in caller's own account decides whether
  // Bubaly_Bot's runtime reads the request (./runtime-family-server).
  const reader = engine ?? (session ? await familyBotEngineFor(session.userId) : undefined);
  const cos = await chiefOfStaff(db, reader, session ? { ...session, familyId: caller.familyId, memberId: caller.memberId } : undefined);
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
