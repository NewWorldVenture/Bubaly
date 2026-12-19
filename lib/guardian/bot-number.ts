// lib/guardian/bot-number.ts — a real phone number for one family member's bot.
//
// Every member's bot answers on its own number (`guardian_member_profiles.
// guardian_phone`), and the Guardian webhooks find the member by that number.
// Until now the numbers were typed in by hand and stayed demo numbers. This is
// the one-click purchase that replaces typing: search, buy with the webhooks
// already pointed at Guardian, save it on the member's profile.
//
// ── Two switches, on purpose ───────────────────────────────────────────────
//
// A purchase is real money that recurs every month from the moment it succeeds,
// and it is the OWNER's Twilio account that pays, for every family on the
// platform. So adding Twilio keys is not enough: purchases also need
// GUARDIAN_BOT_NUMBER_PURCHASES=on. Keys alone keep everything as it was.
// Releasing a number stops spending, so it needs the keys only.
//
// ── Why a journal ──────────────────────────────────────────────────────────
//
// guardian_member_profiles has no column for the provider's number id, and a
// purchase can succeed at Twilio while its answer never reaches us (the 15 s
// deadline, a function killed mid-request). Without a record of what we TRIED
// to buy, that number keeps billing and keeps posting to our webhooks with
// nothing able to name it, and the parent's retry buys a second one.
//
// So every purchase is written down BEFORE it is made, in the Guardian audit log
// (service-role-write, readable by the family): `bot_number.buying` with the
// number about to be bought, then `bot_number.bought` once it is on the profile,
// or `bot_number.not_kept` once it is given back or proved never bought. A retry
// first settles every `buying` entry that has neither: it asks Twilio whether
// this account owns that number and, if it does, keeps it instead of buying
// another. The same journal is what tells a number Bubaly bought from one a
// parent typed in, so a release can never give back a number that is not ours
// to give back (the account's main number, a family's Contact Center number).

import 'server-only';
import type { createServiceClient } from '@/lib/supabase/server';
import { appBaseUrl } from '@/lib/server/app-url';
import {
  findOwnedNumberSid,
  isTwilioConfigured,
  provisionNumber,
  releaseNumber,
  searchAvailableNumber,
} from '@/lib/guardian/twilio';

type Admin = ReturnType<typeof createServiceClient>;

/** The deliberate second switch. Only the exact value `on` turns purchases on. */
export const BOT_NUMBER_PURCHASE_SWITCH = 'GUARDIAN_BOT_NUMBER_PURCHASES';

/** How many bought bot numbers one family may hold unless the owner says otherwise. */
export const DEFAULT_BOT_NUMBERS_PER_FAMILY = 8;

/** The audit-log entity type the purchase journal is written under. */
export const BOT_NUMBER_JOURNAL_ENTITY = 'guardian_bot_number';
const JOURNAL_ENTITY = BOT_NUMBER_JOURNAL_ENTITY;
type JournalAction = 'bot_number.buying' | 'bot_number.bought' | 'bot_number.not_kept' | 'bot_number.released';
const JOURNAL_ACTIONS: readonly JournalAction[] = ['bot_number.buying', 'bot_number.bought', 'bot_number.not_kept', 'bot_number.released'];

export type BotNumberFailure =
  /** Purchases are not switched on (or Twilio is not configured): nothing happened. */
  | 'demo'
  | 'invalid_area_code'
  | 'already_has_number'
  | 'family_limit'
  | 'none_available'
  | 'provider_error'
  | 'save_failed'
  | 'read_failed'
  /** Release: the member has no number. */
  | 'no_number'
  /** Release: the number was typed in by hand, or is not one Bubaly bought for this member. */
  | 'not_bought_by_bubaly';

export type BotNumberResult = { ok: true; phoneNumber: string } | { ok: false; reason: BotNumberFailure };

/** True only when Twilio is configured AND the owner has switched purchases on. */
export function botNumberPurchasesEnabled(): boolean {
  return isTwilioConfigured() && (process.env[BOT_NUMBER_PURCHASE_SWITCH] ?? '').trim() === 'on';
}

/** Releasing stops spending, so it needs the keys and nothing more. */
export function botNumberReleasesEnabled(): boolean {
  return isTwilioConfigured();
}

