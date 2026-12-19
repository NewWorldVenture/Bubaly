import 'server-only';
// The per-family switch for Bubaly Bot and the Family OS pages. Today it is the
// operator's family list in BOT_BRIDGE_SYNTHETIC_FAMILIES, the same list the
// bot bridge already reads, so the pages and the bot open for a family together.
// Parent opt-in (draft PR #1219) can widen this once its table ships.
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

/**
 * The family's nav tiers with Family OS turned off unless the family is
 * switched on. Super administrators still see it, as they see every Off
 * feature (featureAccessByTier).
 */
export function withFamilyOsSwitch<T extends string>(tiers: Record<string, T>, familyId: string, off: T): Record<string, T> {
  return familyBotSwitch(familyId) ? tiers : { ...tiers, [FAMILY_OS_HREF]: off };
}

/** Signed-in context for a Family OS page; any other family gets a 404, as for a feature that is Off. */
export async function requireFamilyOs() {
  const ctx = await requireUserContext();
  if (familyBotSwitch(ctx.active.familyId)) return ctx;
  const admin = await isSuperAdmin().catch(() => false);
  if (!admin) notFound();
  return ctx;
}
