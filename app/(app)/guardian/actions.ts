'use server';

import { requireUserContext } from '@/lib/supabase/auth';
import { getTranslations } from '@/lib/i18n/server';
import { createServer, createServiceClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';
import { isManager } from '@/lib/constants/roles';
import type { TrustLevel } from '@/lib/guardian/trust';
import type { RoutingMode } from '@/lib/guardian/pipeline';
import { guardianProfilePayload, type GuardianProfileWrite } from '@/lib/guardian/routing-form';
import { runLearningForFamily } from '@/lib/guardian/learning-run';
import { runUnderLearningLease } from '@/lib/guardian/learning-lease';
import { describeActionError, wroteNoRows } from '@/lib/supabase/errors';
import type { Database, GuardianContext } from '@/lib/database.types';
import { boughtBotNumberOf, provisionMemberBotNumber, releaseMemberBotNumber, type BotNumberFailure } from '@/lib/guardian/bot-number';

type ActionResult<T = void> = { ok: true; data?: T } | { ok: false; error: string };

// Guardian settings govern a child's call/message SAFETY screening, and children
// have real logins. Only a family manager (parent/adult) may change safety
// config. These actions check that first; the database checks it too since 0215
// (routing rules) and 0345 (contacts, member profiles, suggestions), where
// can_manage_family is the same parent/adult test as isManager. The
// failure-only shape is assignable to every ActionResult<T>.
async function guardianForbidden(): Promise<{ ok: false; error: string }> {
  const t = await getTranslations();
  return { ok: false, error: t('actions.onlyAParentOrGuardian') };
}

function actionFailure<T = void>(operation: string, message: string, error: unknown): ActionResult<T> {
  console.error(`[guardian-action] ${operation} failed`, error);
  return { ok: false, error: describeActionError(error, message) };
}

type GuardianAuditEntry = Database['public']['Tables']['guardian_audit_log']['Insert'];

/**
 * Append a Guardian audit event (best-effort). guardian_audit_log is SELECT-only
 * for family members (service-role-write by design) — there is no authenticated
 * INSERT policy, so this MUST run under the service role. These actions run in
 * the acting parent's RLS session, and writing the audit row through that
 * session was silently RLS-denied, so the child-safety audit trail never
 * recorded. Route it through the service role so every event lands.
 */
async function logGuardianAudit(entry: GuardianAuditEntry): Promise<void> {
  try {
    const svc = createServiceClient();
    const { error } = await svc.from('guardian_audit_log').insert(entry);
    if (error) console.error('[guardian-audit] write was not logged', error);
  } catch (err) {
    console.error('[guardian-audit] write was not logged', err);
  }
}

/**
 * A Guardian profile is what maps a Guardian number to a person: the voice and
 * screening callbacks dial that member's phone and speak their name. The
 * profile table's write policy checks only the row's own family_id, so a
 * member id from another family was accepted and those callbacks, which run
 * with the service role, rang a stranger's phone from this family's number.
 * The member is read through the caller's own session, which cannot see
 * another family's members, AND filtered to the active family. A removed
 * member of the family is not one either: a Guardian number, contact or rule
 * is never attached to someone who has left.
 */
async function memberIsInFamily(
  supabase: Awaited<ReturnType<typeof createServer>>,
  familyId: string,
  memberId: string,
): Promise<{ ok: true; found: boolean } | { ok: false; error: unknown }> {
  const { data, error } = await supabase.from('family_members')
    .select('id, family_id, is_active').eq('id', memberId).eq('family_id', familyId).maybeSingle();
  if (error) return { ok: false, error };
  return { ok: true, found: data?.id === memberId && data.family_id === familyId && data.is_active === true };
}

async function reviewResult(data: unknown): Promise<ActionResult> {
  const t = await getTranslations();
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return actionFailure('review the Guardian suggestion', t('guardian.couldNotReviewTheGuardianSuggestion'), new Error('Invalid review response'));
  }
  const result = data as { ok?: unknown; reason?: unknown };
  if (result.ok === true) return { ok: true };
  const messages: Record<string, string> = {
    unauthenticated: 'Please sign in to continue.',
    forbidden: 'Only a parent or guardian can review suggestions.',
    invalid_decision: 'Choose approve or dismiss before continuing.',
    not_found: 'Suggestion not found.',
    already_reviewed: 'This suggestion was already reviewed.',
    contact_not_found: 'The suggested contact could not be found.',
  };
  return { ok: false, error: messages[String(result.reason)] ?? 'Could not review the Guardian suggestion.' };
}