/** Where a bot number's calls and texts go: the Guardian inbound routes. */
export function guardianWebhookUrls(): { voiceUrl: string; smsUrl: string } {
  const base = appBaseUrl();
  return { voiceUrl: `${base}/api/guardian/inbound/voice`, smsUrl: `${base}/api/guardian/inbound/sms` };
}

function familyLimit(): number {
  const raw = Number.parseInt((process.env.GUARDIAN_BOT_NUMBERS_PER_FAMILY ?? '').trim(), 10);
  return Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_BOT_NUMBERS_PER_FAMILY;
}

// ─── The journal ────────────────────────────────────────────────────────────

export type BotNumberJournalRow = { entity_id?: unknown; action?: unknown; detail?: unknown; created_at?: unknown };
type JournalEvent = { memberId: string; action: JournalAction; phoneNumber: string };

function toEvents(rows: BotNumberJournalRow[]): JournalEvent[] {
  const events: JournalEvent[] = [];
  for (const row of rows) {
    const action = row.action as JournalAction;
    const detail = row.detail as { phone_number?: unknown } | null;
    if (typeof row.entity_id !== 'string' || !JOURNAL_ACTIONS.includes(action)) continue;
    if (!detail || typeof detail.phone_number !== 'string' || !detail.phone_number) continue;
    events.push({ memberId: row.entity_id, action, phoneNumber: detail.phone_number });
  }
  return events;
}

/**
 * True when Bubaly bought (or set out to buy) this number for this member. A
 * number with no such entry was typed in by hand: a demo number, a member's own
 * mobile, the account's main number. Exported for the settings page, which
 * reads the same rows through the parent's session.
 */
export function wasBoughtByBubaly(rows: BotNumberJournalRow[], memberId: string, phoneNumber: string | null | undefined): boolean {
  if (!phoneNumber) return false;
  return toEvents(rows).some((e) => e.memberId === memberId && e.phoneNumber === phoneNumber
    && (e.action === 'bot_number.buying' || e.action === 'bot_number.bought'));
}

/**
 * Purchases that were started for this member and never settled either way.
 * Counted rather than replayed in order: two entries written in the same
 * millisecond have no order to rely on.
 */
function unsettledPurchases(events: JournalEvent[], memberId: string): string[] {
  const open = new Map<string, number>();
  for (const e of events) {
    if (e.memberId !== memberId) continue;
    const step = e.action === 'bot_number.buying' ? 1
      : e.action === 'bot_number.bought' || e.action === 'bot_number.not_kept' ? -1 : 0;
    open.set(e.phoneNumber, (open.get(e.phoneNumber) ?? 0) + step);
  }
  return [...open].filter(([, n]) => n > 0).map(([phone]) => phone);
}

/**
 * The member's current bot number when Bubaly bought it, else null. Read through
 * whichever client the caller holds: the journal is readable by the family, so
 * the parent's own session can see it.
 */
export async function boughtBotNumberOf(
  client: Admin, familyId: string, memberId: string,
): Promise<{ ok: true; phone: string | null } | { ok: false; error: unknown }> {
  const profile = await client.from('guardian_member_profiles')
    .select('guardian_phone').eq('family_id', familyId).eq('member_id', memberId).maybeSingle();
  if (profile.error) return { ok: false, error: profile.error };
  const current = (profile.data as { guardian_phone?: unknown } | null)?.guardian_phone;
  if (typeof current !== 'string' || !current) return { ok: true, phone: null };
  const journal = await client.from('guardian_audit_log')
    .select('entity_id, action, detail')
    .eq('family_id', familyId).eq('entity_type', BOT_NUMBER_JOURNAL_ENTITY).eq('entity_id', memberId)
    .limit(1000);
  if (journal.error || !Array.isArray(journal.data)) return { ok: false, error: journal.error ?? new Error('No bot number journal') };
  return { ok: true, phone: wasBoughtByBubaly(journal.data as BotNumberJournalRow[], memberId, current) ? current : null };
}

