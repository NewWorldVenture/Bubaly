// lib/helpers/load-card.ts — reads one helper card for one pass (server only).
//
// The caller (lib/helpers/server.ts gateHelperPass) has already matched the
// token's hash and checked the window. This reads with the service role, so it
// is the boundary: every query is pinned to the pass's family, child rows to
// the pass's covered members, and a table is not read at all when the pass
// does not carry the section that needs it. lib/helpers/card.ts then narrows
// what was read to the card.
//
// A failed read throws: the routes answer "unavailable" rather than show a
// card with, say, the allergies quietly missing.
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { expandEventsInZone } from '@/lib/calendar/recurrence';
import { buildHelperCard, type CardRows } from './card';
import type { HelperPassRow } from './pass';
import type { HelperCard } from './types';

type Result<T> = { data: T[] | null; error: unknown };
type EventRow = {
  id: string; title: string; starts_at: string; ends_at: string | null; location: string | null;
  assignee_id: string | null; recurrence: string; recurrence_until: string | null;
};

async function rowsOf<T>(q: PromiseLike<Result<T>>, what: string): Promise<T[]> {
  const { data, error } = await q;
  if (error) throw new Error(`helper card: ${what} read failed`);
  return data ?? [];
}

function none<T>(): Promise<T[]> {
  return Promise.resolve([]);
}

/** A uuid nobody has: keeps `.in()` valid when a pass covers no one. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

/**
 * Reads exactly what `pass.sections` allows, for `pass.covered_member_ids`
 * only, inside the pass window. `db` is the service-role client: the caller
 * has already checked the token and that the pass is usable.
 */
export async function loadHelperCard(db: SupabaseClient, pass: HelperPassRow, now: Date = new Date()): Promise<HelperCard> {
  const has = new Set(pass.sections);
  const fam = pass.family_id;
  const covered = pass.covered_member_ids.length ? pass.covered_member_ids : [NOBODY];

  const { data: family, error: familyError } = await db
    .from('families').select('name, timezone, address').eq('id', fam).maybeSingle();
  if (familyError || !family) throw new Error('helper card: family read failed');

  const [members, medical, medications, bedtimes, contacts, plans, householdInfo, pets, events] = await Promise.all([
    rowsOf<CardRows['members'][number]>(
      db.from('family_members').select('id, display_name, role, birthday, phone, is_active').eq('family_id', fam).eq('is_active', true),
      'members'),
    has.has('allergies') || has.has('conditions')
      ? rowsOf<CardRows['medical'][number]>(
        db.from('medical_profiles').select('member_id, allergies, conditions').eq('family_id', fam).in('member_id', covered),
        'medical')
      : none<CardRows['medical'][number]>(),
    has.has('medications')
      ? rowsOf<CardRows['medications'][number]>(
        db.from('medications').select('id, member_id, name, dosage, instructions, is_active')
          .eq('family_id', fam).eq('is_active', true).in('member_id', covered),
        'medications')
      : none<CardRows['medications'][number]>(),
    has.has('bedtime')
      ? rowsOf<CardRows['bedtimes'][number]>(
        db.from('bedtime_routines').select('member_id, target_bedtime, wind_down_min, steps, notes, is_active, days_of_week')
          .eq('family_id', fam).eq('is_active', true).in('member_id', covered),
        'bedtimes')
      : none<CardRows['bedtimes'][number]>(),
    rowsOf<CardRows['contacts'][number]>(
      db.from('family_emergency_contacts').select('member_id, name, relationship, phone, can_pickup, priority, status')
        .eq('family_id', fam).order('priority', { ascending: true }).limit(40),
      'contacts'),
    rowsOf<CardRows['plans'][number]>(
      db.from('family_emergency_plans').select('title, instructions, safe_location, is_active, status')
        .eq('family_id', fam).eq('is_active', true).limit(20),
      'plans'),
    has.has('house_notes') || has.has('wifi') || has.has('access_codes')
      ? rowsOf<CardRows['householdInfo'][number]>(
        db.from('household_info').select('category, label, value, note, is_sensitive, sort').eq('family_id', fam).limit(200),
        'household info')
      : none<CardRows['householdInfo'][number]>(),
    has.has('pets')
      ? rowsOf<CardRows['pets'][number]>(
        db.from('pets').select('name, species, notes, is_active').eq('family_id', fam).eq('is_active', true).limit(20),
        'pets')
      : none<CardRows['pets'][number]>(),
    has.has('schedule') && pass.covered_member_ids.length
      ? rowsOf<EventRow>(
        db.from('calendar_events')
          .select('id, title, starts_at, ends_at, location, assignee_id, recurrence, recurrence_until')
          .eq('family_id', fam)
          .in('assignee_id', pass.covered_member_ids)
          .lt('starts_at', pass.ends_at)
          .limit(300),
        'events')
      : none<EventRow>(),
  ]);

  const medicationSchedules = medications.length
    ? await rowsOf<CardRows['medicationSchedules'][number]>(
      db.from('medication_schedules').select('medication_id, time_of_day, ends_on')
        .eq('family_id', fam).in('medication_id', medications.map((m) => m.id)),
      'medication schedules')
    : [];

  const occurrences = events.length
    ? expandEventsInZone(events, new Date(pass.starts_at), new Date(pass.ends_at), family.timezone || 'UTC', true)
    : [];

  return buildHelperCard(pass, {
    family: { name: family.name, timezone: family.timezone, address: family.address ?? null },
    members, medical, medications, medicationSchedules, bedtimes, contacts, plans, householdInfo, pets,
    events: occurrences,
  }, now);
}