type ServerClient = Awaited<ReturnType<typeof createServer>>;

/**
 * Whether a member id the caller supplied names an active member of THEIR
 * family. The database ties guardian_member_profiles / contacts / rules to
 * family_members only by id (a plain FK), and RLS checks only the row's own
 * family_id, so a manager of family A could otherwise attach family B's child
 * to A's Guardian number — and the voice webhook would put callers through to
 * that child. Answers the refusal to return, or null when the id is good.
 * The same read as memberIsInFamily, shaped for the actions that attach an
 * OPTIONAL member (a contact, a rule).
 */
async function foreignMember(supabase: ServerClient, familyId: string, memberId: string): Promise<ActionResult<never> | null> {
  const t = await getTranslations();
  const member = await memberIsInFamily(supabase, familyId, memberId);
  if (!member.ok) return actionFailure('check the Guardian member', t('actions.familyMemberNotFound'), member.error);
  if (!member.found) return { ok: false, error: t('actions.familyMemberNotFound') };
  return null;
}

/** The same check for a contact a rule is conditioned on. */
async function foreignContact(supabase: ServerClient, familyId: string, contactId: string): Promise<ActionResult<never> | null> {
  const t = await getTranslations();
  const { data, error } = await supabase.from('guardian_contacts')
    .select('id, family_id').eq('id', contactId).eq('family_id', familyId).limit(1);
  if (error) return actionFailure('check the Guardian contact', t('actions.contactNotFound'), error);
  if (!Array.isArray(data) || data.length !== 1 || data[0].id !== contactId || data[0].family_id !== familyId) {
    return { ok: false, error: t('actions.contactNotFound') };
  }
  return null;
}

// ── Contacts ────────────────────────────────────────────────────────────────

export async function upsertContactAction(input: {
  id?: string;
  name: string;
  phone?: string;
  email?: string;
  notes?: string;
  trust_level: TrustLevel;
  member_id?: string;
}): Promise<ActionResult<{ id: string }>> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return guardianForbidden();
  const supabase = await createServer();
  const familyId = ctx.active.familyId;
  const userId = ctx.user.id;
  if (input.member_id) {
    const refused = await foreignMember(supabase, familyId, input.member_id);
    if (refused) return refused;
  }

  const payload = {
    family_id: familyId,
    name: input.name.trim(),
    phone: input.phone?.trim() || null,
    email: input.email?.trim() || null,
    notes: input.notes?.trim() || null,
    trust_level: input.trust_level,
    trust_override: true,
    member_id: input.member_id || null,
    created_by: userId,
  };

  let result: { data: { id: string } | null; error: { message: string } | null };
  if (input.id) {
    // Neither `created_by` nor `family_id` is in the Update shape, deliberately:
    // an edit cannot rewrite who added the contact, and no path can move a
    // contact between families (the row is already selected by family_id below).
    // Dropping them here says that in the code rather than passing `undefined`
    // and hoping.
    const { created_by: _createdBy, family_id: _familyId, ...editable } = payload;
    result = await supabase.from('guardian_contacts')
      .update(editable)
      .eq('id', input.id)
      .eq('family_id', familyId)
      .select('id')
      .single() as typeof result;
  } else {
    result = await supabase.from('guardian_contacts')
      .insert(payload)
      .select('id')
      .single() as typeof result;
  }

  if (result.error) return actionFailure('save the Guardian contact', t('guardian.couldNotSaveTheGuardianContact'), result.error);
  const id = (result.data as { id: string }).id;

  await logGuardianAudit({
    family_id: familyId,
    actor_user_id: userId,
    actor: 'parent',
    action: input.id ? 'contact.updated' : 'contact.created',
    entity_type: 'guardian_contacts',
    entity_id: id,
    detail: { trust_level: input.trust_level, name: input.name },
  });

  revalidatePath('/guardian');
  revalidatePath('/guardian/contacts');
  return { ok: true, data: { id } };
}