async function readJournal(admin: Admin, familyId: string): Promise<{ ok: true; rows: BotNumberJournalRow[] } | { ok: false }> {
  const { data, error } = await admin.from('guardian_audit_log')
    .select('entity_id, action, detail, created_at')
    .eq('family_id', familyId)
    .eq('entity_type', JOURNAL_ENTITY)
    // Newest first, so the cap keeps the recent history.
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error || !Array.isArray(data)) {
    console.error('[guardian-bot-number] journal read failed', { familyId, error });
    return { ok: false };
  }
  return { ok: true, rows: data as BotNumberJournalRow[] };
}

async function journal(
  admin: Admin, familyId: string, memberId: string, action: JournalAction, phoneNumber: string, extra: Record<string, string> = {},
): Promise<boolean> {
  const { data, error } = await admin.from('guardian_audit_log').insert({
    family_id: familyId,
    actor: 'system',
    action,
    entity_type: JOURNAL_ENTITY,
    entity_id: memberId,
    detail: { phone_number: phoneNumber, ...extra },
  }).select('id');
  if (error || !Array.isArray(data) || data.length === 0) {
    console.error('[guardian-bot-number] journal write failed', { familyId, memberId, action, phoneNumber, error });
    return false;
  }
  return true;
}

// ─── The profile ────────────────────────────────────────────────────────────

async function readProfileNumber(admin: Admin, familyId: string, memberId: string): Promise<{ ok: true; exists: boolean; phone: string | null } | { ok: false }> {
  const { data, error } = await admin.from('guardian_member_profiles')
    .select('member_id, guardian_phone')
    .eq('family_id', familyId)
    .eq('member_id', memberId)
    .maybeSingle();
  if (error) {
    console.error('[guardian-bot-number] profile read failed', { familyId, memberId, error });
    return { ok: false };
  }
  const row = data as { member_id?: unknown; guardian_phone?: unknown } | null;
  const phone = typeof row?.guardian_phone === 'string' && row.guardian_phone.trim() ? row.guardian_phone.trim() : null;
  return { ok: true, exists: !!row, phone };
}

/**
 * Put the number on the member's profile — only if the profile still has none.
 * Not an upsert: an upsert would write over a number another click saved a
 * moment ago and leave that one billing with no member. True only when the row
 * came back holding this number.
 */
async function claimProfileNumber(admin: Admin, familyId: string, memberId: string, phoneNumber: string): Promise<boolean> {
  const current = await readProfileNumber(admin, familyId, memberId);
  if (!current.ok) return false;
  const write = current.exists
    ? admin.from('guardian_member_profiles').update({ guardian_phone: phoneNumber })
      .eq('family_id', familyId).eq('member_id', memberId).is('guardian_phone', null)
      .select('member_id, guardian_phone')
    : admin.from('guardian_member_profiles').insert({ family_id: familyId, member_id: memberId, guardian_phone: phoneNumber })
      .select('member_id, guardian_phone');
  const { data, error } = await write;
  if (error) {
    console.error('[guardian-bot-number] saving the number to the profile failed', { familyId, memberId, phoneNumber, error });
    return false;
  }
  return Array.isArray(data) && data.length === 1 && (data[0] as { guardian_phone?: unknown }).guardian_phone === phoneNumber;
}

/** Whether ANY profile, in any family, holds this number. */
async function numberIsHeld(admin: Admin, phoneNumber: string): Promise<boolean | null> {
  const { data, error } = await admin.from('guardian_member_profiles')
    .select('member_id').eq('guardian_phone', phoneNumber).limit(1);
  if (error || !Array.isArray(data)) return null;
  return data.length > 0;
}

/**
 * Give back a number this call bought and could not keep. Never one a profile
 * holds: two clicks can be offered the same first search result, and the number
 * the other click saved is not ours to release. Returns how it ended, for the
 * journal.
 */
