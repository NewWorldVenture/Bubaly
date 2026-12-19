// Server-side auth + active-family resolution. Used by every protected page/layout.
import { redirect, notFound } from 'next/navigation';
import { createServer } from './server';
import { isSuperAdminEmail } from '@/lib/constants/super-admins';
import { FULL_ACCESS_LEVEL } from '@/lib/constants/plans';
import { resolveFamilyPlanLevel } from '@/lib/server/plan';
import { resolveFeatureEntitlement } from '@/lib/server/feature-entitlement';
import { ensureActiveFamily } from '@/lib/server/ensure-family';
import { isRetryableAuthError } from '@/lib/auth/session';
import { chooseActiveMembership } from '@/lib/auth/active-membership';
import { isChildLoginEmail } from '@/lib/onboarding/child-login';
import type { MemberRole } from '@/lib/constants/roles';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Tables } from '@/lib/database.types';
import { refuseGuest } from '@/lib/auth/guest-scope';

export type FamilyMembership = {
  familyId: string;
  family: Tables<'families'>;
  role: MemberRole;
  member: Tables<'family_members'>;
};

export type UserContext = {
  user: { id: string; email: string | null };
  memberships: FamilyMembership[];
  active: FamilyMembership;
};

function throwContextUnavailable(scope: string, error: unknown): never {
  console.error(`[auth] ${scope} query failed`, error);
  throw new Error('Account context is temporarily unavailable.');
}

/**
 * Supabase reports an anonymous visitor as an AuthSessionMissingError from
 * `auth.getUser()`. That is the normal signed-out state on every public page,
 * not a failure, so it must not be logged as one.
 */
function isSessionMissing(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { name?: unknown; message?: unknown; code?: unknown };
  return e.name === 'AuthSessionMissingError' || e.code === 'session_missing' || (typeof e.message === 'string' && /auth session missing/i.test(e.message));
}

// Role-aware landing (M28) lives in `lib/auth/landing` — pure and free of this
// module's imports, so a route handler can ask where a member belongs without
// pulling in the whole auth stack. Re-exported here because this is where the
// rest of the app already looks for account context.
export { GUEST_LANDING_PATH, DEFAULT_LANDING_PATH, landingPathForRole } from '@/lib/auth/landing';

/**
 * The signed-in user, or null when there genuinely is not one.
 *
 * Null means SIGNED OUT — never "the lookup failed". Those are different
 * answers and every caller here redirects or 401s on null, so conflating them
 * turns a network blip into a login page for a session that is perfectly
 * valid: the admin console did exactly that, undoing one layer down the
 * outage-is-not-a-logout distinction the middleware had just made on the same
 * request. A transient failure therefore raises instead, and a definitive
 * rejection still returns null, because that IS signed out.
 */
export async function getUser() {
  const supabase = await createServer();
  const { data, error } = await supabase.auth.getUser();
  // #482's chain reached the same conclusion independently. Keeping this form:
  // it raises through the shared helper (one log, not two) and stays INSIDE the
  // session-missing guard, so an ordinary signed-out visitor can never throw.
  if (error && !isSessionMissing(error)) {
    if (isRetryableAuthError(error)) throwContextUnavailable('authenticated user', error);
    console.error('[auth] user lookup failed', error);
  }
  return data.user;
}

/**
 * True only for the site-wide Super Administrator (matched by email against the
 * super_admins allowlist, independent of family membership). Unlike family roles,
 * this grants oversight of the whole site, not a single household — use sparingly.
 */