export async function deleteContactAction(contactId: string): Promise<ActionResult> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return guardianForbidden();
  const supabase = await createServer();
  // 0318 makes this table manager-written, and RLS FILTERS a delete rather than
  // refusing it — so a stale id answered `error: null` and reported the contact
  // gone. The code gate above already stops a non-manager; this stops a lie.
  const { data: deleted, error } = await supabase.from('guardian_contacts')
    .delete()
    .eq('id', contactId)
    .eq('family_id', ctx.active.familyId)
    .select('id');
  if (error) return actionFailure('delete the Guardian contact', t('guardian.couldNotDeleteTheGuardianContact'), error);
  if (wroteNoRows(deleted)) return { ok: false, error: t('guardian.couldNotDeleteTheGuardianContact') };
  revalidatePath('/guardian/contacts');
  return { ok: true };
}

export async function updateContactTrustAction(
  contactId: string,
  trustLevel: TrustLevel,
): Promise<ActionResult> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return guardianForbidden();
  const supabase = await createServer();
  const familyId = ctx.active.familyId;

  // The audit entry below records the NEW trust level unconditionally, so a
  // filtered write logged a trust change that never happened — on the one field
  // that decides whether a caller rings through. Read back before logging.
  const { data: trusted, error } = await supabase.from('guardian_contacts')
    .update({ trust_level: trustLevel, trust_override: true })
    .eq('id', contactId)
    .eq('family_id', familyId)
    .select('id');

  if (error) return actionFailure('update contact trust', t('guardian.couldNotUpdateContactTrust'), error);
  if (wroteNoRows(trusted)) return { ok: false, error: t('guardian.couldNotUpdateContactTrust') };

  await logGuardianAudit({
    family_id: familyId,
    actor_user_id: ctx.user.id,
    actor: 'parent',
    action: 'contact.trust_updated',
    entity_type: 'guardian_contacts',
    entity_id: contactId,
    detail: { trust_level: trustLevel },
  });

  revalidatePath('/guardian/contacts');
  revalidatePath('/guardian');
  return { ok: true };
}

// ── Member Profile ───────────────────────────────────────────────────────────

// The writable set and the payload builder live in lib/guardian/routing-form.ts
// so the form and this action cannot disagree about which columns exist. They
// did: the settings form renders an editable row for six trust tiers, this
// action accepted three, and nothing anywhere wrote default_mode_immediate,
// default_mode_close or default_mode_trusted — the three the pipeline routes
// immediate family, close family and trusted friends through.
export async function upsertMemberProfileAction(
  input: GuardianProfileWrite,
): Promise<ActionResult> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return guardianForbidden();
  const supabase = await createServer();
  const familyId = ctx.active.familyId;

  const payload = guardianProfilePayload(input, familyId);
  // The member must be this family's, and still in it: the voice webhook
  // speaks the name of, and dials, whoever this profile names.
  const member = await memberIsInFamily(supabase, familyId, payload.member_id);
  if (!member.ok) return actionFailure('check the Guardian member', t('guardian.couldNotSaveTheGuardianMember'), member.error);
  if (!member.found) return { ok: false, error: t('actions.familyMemberNotFound') };

  const { error } = await supabase.from('guardian_member_profiles')
    .upsert(payload, { onConflict: 'family_id,member_id' });

  if (error) return actionFailure('save the Guardian member profile', t('guardian.couldNotSaveTheGuardianMember'), error);

  revalidatePath('/guardian/settings');
  revalidatePath('/guardian');
  return { ok: true };
}

export async function updateContextAction(
  memberId: string,
  // `current_context` is CHECK-constrained to these six values. Taking the
  // union here means an unlisted context is a compile error at the call site,
  // not a 23514 the user sees as "could not update".
  context: GuardianContext,
): Promise<ActionResult> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return guardianForbidden();
  const supabase = await createServer();

  const { data: contexted, error } = await supabase.from('guardian_member_profiles')
    .update({ current_context: context })
    .eq('member_id', memberId)
    .eq('family_id', ctx.active.familyId)
    .select('member_id');

  if (error) return actionFailure('update the Guardian context', t('guardian.couldNotUpdateTheGuardianContext'), error);
  // `current_context` ("at school", "asleep") is read by the routing pipeline,
  // so a silent no-op routes calls against a state the parent thought they had
  // changed.
  if (wroteNoRows(contexted)) return { ok: false, error: t('guardian.couldNotUpdateTheGuardianContext') };

  revalidatePath('/guardian');
  return { ok: true };
}