async function giveBack(admin: Admin, phoneNumber: string, sid: string | null): Promise<'released' | 'held_elsewhere' | 'release_unconfirmed'> {
  const held = await numberIsHeld(admin, phoneNumber);
  if (held !== false) {
    if (held === null) console.error('[guardian-bot-number] could not check who holds a bought number; not releasing it', { phoneNumber });
    return held ? 'held_elsewhere' : 'release_unconfirmed';
  }
  try {
    const owned = sid ?? await findOwnedNumberSid(phoneNumber);
    if (!owned) return 'released';
    if (await releaseNumber(owned)) return 'released';
  } catch (e) {
    console.error('[guardian-bot-number] releasing an unsaved bot number failed', { phoneNumber }, e);
  }
  // Say which number, so it can be reconciled instead of billing in silence.
  console.error('[guardian-bot-number] a bought bot number was not saved and could not be released', { sid, phoneNumber });
  return 'release_unconfirmed';
}

/**
 * The number on the profile after a failed claim: ours (a concurrent retry of
 * this same purchase saved it first), someone else's, or none.
 */
async function settleFailedClaim(
  admin: Admin, familyId: string, memberId: string, bought: { phoneNumber: string; sid: string | null },
): Promise<BotNumberResult> {
  const now = await readProfileNumber(admin, familyId, memberId);
  if (now.ok && now.phone === bought.phoneNumber) {
    await journal(admin, familyId, memberId, 'bot_number.bought', bought.phoneNumber);
    return { ok: true, phoneNumber: bought.phoneNumber };
  }
  const outcome = await giveBack(admin, bought.phoneNumber, bought.sid);
  if (outcome !== 'release_unconfirmed') await journal(admin, familyId, memberId, 'bot_number.not_kept', bought.phoneNumber, { outcome });
  if (now.ok && now.phone) return { ok: false, reason: 'already_has_number' };
  return { ok: false, reason: 'save_failed' };
}

// ─── Buy ────────────────────────────────────────────────────────────────────

/**
 * Buy a real number for a member's bot and point its calls and texts at
 * Guardian. Never throws. Does nothing at all, not even a read, unless
 * purchases are switched on. The caller has already checked that the acting
 * person manages this family and that the member belongs to it.
 */
export async function provisionMemberBotNumber(
  admin: Admin, familyId: string, memberId: string, areaCode?: string,
): Promise<BotNumberResult> {
  if (!botNumberPurchasesEnabled()) return { ok: false, reason: 'demo' };
  const area = (areaCode ?? '').trim();
  if (area && !/^[2-9]\d{2}$/.test(area)) return { ok: false, reason: 'invalid_area_code' };

  const profile = await readProfileNumber(admin, familyId, memberId);
  if (!profile.ok) return { ok: false, reason: 'read_failed' };
  if (profile.phone) return { ok: false, reason: 'already_has_number' };

  const read = await readJournal(admin, familyId);
  if (!read.ok) return { ok: false, reason: 'read_failed' };
  const events = toEvents(read.rows);

  try {
    // 1. A purchase an earlier click started and never settled. If Twilio did
    //    create it, it is this member's number: keep it rather than buy again.
    for (const phoneNumber of unsettledPurchases(events, memberId)) {
      const sid = await findOwnedNumberSid(phoneNumber);
      if (!sid) {
        await journal(admin, familyId, memberId, 'bot_number.not_kept', phoneNumber, { outcome: 'not_bought' });
        continue;
      }
      if (await claimProfileNumber(admin, familyId, memberId, phoneNumber)) {
        await journal(admin, familyId, memberId, 'bot_number.bought', phoneNumber, { via: 'reconciled' });
        return { ok: true, phoneNumber };
      }
      return await settleFailedClaim(admin, familyId, memberId, { phoneNumber, sid });
    }

    // 2. The family's cap on bought numbers that are still in use.
    const familyProfiles = await admin.from('guardian_member_profiles')
      .select('member_id, guardian_phone').eq('family_id', familyId);
    if (familyProfiles.error || !Array.isArray(familyProfiles.data)) return { ok: false, reason: 'read_failed' };
    const inUse = (familyProfiles.data as { member_id?: unknown; guardian_phone?: unknown }[])
      .filter((p) => typeof p.member_id === 'string' && typeof p.guardian_phone === 'string'
        && wasBoughtByBubaly(read.rows, p.member_id, p.guardian_phone)).length;
    if (inUse >= familyLimit()) return { ok: false, reason: 'family_limit' };

    // 3. A fresh number.
    const candidate = await searchAvailableNumber(area || undefined);
    if (!candidate) return { ok: false, reason: 'none_available' };

    // Written down BEFORE it is bought. A purchase that cannot be recorded
    // cannot be found again if its answer is lost, so it is not made.
    if (!await journal(admin, familyId, memberId, 'bot_number.buying', candidate)) return { ok: false, reason: 'save_failed' };

    let bought: { phoneNumber: string; sid: string | null };
    try {
      const { voiceUrl, smsUrl } = guardianWebhookUrls();
      bought = await provisionNumber({
        phoneNumber: candidate, voiceUrl, smsUrl,
        // No person's name: the label is visible to anyone with console access.
        friendlyName: `Bubaly bot ${memberId.slice(0, 8)}`,
      });
    } catch (purchaseError) {
      // The answer was lost or refused. Ask whether the number is ours now.
      // If this lookup fails too, the `buying` entry stays open and the next
      // click settles it before it buys anything.
      console.error('[guardian-bot-number] purchase did not answer cleanly; checking whether it went through', { candidate }, purchaseError);
      const sid = await findOwnedNumberSid(candidate);
      if (!sid) {
        await journal(admin, familyId, memberId, 'bot_number.not_kept', candidate, { outcome: 'not_bought' });
        return { ok: false, reason: 'provider_error' };
      }
      bought = { phoneNumber: candidate, sid };
    }

    if (await claimProfileNumber(admin, familyId, memberId, bought.phoneNumber)) {
      await journal(admin, familyId, memberId, 'bot_number.bought', bought.phoneNumber);
      return { ok: true, phoneNumber: bought.phoneNumber };
    }
    return await settleFailedClaim(admin, familyId, memberId, bought);
  } catch (e) {
    console.error('[guardian-bot-number] buying a bot number failed', { familyId, memberId }, e);
    return { ok: false, reason: 'provider_error' };
  }
}

