import 'server-only';
// Two switches live here.
//
// Family OS (the pages): open to every family by default. FAMILY_OS_ROLLOUT=listed
// closes it again in one step, back to only the families in
// BOT_BRIDGE_SYNTHETIC_FAMILIES (super administrators always see it).
//
// Bubaly Bot (the chat with your own bot, and the bot bridge): still per family,
// the operator's list in BOT_BRIDGE_SYNTHETIC_FAMILIES. A family outside that list
// sees the Chat tab say the bot isn't on for them yet. Parent opt-in (draft PR
// #1219) can widen this once its table ships.
import { notFound } from 'next/navigation';
import { isSuperAdmin, requireUserContext } from '@/lib/supabase/auth';

export const FAMILY_OS_HREF = '/dashboard/family-os';

function switchedOnFamilies() {
  return new Set((process.env.BOT_BRIDGE_SYNTHETIC_FAMILIES ?? '').split(',').map(value => value.trim()).filter(Boolean));
}

/** Whether the family's bot switch is on. */
export function familyBotSwitch(familyId: string): boolean {
  return switchedOnFamilies().has(familyId);
}

/** Whether Family OS is open to every family (the default) or only to the listed ones. */
export function familyOsOpenToAll(): boolean {
  return (process.env.FAMILY_OS_ROLLOUT ?? '').trim().toLowerCase() !== 'listed';
}

/** Whether the family sees the Family OS pages. */
export function familyOsOpen(familyId: string): boolean {
  return familyOsOpenToAll() || familyBotSwitch(familyId);
}

/**
 * The family's nav tiers with Family OS turned off unless the family can see
 * it. Super administrators still see it, as they see every Off feature
 * (featureAccessByTier).
 */
export function withFamilyOsSwitch<T extends string>(tiers: Record<string, T>, familyId: string, off: T): Record<string, T> {
  return familyOsOpen(familyId) ? tiers : { ...tiers, [FAMILY_OS_HREF]: off };
}

/** Signed-in context for a Family OS page; a family it isn't open to gets a 404, as for a feature that is Off. */
export async function requireFamilyOs() {
  const ctx = await requireUserContext();
  if (familyOsOpen(ctx.active.familyId)) return ctx;
  const admin = await isSuperAdmin().catch(() => false);
  if (!admin) notFound();
  return ctx;
}