// ── Who reaches a member directly ───────────────────────────────────────────

/**
 * The signed-in member's own "known contacts reach me directly" preference.
 * On: people the family knows ring through and the bot screens everyone else.
 * Off: the bot handles everything, like a personal assistant.
 *
 * Not behind `isManager`: an adult sets their own. The gate is
 * `guardian_set_my_known_contacts_preference` (SECURITY DEFINER), which finds
 * the caller's own membership from auth.uid(), refuses a teen, child or guest
 * (their parents decide), and writes that one column and nothing else. The
 * member id is never taken from the browser.
 */
export async function setMyKnownContactsPreferenceAction(value: boolean): Promise<ActionResult<{ value: boolean }>> {
  const t = await getTranslations();
  // The one self-service action in this file: an adult or caregiver sets their
  // own preference. tests/guardian-authz.test.ts allow-lists exactly this gate.
  // Teens and children follow their parents and a guest has no Guardian line;
  // the database function refuses them too.
  const ctx = await requireUserContext();
  if (ctx.active.role === 'teen' || ctx.active.role === 'child' || ctx.active.role === 'guest') return { ok: false, error: t('guardianScreening.aParentSetsThis') };
  if (typeof value !== 'boolean') return { ok: false, error: t('guardianScreening.couldNotSaveScreening') };
  const supabase = await createServer();
  const { data, error } = await supabase.rpc('guardian_set_my_known_contacts_preference', {
    p_family_id: ctx.active.familyId,
    p_value: value,
  });
  // 42501 is the function's own refusal: a teen, child or guest, or not a
  // member of this family. Say who decides instead of a generic failure.
  if (error && error.code === '42501') return { ok: false, error: t('guardianScreening.aParentSetsThis') };
  if (error) return actionFailure('save the known-contacts preference', t('guardianScreening.couldNotSaveScreening'), error);
  // The function answers the value it stored. Anything else is not a confirmed write.
  if (data !== value) return actionFailure('save the known-contacts preference', t('guardianScreening.couldNotSaveScreening'), new Error('Preference not confirmed'));

  await logGuardianAudit({
    family_id: ctx.active.familyId,
    actor_user_id: ctx.user.id,
    actor: 'parent',
    action: 'profile.known_contacts_preference_set',
    entity_type: 'guardian_member_profiles',
    detail: { member_id: ctx.active.member.id, known_contacts_reach_directly: value },
  });

  revalidatePath('/guardian/settings');
  revalidatePath('/guardian');
  return { ok: true, data: { value } };
}

/**
 * A manager sets a member's screening controls: their "known contacts reach
 * them directly" preference (a parent decides it for a teen or child), and for
 * a teen whether the bot may put unknown callers through. Writes only the
 * columns given. Children never get unknown callers whatever is stored; the
 * handoff logic enforces that, not this column.
 */
export async function setMemberScreeningControlsAction(input: {
  memberId: string;
  knownContactsReachDirectly?: boolean;
  teenUnknownCallersMayConnect?: boolean;
}): Promise<ActionResult> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return guardianForbidden();
  const familyId = ctx.active.familyId;

  const change: { known_contacts_reach_directly?: boolean; teen_unknown_callers_may_connect?: boolean } = {};
  if (typeof input.knownContactsReachDirectly === 'boolean') change.known_contacts_reach_directly = input.knownContactsReachDirectly;
  if (typeof input.teenUnknownCallersMayConnect === 'boolean') change.teen_unknown_callers_may_connect = input.teenUnknownCallersMayConnect;
  if (Object.keys(change).length === 0 || typeof input.memberId !== 'string' || !input.memberId) {
    return { ok: false, error: t('guardianScreening.couldNotSaveScreening') };
  }

  const supabase = await createServer();
  // The member must be this family's, and still in it: these controls decide
  // who the bot puts through to them.
  const member = await memberIsInFamily(supabase, familyId, input.memberId);
  if (!member.ok) return actionFailure('check the Guardian member', t('guardianScreening.couldNotSaveScreening'), member.error);
  if (!member.found) return { ok: false, error: t('actions.familyMemberNotFound') };

  // An upsert, as assignGuardianPhoneAction does: a member with no profile row
  // yet gets one carrying the defaults and this change. RLS filters a refused
  // write rather than raising, so the row has to come back.
  const { data: controlled, error } = await supabase.from('guardian_member_profiles')
    .upsert({ family_id: familyId, member_id: input.memberId, ...change }, { onConflict: 'family_id,member_id' })
    .select('member_id');
  if (error) return actionFailure('save the screening controls', t('guardianScreening.couldNotSaveScreening'), error);
  if (wroteNoRows(controlled)) return { ok: false, error: t('guardianScreening.couldNotSaveScreening') };

  await logGuardianAudit({
    family_id: familyId,
    actor_user_id: ctx.user.id,
    actor: 'parent',
    action: 'profile.screening_controls_set',
    entity_type: 'guardian_member_profiles',
    detail: { member_id: input.memberId, ...change },
  });

  revalidatePath('/guardian/settings');
  revalidatePath('/guardian');
  return { ok: true };
}