export async function isSuperAdmin(client?: SupabaseClient<Database>): Promise<boolean> {
  // `client` is the caller the request actually authenticated. A route that
  // accepts a bearer token (/api/ai does, ahead of cookies) must ask about
  // THAT principal: the cookie default would answer for whoever else's session
  // the browser carries — an ordinary bearer with an admin's cookie passed,
  // an admin's bearer with no cookie was refused (review on #585).
  const supabase = client ?? await createServer();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError) {
    if (!isSessionMissing(authError)) console.error('[auth] super-admin user lookup failed', authError);
    if (isRetryableAuthError(authError)) throw new Error('Account context is temporarily unavailable.');
    return false;
  }
  if (!auth.user) return false;
  // Code/env allowlist first — works even if the super_admins migration (0008)
  // hasn't been applied to this database yet.
  if (isSuperAdminEmail(auth.user.email)) return true;
  const { data, error } = await supabase.rpc('is_super_admin');
  if (error) console.error('[auth] super-admin allowlist lookup failed', error);
  return data === true;
}

/**
 * The plan level to gate FEATURE CONTENT by, with super-admins bumped to the max
 * (FULL_ACCESS_LEVEL). With one plan every unlocked family already resolves to
 * the max (computeEntitlement); this still lifts a super admin whose own family
 * is locked. Use this anywhere a page/route/action would otherwise gate on the
 * raw `planLevel(subscription)` so site super-admins get everything 100% unlocked
 * — mirroring `requireFeature` / `requirePlanLevel`, which already bypass for them.
 * Do NOT use in system/cron contexts that process families by their real plan.
 */
export async function effectivePlanLevel(rawLevel: number): Promise<number> {
  return (await isSuperAdmin()) ? FULL_ACCESS_LEVEL : rawLevel;
}

/**
 * Resolves the full user + active-family context. Returns null when not signed in,
 * or { needsFamily: true } when signed in but not yet in any family.
 */
export async function getUserContext(): Promise<UserContext | { needsFamily: true } | null> {
  const supabase = await createServer();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  // An absent session is the ordinary signed-out state, not a failure. Throwing
  // on it replaced the login redirect with a full-page error card on every
  // authenticated route — the caller (`requireUserContext`) sends a null
  // context to /login, which is what an expired cookie should do.
  if (authError && !isSessionMissing(authError)) throwContextUnavailable('authenticated user', authError);
  if (!auth.user) return null;

  const { data: members, error: membersError } = await supabase
    .from('family_members')
    .select('*')
    .eq('user_id', auth.user.id)
    .eq('is_active', true);
  if (membersError) throwContextUnavailable('family membership', membersError);

  const rows = members ?? [];
  if (rows.length === 0) return { needsFamily: true };

  const familyIds = rows.map((m) => m.family_id);
  const { data: families, error: familiesError } = await supabase.from('families').select('*').in('id', familyIds);
  if (familiesError) throwContextUnavailable('family', familiesError);
  const byId = new Map((families ?? []).map((f) => [f.id, f]));

  // A membership without its family row is not an onboarding state. Treating
  // it as one could auto-provision a second family during a partial read or RLS
  // regression, obscuring the original tenant-context failure.
  if (familyIds.some((familyId) => !byId.has(familyId))) {
    console.error('[auth] family context incomplete', {
      expected: familyIds.length,
      received: byId.size,
    });
    throw new Error('Account context is temporarily unavailable.');
  }

  const memberships: FamilyMembership[] = rows
    .map((m) => {
      const family = byId.get(m.family_id);
      return family
        ? { familyId: m.family_id, family, role: m.role as MemberRole, member: m }
        : null;
    })
    .filter((m): m is FamilyMembership => m !== null);

  if (memberships.length !== rows.length) {
    console.error('[auth] family membership context incomplete', {
      expected: rows.length,
      received: memberships.length,
    });
    throw new Error('Account context is temporarily unavailable.');
  }
  if (memberships.length === 0) return { needsFamily: true };

  // Preferences only choose WHICH family is active among the ones already
  // resolved above. A failed read there is not missing tenant context, so it
  // must not be fatal: treating it as one took every authenticated page down
  // over a stored preference. Fall back to the earliest membership — the right
  // answer outright for the single-family majority — and log the failure.
  const { data: prefs, error: prefsError } = await supabase
    .from('user_preferences')
    .select('active_family_id')
    .eq('user_id', auth.user.id)
    .maybeSingle();
  if (prefsError) console.error('[auth] user preference query failed; using the earliest membership', prefsError);

  const activeRow = chooseActiveMembership(memberships.map((m) => m.member), prefs?.active_family_id);
  const active = memberships.find((m) => m.member === activeRow) ?? memberships[0];

  return {
    user: { id: auth.user.id, email: auth.user.email ?? null },
    memberships,
    active,
  };
}

