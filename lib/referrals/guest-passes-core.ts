// Pure, dependency-free guest-pass logic — safe to unit test and import anywhere.
//
// A guest pass is the referral link with a gift attached: a family shares its
// link, and a NEW family that signs up through it gets extra free trial days.
// Each family has a limited number of passes. The reward to the sharer when the
// guest family subscribes is the existing referral reward (lib/referrals/core.ts,
// paid by rewardConvertedReferral from the Stripe webhook), so this module only
// decides how many passes there are, how long each one is, and who may use one.
//
// Every number here is a SETTING (marketing_settings key `guest_passes`), not a
// constant: the owner chooses the pass count and the trial length. The defaults
// below keep the feature OFF until an admin turns it on.

export type GuestPassConfig = {
  /** Off by default: no card is shown and no pass is granted until an admin turns it on. */
  enabled: boolean;
  /** How many guest passes each family can give away, in total. */
  passesPerFamily: number;
  /** Free trial days one guest pass adds for the invited family. */
  trialDays: number;
};

/** The marketing_settings key the config is stored under. */
export const GUEST_PASS_SETTINGS_KEY = 'guest_passes';

/** Bounds an admin save must fall inside. Out-of-range input is refused, never clamped. */
export const MAX_GUEST_PASSES_PER_FAMILY = 20;
export const MAX_GUEST_PASS_TRIAL_DAYS = 30;

export const DEFAULT_GUEST_PASS_CONFIG: GuestPassConfig = {
  enabled: false,
  passesPerFamily: 3,
  // The owner asked for 3 days per pass (Dec 18 2026).
  trialDays: 3,
};

function wholeInRange(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  return value >= min && value <= max ? value : null;
}

/** Merge a stored (possibly partial or malformed) config over the defaults. */
export function resolveGuestPassConfig(raw: unknown): GuestPassConfig {
  const c = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Partial<Record<keyof GuestPassConfig, unknown>>;
  return {
    enabled: typeof c.enabled === 'boolean' ? c.enabled : DEFAULT_GUEST_PASS_CONFIG.enabled,
    passesPerFamily: wholeInRange(c.passesPerFamily, 0, MAX_GUEST_PASSES_PER_FAMILY) ?? DEFAULT_GUEST_PASS_CONFIG.passesPerFamily,
    trialDays: wholeInRange(c.trialDays, 1, MAX_GUEST_PASS_TRIAL_DAYS) ?? DEFAULT_GUEST_PASS_CONFIG.trialDays,
  };
}

/**
 * A whole number from an admin form field within [min, max], or null for
 * anything else (blank, decimal, negative, too large). The caller refuses null.
 */
export function wholeNumberFromField(raw: string, min: number, max: number): number | null {
  const text = raw.trim();
  if (!/^\d{1,4}$/.test(text)) return null;
  return wholeInRange(Number(text), min, max);
}

/** Passes a family still has, given how many it has already given. Never below zero. */
export function guestPassesLeft(config: Pick<GuestPassConfig, 'passesPerFamily'>, used: number): number {
  const spent = Number.isFinite(used) ? Math.max(0, Math.trunc(used)) : 0;
  return Math.max(0, config.passesPerFamily - spent);
}

/** One slot per pass for the card's row of pass icons: true = still available. */
export function guestPassSlots(config: Pick<GuestPassConfig, 'passesPerFamily'>, used: number): boolean[] {
  const left = guestPassesLeft(config, used);
  return Array.from({ length: config.passesPerFamily }, (_, i) => i < left);
}

/**
 * The trial end after a pass: the pass ADDS its days to whatever trial the
 * family has left (every new family already gets the standard trial), counted
 * from now if the stored end is somehow in the past. The database function
 * `redeem_guest_pass` computes the same thing under a lock; this is the
 * reference the tests pin it to.
 */
export function guestPassTrialEnd(currentTrialEnd: string | null, trialDays: number, now: Date = new Date()): Date {
  const current = currentTrialEnd ? Date.parse(currentTrialEnd) : Number.NaN;
  const base = Number.isFinite(current) ? Math.max(current, now.getTime()) : now.getTime();
  return new Date(base + trialDays * 24 * 60 * 60 * 1000);
}

/** Why `redeem_guest_pass` granted no pass. Mirrors the reasons the SQL function returns. */
export type GuestPassRefusal =
  | 'off'                 // the program is switched off
  | 'no_referral'         // the family has no signed-up referral to attach a pass to
  | 'already_used'        // this family already got a guest pass
  | 'account_already_used' // the person signing up already got one in another family
  | 'same_household'      // someone in the new family is (or was) in the sharing family
  | 'not_new'             // a grandfathered, closed or already-paying family
  | 'trial_over'          // the family's free trial already ended
  | 'no_passes_left'      // the sharing family has given all its passes
  | 'failed';             // the database could not be asked

const REFUSALS: ReadonlySet<string> = new Set<GuestPassRefusal>([
  'off', 'no_referral', 'already_used', 'account_already_used', 'same_household', 'not_new', 'trial_over', 'no_passes_left', 'failed',
]);

export type GuestPassRedemption =
  | { ok: true; trialEndsAt: string; passesLeft: number }
  | { ok: false; reason: GuestPassRefusal };

/** Read `redeem_guest_pass`'s jsonb answer. Anything unexpected is a failure, never a grant. */
export function parseGuestPassRedemption(data: unknown): GuestPassRedemption {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, reason: 'failed' };
  const d = data as Record<string, unknown>;
  if (d.ok === true && typeof d.trial_ends_at === 'string' && typeof d.passes_left === 'number') {
    return { ok: true, trialEndsAt: d.trial_ends_at, passesLeft: Math.max(0, Math.trunc(d.passes_left)) };
  }
  if (d.ok === false && typeof d.reason === 'string' && REFUSALS.has(d.reason)) {
    return { ok: false, reason: d.reason as GuestPassRefusal };
  }
  return { ok: false, reason: 'failed' };
}