/**
 * Assign (or clear) the Bubaly Guardian phone number for a member.
 * Normalizes to E.164 and enforces uniqueness across the family's profiles.
 */
export async function assignGuardianPhoneAction(input: {
  member_id: string;
  phone: string;
}): Promise<ActionResult<{ phone: string | null }>> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return guardianForbidden();
  const supabase = await createServer();
  const familyId = ctx.active.familyId;

  // The member must be this family's, and still in it: the profile row is
  // created here if it does not exist, and the voice webhook dials whoever it
  // names.
  const member = await memberIsInFamily(supabase, familyId, input.member_id);
  if (!member.ok) return actionFailure('check the Guardian member', t('guardian.couldNotAssignTheGuardianPhone'), member.error);
  if (!member.found) return { ok: false, error: t('actions.familyMemberNotFound') };

  // Normalize: strip everything but digits/+, coerce to E.164 (assume US if 10 digits).
  const raw = input.phone.trim();
  let phone: string | null = null;
  if (raw) {
    const digits = raw.replace(/[^\d+]/g, '');
    if (digits.startsWith('+')) phone = digits;
    else if (digits.length === 10) phone = `+1${digits}`;
    else if (digits.length === 11 && digits.startsWith('1')) phone = `+${digits}`;
    else phone = `+${digits.replace(/^\+/, '')}`;
    if (!/^\+\d{8,15}$/.test(phone)) {
      return { ok: false, error: t('actions.enterAValidPhoneNumber') };
    }
  }

  // A number Bubaly bought bills every month until it is released. Typing over
  // it, or clearing it, would leave it billing with no bot to answer it.
  const bought = await boughtBotNumberOf(supabase, familyId, input.member_id);
  if (!bought.ok) return actionFailure('check the bot number', t('guardian.couldNotAssignTheGuardianPhone'), bought.error);
  if (bought.phone && bought.phone !== phone) return { ok: false, error: t('guardianBotNumber.releaseFirst') };

  // Guard against assigning the same Guardian number to two members.
  if (phone) {
    const { data: clash, error: clashError } = await supabase.from('guardian_member_profiles')
      .select('member_id')
      .eq('family_id', familyId)
      .eq('guardian_phone', phone)
      .neq('member_id', input.member_id)
      .maybeSingle();
    if (clashError) return actionFailure('check Guardian phone assignments', t('guardian.couldNotCheckGuardianPhoneAssignments'), clashError);
    if (clash) return { ok: false, error: t('actions.thatNumberIsAlreadyAssigned') };
  }

  const { error } = await supabase.from('guardian_member_profiles')
    .upsert(
      { family_id: familyId, member_id: input.member_id, guardian_phone: phone },
      { onConflict: 'family_id,member_id' },
    );

  // 23505 is the GLOBAL clash that the check above cannot see. That check is
  // scoped to one family and runs on an RLS-bound client, so another
  // household's claim on this number is invisible to it by construction —
  // 0310's unique index is the only thing that sees both families at once.
  // Surfacing it as "already in use" tells the parent to pick another number
  // instead of showing them a generic failure for a correctable mistake.
  if (error && (error.code === '23505' || error.message?.includes('uq_guardian_profiles_phone'))) {
    return { ok: false, error: t('actions.thatNumberIsAlreadyAssigned') };
  }
  if (error) return actionFailure('assign the Guardian phone', t('guardian.couldNotAssignTheGuardianPhone'), error);

  await logGuardianAudit({
    family_id: familyId,
    actor_user_id: ctx.user.id,
    actor: 'parent',
    action: phone ? 'profile.guardian_phone_assigned' : 'profile.guardian_phone_cleared',
    entity_type: 'guardian_member_profiles',
    detail: { member_id: input.member_id, guardian_phone: phone },
  });

  revalidatePath('/guardian/settings');
  revalidatePath('/guardian');
  return { ok: true, data: { phone } };
}