/** Guard for app pages: redirects to /login, /kid-login or /onboarding as needed. */
export async function requireUserContext(): Promise<UserContext> {
  const ctx = await getUserContext();
  if (!ctx) redirect('/login');
  if ('needsFamily' in ctx) {
    // Never trap a signed-in user in an onboarding loop. Auto-provision their
    // family space, then re-resolve — so signing up lands you straight on the
    // dashboard (with an "Invite your family" card), not a mandatory wizard.
    const supabase = await createServer();
    const { data: auth } = await supabase.auth.getUser();
    // A child's PIN login with no family is a child the family removed. It is
    // neither a newcomer to provision (that made it a family's parent) nor one
    // to hand the wizard (which does the same with more steps): it goes back to
    // the kid sign-in, which now refuses that login.
    if (isChildLoginEmail(auth.user?.email)) redirect('/kid-login');
    if (auth.user) {
      const ok = await ensureActiveFamily(supabase, auth.user);
      if (ok) {
        const next = await getUserContext();
        if (next && !('needsFamily' in next)) return next;
      }
    }
    // Fallback only if provisioning genuinely failed (e.g. DB unreachable):
    // the manual wizard. requireUserContext is NOT called there, so no loop.
    redirect('/onboarding');
  }
  return ctx;
}

/**
 * Guard for pages that used to be plan-gated. Calls requireUserContext, then
 * resolves the family's access level. With one plan every family that is not
 * locked is at FULL_ACCESS_LEVEL, so this passes them all; the only family it
 * still sends to /dashboard/billing is one whose trial ended unpaid or whose
 * account is closed (level 0) — the lock, which is not a plan tier.
 *
 * minLevel: 1 or 2, kept so existing callers compile; any level ≤ FULL_ACCESS_LEVEL.
 */
export async function requirePlanLevel(minLevel: 1 | 2): Promise<UserContext> {
  const ctx = await requireUserContext();

  // Super administrators are never plan-gated — they can access every page,
  // regardless of their family's subscription. Everyone else is checked below.
  if (await isSuperAdmin()) return ctx;

  const supabase = await createServer();
  const level = await resolveFamilyPlanLevel(supabase, ctx.active.familyId);
  if (level < minLevel) {
    redirect(`/dashboard/billing?upgrade=1&need=${minLevel}`);
  }
  return ctx;
}

/**
 * Feature-aware page guard. Resolves the feature's effective tier from the
 * admin's Tier & Features settings (override → code default), then enforces it:
 *   off    → notFound() (super-admins still pass, to preview)
 *   locked → redirect to billing (a trial that ended unpaid, or a closed account)
 *   else   → allowed. One plan: every unlocked family is at FULL_ACCESS_LEVEL,
 *            above every tier, so a basic/plus tier no longer refuses anyone.
 * `key` is the feature's route, e.g. '/dashboard/chores'.
 */
export async function requireFeature(key: string): Promise<UserContext> {
  const ctx = await requireUserContext();
  // A guest does not see the household's most sensitive areas (held 0509),
  // whatever the plan; lib/auth/guest-scope.ts lists them.
  refuseGuest(ctx, key);

  // Super administrators bypass tier gating entirely (including Off).
  if (await isSuperAdmin()) return ctx;

  const supabase = await createServer();
  // Resolved by the same function the pipelines behind this page use, so a
  // screen and its cron/API/webhook cannot disagree about who is entitled.
  const entitlement = await resolveFeatureEntitlement(supabase, ctx.active.familyId, key);
  if (entitlement.allowed) return ctx;
  if (entitlement.reason === 'off') notFound();
  redirect(`/dashboard/billing?upgrade=1&need=${entitlement.needLevel}`);
}