// ─── Release ────────────────────────────────────────────────────────────────

/**
 * Give a member's bought number back to Twilio, and take it off the profile
 * only once Twilio has confirmed it is gone. A number Bubaly did not buy for
 * this member is never released: it may be the account's main number or
 * another family's line, which this account also owns.
 */
export async function releaseMemberBotNumber(admin: Admin, familyId: string, memberId: string): Promise<BotNumberResult> {
  if (!botNumberReleasesEnabled()) return { ok: false, reason: 'demo' };

  const profile = await readProfileNumber(admin, familyId, memberId);
  if (!profile.ok) return { ok: false, reason: 'read_failed' };
  const phoneNumber = profile.phone;
  if (!phoneNumber) return { ok: false, reason: 'no_number' };
  if (phoneNumber === (process.env.TWILIO_PHONE_NUMBER ?? '').trim()) return { ok: false, reason: 'not_bought_by_bubaly' };

  const read = await readJournal(admin, familyId);
  if (!read.ok) return { ok: false, reason: 'read_failed' };
  if (!wasBoughtByBubaly(read.rows, memberId, phoneNumber)) return { ok: false, reason: 'not_bought_by_bubaly' };

  try {
    // Null means this account no longer owns it (released in the Twilio
    // console, say): the same end state as a confirmed release.
    const sid = await findOwnedNumberSid(phoneNumber);
    if (sid && !await releaseNumber(sid)) return { ok: false, reason: 'provider_error' };
  } catch (e) {
    console.error('[guardian-bot-number] releasing a bot number failed', { familyId, memberId, phoneNumber }, e);
    return { ok: false, reason: 'provider_error' };
  }

  await journal(admin, familyId, memberId, 'bot_number.released', phoneNumber);
  const { data, error } = await admin.from('guardian_member_profiles')
    .update({ guardian_phone: null })
    .eq('family_id', familyId).eq('member_id', memberId).eq('guardian_phone', phoneNumber)
    .select('member_id');
  if (error || !Array.isArray(data) || data.length === 0) {
    // Released, still shown. A retry finds it gone at Twilio and clears it.
    console.error('[guardian-bot-number] number released but not cleared from the profile', { familyId, memberId, phoneNumber, error });
    return { ok: false, reason: 'save_failed' };
  }
  return { ok: true, phoneNumber };
}