// ── Rules ────────────────────────────────────────────────────────────────────

export async function createRuleAction(input: {
  name: string;
  description?: string;
  priority?: number;
  condition_trust_levels?: TrustLevel[];
  condition_time_start?: string;
  condition_time_end?: string;
  condition_days_of_week?: number[];
  condition_contexts?: string[];
  condition_caller_pattern?: string;
  condition_contact_id?: string;
  action_routing_mode: RoutingMode;
  member_id?: string;
}): Promise<ActionResult<{ id: string }>> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return guardianForbidden();
  const supabase = await createServer();
  const familyId = ctx.active.familyId;
  const userId = ctx.user.id;
  if (input.member_id) {
    const refused = await foreignMember(supabase, familyId, input.member_id);
    if (refused) return refused;
  }
  if (input.condition_contact_id) {
    const refused = await foreignContact(supabase, familyId, input.condition_contact_id);
    if (refused) return refused;
  }

  const { data, error } = await supabase.from('guardian_routing_rules')
    .insert({
      family_id: familyId,
      name: input.name,
      description: input.description || null,
      priority: input.priority ?? 100,
      is_active: true,
      member_id: input.member_id || null,
      condition_trust_levels: input.condition_trust_levels || null,
      condition_time_start: input.condition_time_start || null,
      condition_time_end: input.condition_time_end || null,
      condition_days_of_week: input.condition_days_of_week || null,
      condition_contexts: input.condition_contexts || null,
      condition_caller_pattern: input.condition_caller_pattern || null,
      condition_contact_id: input.condition_contact_id || null,
      action_routing_mode: input.action_routing_mode,
      created_by: userId,
      ai_suggested: false,
      approved_by: userId,
      approved_at: new Date().toISOString(),
    })
    .select('id')
    .single();

  if (error) return actionFailure('create the Guardian routing rule', t('guardian.couldNotCreateTheGuardianRouting'), error);
  const id = (data as { id: string }).id;

  await logGuardianAudit({
    family_id: familyId,
    actor_user_id: userId,
    actor: 'parent',
    action: 'rule.created',
    entity_type: 'guardian_routing_rules',
    entity_id: id,
    detail: { name: input.name, action_routing_mode: input.action_routing_mode },
  });

  revalidatePath('/guardian/rules');
  return { ok: true, data: { id } };
}

export async function toggleRuleAction(ruleId: string, isActive: boolean): Promise<ActionResult> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return guardianForbidden();
  const supabase = await createServer();
  // RLS FILTERS this write rather than refusing it, so `error: null` did not
  // mean a row changed — a stale id reported success over nothing at all.
  // Here it decides whether a screening rule is armed, so "enabled" over a rule
  // that never changed is a safety claim the product cannot keep.
  const { data: toggled, error } = await supabase.from('guardian_routing_rules')
    .update({ is_active: isActive })
    .eq('id', ruleId)
    .eq('family_id', ctx.active.familyId)
    .select('id');
  if (error) return actionFailure('update the Guardian routing rule', t('guardian.couldNotUpdateTheGuardianRouting'), error);
  if (wroteNoRows(toggled)) return { ok: false, error: t('guardian.couldNotUpdateTheGuardianRouting') };
  revalidatePath('/guardian/rules');
  return { ok: true };
}

export async function deleteRuleAction(ruleId: string): Promise<ActionResult> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return guardianForbidden();
  const supabase = await createServer();
  // RLS FILTERS this write rather than refusing it, so `error: null` did not
  // mean a row changed — a stale id reported success over nothing at all.
  const { data: removedRule, error } = await supabase.from('guardian_routing_rules')
    .delete()
    .eq('id', ruleId)
    .eq('family_id', ctx.active.familyId)
    .select('id');
  if (error) return actionFailure('delete the Guardian routing rule', t('guardian.couldNotDeleteTheGuardianRouting'), error);
  if (wroteNoRows(removedRule)) return { ok: false, error: t('guardian.couldNotDeleteTheGuardianRouting') };
  revalidatePath('/guardian/rules');
  return { ok: true };
}

