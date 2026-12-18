'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from '@/lib/i18n/server';
import { requireUserContext } from '@/lib/supabase/auth';
import { todayKeyFor } from '@/lib/services/scope';
import { createServer } from '@/lib/supabase/server';
import { describeActionError, wroteNoRows } from '@/lib/supabase/errors';
import { refusalError, refusalForError } from '@/lib/actions/refusal';
import { datetimeLocalToInstant } from '@/lib/time/datetime-local';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';

type Client = SupabaseClient<Database>;

async function ctx() {
  const c = await requireUserContext();
  return {
    familyId: c.active.familyId,
    userId: c.user.id,
    supabase: await createServer(),
    // The family's day, for defaulting a date column. `new Date()` formatted as
    // a day key is the HOST's day, so a record logged at 6pm in California was
    // dated tomorrow.
    todayKey: todayKeyFor(c),
    // The family's zone, for a `datetime-local` value written to a timestamptz.
    tz: c.active.family?.timezone || 'UTC',
  };
}
function str(fd: FormData, k: string): string | null {
  const v = String(fd.get(k) ?? '').trim();
  return v === '' ? null : v;
}
function num(fd: FormData, k: string): number | null {
  const v = str(fd, k);
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function revalidate(...paths: string[]) {
  for (const p of paths) revalidatePath(p);
}

// Insert/update a family-scoped row, throwing a human-readable error on failure.
// A PostgREST write returns { error } without throwing, so an unchecked write
// would let a form report success while the record was silently lost. The
// `as 'vehicles'` cast mirrors softDelete — the row shape is validated per caller.
async function saveRow(
  supabase: Client, table: string, id: string | null, row: Record<string, unknown>,
  familyId: string, userId: string, label: string,
) {
  // The comment above states the rule and stops one step short of it. A
  // PostgREST write reports `{ error }` without throwing — true, and checked —
  // but it also reports NOTHING about how many rows it touched unless asked. So
  // the UPDATE branch still let a form report success for a row it never found:
  // another family's id, an already-deleted record, an RLS refusal. The INSERT
  // branch is genuinely safe, because an insert either inserts or errors; it
  // cannot match zero rows. That asymmetry is why only one branch grows a
  // `.select()`. Audit C1-S9-46.
  const { data, error } = id
    ? await supabase.from(table as 'vehicles').update(row as never).eq('id', id).eq('family_id', familyId).is('deleted_at', null).select('id')
    : await supabase.from(table as 'vehicles').insert({ ...row, family_id: familyId, created_by: userId } as never);
  if (error) throw refusalError(describeActionError(error, label), refusalForError(error));
  if (id && wroteNoRows(data)) throw refusalError(label, 'notSaved');
}

/**
 * The identifying columns a soft delete blanks in the same UPDATE as its
 * `deleted_at` stamp. Nothing purges a `deleted_at` row — no code path, no cron
 * — and the 0037 select policies carry no `deleted_at is null` clause, so a
 * "deleted" licence kept its number, a policy its policy number, a plate its
 * plate, served by `GET /rest/v1/<table>` to any member's session for good
 * while every screen hid it. The row stays (the app's readers filter on
 * `deleted_at`); what identified it does not. The scheduled purge and the
 * policy clause are the owner's SQL to add.
 */
const SCRUBBED_ON_DELETE: Record<string, Record<string, null>> = {
  vehicles: { vin: null, license_plate: null, notes: null },
  driver_licenses: { license_number: null, notes: null },
  vehicle_registrations: { plate: null, notes: null },
  vehicle_inspections: { station: null, notes: null },
  auto_insurance_policies: { policy_number: null, agent_name: null, agent_phone: null, notes: null },
  rental_cars: { confirmation_number: null, notes: null },
  auto_service_records: { provider: null, description: null },
};

async function softDelete(supabase: Client, table: string, id: string, familyId: string, userId: string, label = 'Could not delete that record.') {
  // A soft delete is an UPDATE, so it carries the same zero-rows hazard as
  // `saveRow` above — and the consequence is sharper, because the caller has
  // already told the family the record is gone.
  const patch = { ...SCRUBBED_ON_DELETE[table], deleted_at: new Date().toISOString(), updated_by: userId };
  const { data, error } = await supabase.from(table as 'vehicles').update(patch).eq('id', id).eq('family_id', familyId).select('id');
  if (error) throw refusalError(describeActionError(error, label), refusalForError(error));
  if (wroteNoRows(data)) throw refusalError(label, 'notSaved');
}

// ── Vehicles ────────────────────────────────────────────────────────────────
export async function saveVehicleAction(fd: FormData) {
  const { familyId, userId, supabase } = await ctx();
  const id = str(fd, 'id');
  const row = {
    nickname: str(fd, 'nickname'), make: str(fd, 'make'), model: str(fd, 'model'), year: num(fd, 'year'),
    trim: str(fd, 'trim'), color: str(fd, 'color'), vin: str(fd, 'vin'), license_plate: str(fd, 'license_plate'),
    plate_state: str(fd, 'plate_state'), body_type: str(fd, 'body_type'), fuel_type: str(fd, 'fuel_type'),
    mileage: num(fd, 'mileage'), purchase_date: str(fd, 'purchase_date'), primary_driver: str(fd, 'primary_driver'),
    status: str(fd, 'status') ?? 'active', notes: str(fd, 'notes'), updated_by: userId,
  };
  await saveRow(supabase, 'vehicles', id, row, familyId, userId, 'Could not save that vehicle.');
  revalidate('/dashboard/auto', '/dashboard/auto/vehicles');
}
export async function deleteVehicleAction(id: string) {
  const { familyId, userId, supabase } = await ctx();
  await softDelete(supabase, 'vehicles', id, familyId, userId);
  revalidate('/dashboard/auto', '/dashboard/auto/vehicles');
}

// ── Driver licenses ───────────────────────────────────────────────────────────
export async function saveLicenseAction(fd: FormData) {
  const { familyId, userId, supabase } = await ctx();
  const id = str(fd, 'id');
  // The licence form has no status field, so defaulting a missing one to
  // 'active' on an edit reset whatever the row held (correcting the expiry
  // date on a suspended licence made it active again). As for policies below:
  // the default belongs to a new licence only; an edit writes a status only
  // when one was actually sent.
  const status = str(fd, 'status');
  const row = {
    member_id: str(fd, 'member_id'), holder_name: str(fd, 'holder_name') ?? 'Driver', license_number: str(fd, 'license_number'),
    state: str(fd, 'state'), license_class: str(fd, 'license_class'), endorsements: str(fd, 'endorsements'),
    restrictions: str(fd, 'restrictions'), issued_on: str(fd, 'issued_on'), expires_on: str(fd, 'expires_on'),
    ...(id && status === null ? {} : { status: status ?? 'active' }), notes: str(fd, 'notes'), updated_by: userId,
  };
  await saveRow(supabase, 'driver_licenses', id, row, familyId, userId, 'Could not save that license.');
  revalidate('/dashboard/auto', '/dashboard/auto/licenses');
}
export async function deleteLicenseAction(id: string) {
  const { familyId, userId, supabase } = await ctx();
  await softDelete(supabase, 'driver_licenses', id, familyId, userId);
  revalidate('/dashboard/auto', '/dashboard/auto/licenses');
}

// ── Registrations ─────────────────────────────────────────────────────────────
export async function saveRegistrationAction(fd: FormData) {
  const { familyId, userId, supabase } = await ctx();
  const id = str(fd, 'id');
  // The registration form has no status field, so defaulting a missing one to
  // 'active' on an edit reset whatever the row held (a renewal date corrected
  // on an expired registration made it active again). As for policies below:
  // the default belongs to a new registration only; an edit writes a status
  // only when one was actually sent.
  const status = str(fd, 'status');
  const row = {
    vehicle_id: str(fd, 'vehicle_id'), plate: str(fd, 'plate'), state: str(fd, 'state'),
    registered_on: str(fd, 'registered_on'), expires_on: str(fd, 'expires_on'), fee: num(fd, 'fee'),
    ...(id && status === null ? {} : { status: status ?? 'active' }), notes: str(fd, 'notes'), updated_by: userId,
  };
  await saveRow(supabase, 'vehicle_registrations', id, row, familyId, userId, 'Could not save that registration.');
  revalidate('/dashboard/auto', '/dashboard/auto/registration');
}
export async function deleteRegistrationAction(id: string) {
  const { familyId, userId, supabase } = await ctx();
  await softDelete(supabase, 'vehicle_registrations', id, familyId, userId);
  revalidate('/dashboard/auto', '/dashboard/auto/registration');
}

// ── Inspections ───────────────────────────────────────────────────────────────
export async function saveInspectionAction(fd: FormData) {
  const { familyId, userId, supabase } = await ctx();
  const id = str(fd, 'id');
  const row = {
    vehicle_id: str(fd, 'vehicle_id'), inspection_type: str(fd, 'inspection_type') ?? 'safety', station: str(fd, 'station'),
    inspected_on: str(fd, 'inspected_on'), expires_on: str(fd, 'expires_on'), result: str(fd, 'result'),
    notes: str(fd, 'notes'), updated_by: userId,
  };
  await saveRow(supabase, 'vehicle_inspections', id, row, familyId, userId, 'Could not save that inspection.');
  revalidate('/dashboard/auto', '/dashboard/auto/registration');
}
export async function deleteInspectionAction(id: string) {
  const { familyId, userId, supabase } = await ctx();
  await softDelete(supabase, 'vehicle_inspections', id, familyId, userId);
  revalidate('/dashboard/auto', '/dashboard/auto/registration');
}

// ── Insurance ─────────────────────────────────────────────────────────────────
export async function savePolicyAction(fd: FormData) {
  const { familyId, userId, supabase } = await ctx();
  const id = str(fd, 'id');
  // `status` is not the "Active policy" checkbox — that is `is_active`, sent on
  // every save. The policy form has no status field at all, so defaulting a
  // missing one to 'active' on an edit put every edited policy back to active,
  // whatever it held (a premium corrected on a cancelled policy un-cancelled
  // it). The default belongs to a new policy only; an edit writes a status
  // only when one was actually sent.
  const status = str(fd, 'status');
  const row = {
    vehicle_id: str(fd, 'vehicle_id'), provider: str(fd, 'provider'), policy_number: str(fd, 'policy_number'),
    naic: str(fd, 'naic'), coverage_summary: str(fd, 'coverage_summary'), liability_limits: str(fd, 'liability_limits'),
    deductible_collision: num(fd, 'deductible_collision'), deductible_comprehensive: num(fd, 'deductible_comprehensive'),
    agent_name: str(fd, 'agent_name'), agent_phone: str(fd, 'agent_phone'), claims_phone: str(fd, 'claims_phone'),
    roadside_phone: str(fd, 'roadside_phone'), effective_on: str(fd, 'effective_on'), expires_on: str(fd, 'expires_on'),
    premium: num(fd, 'premium'), premium_period: str(fd, 'premium_period'), is_active: fd.get('is_active') === 'on',
    ...(id && status === null ? {} : { status: status ?? 'active' }), notes: str(fd, 'notes'), updated_by: userId,
  };
  await saveRow(supabase, 'auto_insurance_policies', id, row, familyId, userId, 'Could not save that policy.');
  revalidate('/dashboard/auto', '/dashboard/auto/insurance');
}
export async function deletePolicyAction(id: string) {
  const { familyId, userId, supabase } = await ctx();
  await softDelete(supabase, 'auto_insurance_policies', id, familyId, userId);
  revalidate('/dashboard/auto', '/dashboard/auto/insurance');
}

// ── Rentals ───────────────────────────────────────────────────────────────────
export async function saveRentalAction(fd: FormData) {
  const t = await getTranslations();
  const { familyId, userId, supabase, tz } = await ctx();
  const id = str(fd, 'id');
  // A `datetime-local` reading has no zone. Written raw to a timestamptz it was
  // read in the database session's zone (UTC), so a 1am New York pickup was
  // stored as 01:00Z and shown on the day before. It is the FAMILY's wall time.
  //
  // The converter answers null both for a blank field and for one that names
  // no instant (30 February, 25:00), and the second was written as the first:
  // an edit carrying a malformed time cleared the pickup it was meant to change.
  // Blank still clears; a filled-in value that does not convert is refused
  // before anything is written.
  const pickupTyped = str(fd, 'pickup_at');
  const pickupAt = datetimeLocalToInstant(pickupTyped, tz);
  if (pickupTyped !== null && pickupAt === null) throw refusalError(t('actions.thatPickupTimeCouldNotBeRead'), 'invalid');
  const returnTyped = str(fd, 'return_at');
  const returnAt = datetimeLocalToInstant(returnTyped, tz);
  if (returnTyped !== null && returnAt === null) throw refusalError(t('actions.thatReturnTimeCouldNotBeRead'), 'invalid');
  const row = {
    company: str(fd, 'company'), confirmation_number: str(fd, 'confirmation_number'), pickup_location: str(fd, 'pickup_location'),
    dropoff_location: str(fd, 'dropoff_location'),
    pickup_at: pickupAt, return_at: returnAt,
    vehicle_desc: str(fd, 'vehicle_desc'), daily_rate: num(fd, 'daily_rate'), total_cost: num(fd, 'total_cost'),
    coverage: str(fd, 'coverage'), status: str(fd, 'status') ?? 'upcoming', notes: str(fd, 'notes'), updated_by: userId,
  };
  await saveRow(supabase, 'rental_cars', id, row, familyId, userId, 'Could not save that rental.');
  revalidate('/dashboard/auto', '/dashboard/auto/rentals');
}
export async function deleteRentalAction(id: string) {
  const { familyId, userId, supabase } = await ctx();
  await softDelete(supabase, 'rental_cars', id, familyId, userId);
  revalidate('/dashboard/auto', '/dashboard/auto/rentals');
}

// ── Service log ───────────────────────────────────────────────────────────────
function sameVehicleReference(received: unknown, requested: string): boolean {
  if (typeof received !== 'string' || !received.trim()) return false;
  if (received === requested) return true;
  // PostgreSQL returns canonical UUID text for these accepted input spellings.
  // Compare identities without rewriting the submitted query or payload.
  const uuid = /^(?:\{[0-9a-f]{4}(?:-?[0-9a-f]{4}){7}\}|[0-9a-f]{4}(?:-?[0-9a-f]{4}){7})$/i;
  return uuid.test(received) && uuid.test(requested)
    && received.replace(/[{}-]/g, '').toLowerCase() === requested.replace(/[{}-]/g, '').toLowerCase();
}

export async function saveAutoServiceAction(fd: FormData) {
  const t = await getTranslations();
  const { familyId, userId, supabase, todayKey } = await ctx();
  const vehicleId = str(fd, 'vehicle_id');
  const mileage = num(fd, 'mileage');
  // An odometer reading is never negative; -5 was stored and then copied onto
  // the vehicle.
  if (mileage != null && mileage < 0) throw refusalError(t('actions.aMileageCannotBeNegative'), 'invalid');
  // The child row's family and single-ID FK do not establish the vehicle's family.
  // Admit an explicit parent before saving, including records with no odometer reading.
  if (vehicleId !== null) {
    let admitted = false;
    try {
      const { data: vehicle, error: vehicleError } = await supabase.from('vehicles')
        .select('id, family_id').eq('id', vehicleId).eq('family_id', familyId).maybeSingle();
      admitted = !vehicleError && !!vehicle && typeof vehicle === 'object' && !Array.isArray(vehicle)
        && sameVehicleReference(vehicle.id, vehicleId) && sameVehicleReference(vehicle.family_id, familyId);
    } catch { /* An uncertain parent lookup cannot authorize a write. */ }
    if (!admitted) throw refusalError(t('actions.couldNotSaveThatService'), 'notSaved');
  }
  const { error } = await supabase.from('auto_service_records').insert({
    family_id: familyId, vehicle_id: vehicleId, title: str(fd, 'title') ?? 'Service',
    service_date: str(fd, 'service_date') ?? todayKey,
    provider: str(fd, 'provider'), cost: num(fd, 'cost'), mileage, description: str(fd, 'description'),
    next_due_on: str(fd, 'next_due_on'), next_due_mileage: num(fd, 'next_due_mileage'), created_by: userId,
  });
  if (error) throw refusalError(describeActionError(error, t('actions.couldNotSaveThatService')), refusalForError(error));
  // Keep the vehicle odometer fresh — best-effort (the record is already saved),
  // but log a failure so a broken update is observable, not silently ignored.
  if (vehicleId && mileage != null) {
    // Only FORWARD. Logging last spring's oil change at 30,000 mi on a car that
    // now reads 52,000 used to set the odometer back to 30,000; a back-dated or
    // simply older record is history, not a new reading. The vehicle is read
    // first so a missing one is still told apart from a lower reading, and the
    // write repeats the condition so a concurrent higher reading is not lost.
    const { data: vehicle, error: vehicleReadError } = await supabase.from('vehicles')
      .select('id, mileage').eq('id', vehicleId).eq('family_id', familyId).maybeSingle();
    if (vehicleReadError || !vehicle) {
      console.error('[auto] vehicle odometer read failed', {
        familyId, vehicleId, error: vehicleReadError?.message ?? 'no such vehicle',
      });
    } else if (vehicle.mileage == null || mileage > vehicle.mileage) {
      // The log said it was here so a broken update would be observable — but only
      // an ERROR reached it, and the commonest way this write does nothing is a
      // vehicle id that matches no row in this family. Confirmed for the LOG, not
      // for a bail: the service record is already saved and the caller must not be
      // failed for it. Audit C1-S9-60.
      const { data: odoUpdated, error: odoError } = await supabase.from('vehicles')
        .update({ mileage }).eq('id', vehicleId).eq('family_id', familyId)
        .or(`mileage.is.null,mileage.lt.${mileage}`).select('id');
      if (odoError || wroteNoRows(odoUpdated)) {
        console.error('[auto] vehicle odometer update failed', {
          familyId, vehicleId, error: odoError?.message ?? 'no rows updated',
        });
      }
    }
  }
  revalidate('/dashboard/auto', '/dashboard/auto/service');
}
export async function deleteAutoServiceAction(id: string) {
  const { familyId, userId, supabase } = await ctx();
  await softDelete(supabase, 'auto_service_records', id, familyId, userId);
  revalidate('/dashboard/auto', '/dashboard/auto/service');
}
