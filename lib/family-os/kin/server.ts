// Server entry for linked families: the signed-in member's Chief of Staff,
// wired to the database, only when the member's family has the family OS
// switch on. A family whose switch is off cannot be reached either: a message
// to it is refused before anything is stored.
//
// Who is asking comes from the session (lib/supabase/auth.ts) in the caller,
// never from a form. The stores use the service client because members may
// not write family_os_* rows themselves; links.ts, events.ts and care.ts
// decide what the member may do before anything is written.
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { familyOsGate } from '../server';
import { SupabaseFamilyOsStore } from '../supabase-store';
import type { CareContext } from './care';
import { createKinNetwork } from './network';
import { SupabaseKinStore, supabaseCareSource } from './supabase-store';

export type KinCaller = { familyId: string; memberId: string };
export type KinSession = { ok: true; ctx: CareContext; caller: KinCaller } | { ok: false; reason: 'switch_off' | 'unavailable' };

export async function kinSession(db: SupabaseClient, caller: KinCaller): Promise<KinSession> {
  const gate = await familyOsGate(db, caller.familyId);
  if (!gate.on) return { ok: false, reason: gate.reason };
  const ctx = createKinNetwork({ kin: new SupabaseKinStore(db), os: new SupabaseFamilyOsStore(db), care: supabaseCareSource(db) });
  const send = ctx.send;
  ctx.send = async (input) => {
    const theirs = await familyOsGate(db, input.toFamilyId);
    if (!theirs.on) return { ok: false, reason: "That family hasn't turned Bubaly on yet." };
    return send(input);
  };
  return { ok: true, ctx, caller };
}