// ── Suggestions ─────────────────────────────────────────────────────────────

/**
 * Run the Adaptive AI Learning loop on demand (parent taps "Scan for tips").
 * Analyzes recent communications and proposes parent-approvable changes.
 */
export async function generateGuardianSuggestionsAction(): Promise<ActionResult<{ created: number }>> {
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return guardianForbidden();
  const t = await getTranslations();
  const supabase = await createServer();
  try {
    // Under the family's learning lease (lib/guardian/learning-lease.ts), the
    // one the nightly cron takes: two runs at once both read "not suggested
    // yet" and both inserted. A scan already running is said so, not counted
    // as "nothing new"; its tips land when it finishes.
    const leased = await runUnderLearningLease(createServiceClient(), ctx.active.familyId,
      () => runLearningForFamily(supabase, ctx.active.familyId, { auditClient: createServiceClient() }));
    if (!leased.ran) {
      return { ok: false, error: leased.reason === 'held' ? t('guardian.aScanIsAlreadyRunning') : t('globalError.somethingWentWrong') };
    }
    revalidatePath('/guardian');
    return { ok: true, data: { created: leased.result.created } };
  } catch (err) {
    return actionFailure('run Guardian learning', t('globalError.somethingWentWrong'), err);
  }
}

export async function reviewSuggestionAction(
  suggestionId: string,
  decision: 'approved' | 'dismissed',
  note?: string,
): Promise<ActionResult> {
  const t = await getTranslations();
  await requireUserContext();
  const supabase = await createServer();
  const { data, error } = await supabase.rpc('guardian_review_suggestion', {
    p_suggestion_id: suggestionId,
    p_decision: decision,
    p_note: note?.trim() || null,
  });
  if (error) return actionFailure('review the Guardian suggestion', t('guardian.couldNotReviewTheGuardianSuggestion'), error);
  const result = await reviewResult(data);
  if (!result.ok) return result;
  revalidatePath('/guardian');
  return { ok: true };
}

// ── Escalation Acknowledge ───────────────────────────────────────────────────

export async function acknowledgeEscalationAction(escalationId: string): Promise<ActionResult> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return guardianForbidden();
  // guardian_escalations is SELECT-only for family members: escalations are
  // written by the webhook, and nothing a member's session sends may change
  // one. This used to update through the parent's own session, which RLS
  // filtered to zero rows without an error — so it answered "Escalation
  // acknowledged", the page refreshed, and the red Emergency Alert came back,
  // every time. The manager check above is the authority; the write itself goes
  // through the service role, scoped to this family, and must touch the row.
  // (No `withGuardianTables` cast: the Guardian tables are declared in
  // lib/database.types.ts on this branch, so the client is typed as it stands.)
  const failed = () => actionFailure('acknowledge the Guardian escalation', t('guardian.couldNotAcknowledgeTheGuardianEscalation'), new Error('No escalation acknowledged'));
  const svc = createServiceClient();
  const { data: acked, error } = await svc.from('guardian_escalations')
    .update({ acknowledged_by: ctx.user.id, acknowledged_at: new Date().toISOString() })
    .eq('id', escalationId)
    .is('acknowledged_at', null)
    .eq('family_id', ctx.active.familyId)
    .select('id');
  if (error) return actionFailure('acknowledge the Guardian escalation', t('guardian.couldNotAcknowledgeTheGuardianEscalation'), error);
  if (wroteNoRows(acked)) {
    // Zero rows is success only if someone already acknowledged it; the first
    // acknowledgement is kept rather than overwritten.
    const { data: existing, error: readError } = await svc.from('guardian_escalations')
      .select('acknowledged_at')
      .eq('id', escalationId)
      .eq('family_id', ctx.active.familyId)
      .maybeSingle();
    if (readError || !(existing as { acknowledged_at?: string | null } | null)?.acknowledged_at) return failed();
  } else {
    await logGuardianAudit({
      family_id: ctx.active.familyId, actor_user_id: ctx.user.id, actor: 'parent',
      action: 'escalation.acknowledged', entity_type: 'guardian_escalations', entity_id: escalationId,
    });
  }
  revalidatePath('/guardian');
  return { ok: true };
}

// ── Real bot numbers (Twilio) ────────────────────────────────────────────────

/** What a parent is told for each way a purchase or release can end. */
const BOT_NUMBER_ERROR_KEYS: Record<BotNumberFailure, string> = {
  demo: 'guardianBotNumber.demoOnly',
  invalid_area_code: 'guardianBotNumber.invalidAreaCode',
  already_has_number: 'guardianBotNumber.alreadyHasNumber',
  family_limit: 'guardianBotNumber.familyLimit',
  none_available: 'guardianBotNumber.noneAvailable',
  provider_error: 'guardianBotNumber.providerError',
  save_failed: 'guardianBotNumber.saveFailed',
  read_failed: 'guardianBotNumber.readFailed',
  no_number: 'guardianBotNumber.noNumber',
  not_bought_by_bubaly: 'guardianBotNumber.notBoughtByBubaly',
};

/**
 * Buy a real Twilio number for a member's bot. Manager-only, the member must be
 * in this family, and nothing is bought unless the owner has switched purchases
 * on (lib/guardian/bot-number.ts). The number goes on the member's profile with
 * its calls and texts already pointed at Guardian.
 */
export async function getBotNumberAction(input: { memberId: string; areaCode?: string }): Promise<ActionResult<{ phone: string }>> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return guardianForbidden();
  if (typeof input?.memberId !== 'string' || !input.memberId) return { ok: false, error: t('actions.familyMemberNotFound') };
  const supabase = await createServer();
  const familyId = ctx.active.familyId;

  const member = await memberIsInFamily(supabase, familyId, input.memberId);
  if (!member.ok) return actionFailure('check the Guardian member', t('guardianBotNumber.readFailed'), member.error);
  if (!member.found) return { ok: false, error: t('actions.familyMemberNotFound') };

  const areaCode = typeof input.areaCode === 'string' ? input.areaCode.trim() : '';
  const result = await provisionMemberBotNumber(createServiceClient(), familyId, input.memberId, areaCode || undefined);
  if (!result.ok) return { ok: false, error: t(BOT_NUMBER_ERROR_KEYS[result.reason]) };

  await logGuardianAudit({
    family_id: familyId,
    actor_user_id: ctx.user.id,
    actor: 'parent',
    action: 'profile.bot_number_bought',
    entity_type: 'guardian_member_profiles',
    detail: { member_id: input.memberId, guardian_phone: result.phoneNumber },
  });

  revalidatePath('/guardian/settings');
  revalidatePath('/guardian');
  return { ok: true, data: { phone: result.phoneNumber } };
}

/**
 * Give a member's bought number back to Twilio. Manager-only. The number leaves
 * the profile only once Twilio confirms it is gone, and a number Bubaly did not
 * buy for this member is never released.
 */
export async function releaseBotNumberAction(input: { memberId: string }): Promise<ActionResult<{ phone: string }>> {
  const t = await getTranslations();
  const ctx = await requireUserContext();
  if (!isManager(ctx.active.role)) return guardianForbidden();
  if (typeof input?.memberId !== 'string' || !input.memberId) return { ok: false, error: t('actions.familyMemberNotFound') };
  const supabase = await createServer();
  const familyId = ctx.active.familyId;

  const member = await memberIsInFamily(supabase, familyId, input.memberId);
  if (!member.ok) return actionFailure('check the Guardian member', t('guardianBotNumber.readFailed'), member.error);
  if (!member.found) return { ok: false, error: t('actions.familyMemberNotFound') };

  const result = await releaseMemberBotNumber(createServiceClient(), familyId, input.memberId);
  if (!result.ok) return { ok: false, error: t(BOT_NUMBER_ERROR_KEYS[result.reason]) };

  await logGuardianAudit({
    family_id: familyId,
    actor_user_id: ctx.user.id,
    actor: 'parent',
    action: 'profile.bot_number_released',
    entity_type: 'guardian_member_profiles',
    detail: { member_id: input.memberId, guardian_phone: result.phoneNumber },
  });

  revalidatePath('/guardian/settings');
  revalidatePath('/guardian');
  return { ok: true, data: { phone: result.phoneNumber } };
}
