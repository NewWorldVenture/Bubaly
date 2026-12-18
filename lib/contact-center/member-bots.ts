import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { createServiceClient } from '@/lib/supabase/server';
import { escapeLike } from '@/lib/supabase/escape-like';
import { toE164 } from './phone';
import {
  canMove, memberEmailAddress, memberTag, numberedTag, parseMemberRecipient,
  type IdentityKind, type IdentityStatus,
} from './member-address';
import { demoPhoneProvider, livePhoneProvider, type PhoneProvider } from '@/lib/telephony/provider';

// Each member's bot can have its own email address and phone number, beside the
// family's Chief of Staff address and number in family_contact_channels. These
// helpers keep three promises:
//   - nothing is shown as working until a provider confirms it,
//   - a demo address or number never reaches anyone,
//   - a message to one member's bot never lands in the family's shared inbox,
//   - but the Chief of Staff always hears who wrote to which bot.

type Admin = ReturnType<typeof createServiceClient>;
const db = (admin: Admin) => admin as unknown as SupabaseClient;

export type MemberIdentity = {
  id: string; family_id: string; member_id: string; kind: IdentityKind; address: string;
  provider: string; status: IdentityStatus; status_detail: string | null; confirmed_at: string | null;
};
const IDENTITY_COLUMNS = 'id,family_id,member_id,kind,address,provider,status,status_detail,confirmed_at';
const LIVE: IdentityStatus[] = ['demo', 'requested', 'provisioning', 'active'];

export class MemberBotError extends Error {
  constructor(readonly code: 'family_address_first' | 'not_a_member' | 'unavailable' | 'not_found' | 'not_allowed', message: string) {
    super(message);
  }
}

export async function listMemberIdentities(admin: Admin, familyId: string): Promise<MemberIdentity[]> {
  const { data, error } = await db(admin).from('member_bot_identities').select(IDENTITY_COLUMNS)
    .eq('family_id', familyId).in('status', LIVE).order('created_at');
  if (error) throw new MemberBotError('unavailable', 'Member bot addresses are unavailable');
  return (data ?? []) as MemberIdentity[];
}

/** Gives up the member's current address or number of this kind, if any. */
async function releaseSlot(admin: Admin, familyId: string, memberId: string, kind: IdentityKind, provider: PhoneProvider | null) {
  const { data, error } = await db(admin).from('member_bot_identities').select('id,status,provider,provider_ref')
    .eq('family_id', familyId).eq('member_id', memberId).eq('kind', kind).in('status', LIVE);
  if (error) throw new MemberBotError('unavailable', 'Member bot addresses are unavailable');
  for (const row of (data ?? []) as { id: string; status: IdentityStatus; provider: string; provider_ref: string | null }[]) {
    if (kind === 'phone' && row.provider_ref && provider && row.provider === provider.id) await provider.releaseNumber(row.provider_ref);
    // The status guard means a row another request already moved on is left
    // as that request set it, so an empty result is not a failure here.
    const released = await db(admin).from('member_bot_identities')
      .update({ status: 'released', released_at: new Date().toISOString() }).eq('id', row.id).eq('status', row.status)
      .select('id');
    if (released.error) throw new MemberBotError('unavailable', 'Could not release the old address');
  }
}

async function insertIdentity(admin: Admin, row: Record<string, unknown>): Promise<MemberIdentity | 'taken'> {
  const { data, error } = await db(admin).from('member_bot_identities').insert(row).select(IDENTITY_COLUMNS).single();
  if (error?.code === '23505') return 'taken';
  if (error || !data) throw new MemberBotError('unavailable', 'Could not save the address');
  return data as MemberIdentity;
}

/**
 * Gives a member's bot an email address or a phone number. `demo` makes one that
 * reaches nobody. `live` asks for a real one, which waits as `requested` or
 * `provisioning` until the provider confirms it.
 */
export async function requestMemberIdentity(admin: Admin, input: {
  familyId: string; memberId: string; kind: IdentityKind; mode: 'demo' | 'live'; requestedBy: string;
}): Promise<MemberIdentity> {
  const member = await db(admin).from('family_members').select('id,display_name,is_active')
    .eq('id', input.memberId).eq('family_id', input.familyId).maybeSingle();
  if (member.error) throw new MemberBotError('unavailable', 'Family members are unavailable');
  const found = member.data as { id: string; display_name: string; is_active: boolean } | null;
  if (!found || found.is_active === false) throw new MemberBotError('not_a_member', 'That person is not in this family');
  const provider = input.kind === 'phone' && input.mode === 'live' ? livePhoneProvider() : null;
  await releaseSlot(admin, input.familyId, input.memberId, input.kind, provider);
  const base = { family_id: input.familyId, member_id: input.memberId, kind: input.kind, requested_by: input.requestedBy };

  if (input.kind === 'email') {
    const channel = await db(admin).from('family_contact_channels').select('email_local')
      .eq('family_id', input.familyId).maybeSingle();
    if (channel.error) throw new MemberBotError('unavailable', 'The family address is unavailable');
    const local = (channel.data as { email_local: string | null } | null)?.email_local;
    if (!local) throw new MemberBotError('family_address_first', 'Set up the family address first');
    const tag = memberTag(found.display_name);
    for (let attempt = 1; attempt <= 9; attempt += 1) {
      const saved = await insertIdentity(admin, {
        ...base, address: memberEmailAddress(local, numberedTag(tag, attempt)),
        ...(input.mode === 'demo'
          ? { provider: 'demo', status: 'demo' }
          // Family mail reaches Bubaly through the domain's catch-all route. The
          // address works once a real message arrives through it.
          : { provider: 'bubaly-mail', status: 'provisioning', status_detail: 'Waiting for the first message to arrive' }),
      });
      if (saved !== 'taken') return saved;
    }
    throw new MemberBotError('unavailable', 'Could not find a free address');
  }

  if (input.mode === 'demo') {
    const saved = await insertIdentity(admin, { ...base, address: demoPhoneProvider.number(input.memberId), provider: 'demo', status: 'demo' });
    if (saved === 'taken') throw new MemberBotError('unavailable', 'Could not save the number');
    return saved;
  }
  if (!provider) {
    const saved = await insertIdentity(admin, { ...base, address: `pending:${input.memberId}`, provider: 'unassigned', status: 'requested',
      status_detail: 'No phone provider is set up yet' });
    if (saved === 'taken') throw new MemberBotError('unavailable', 'Could not save the request');
    return saved;
  }
  const result = await provider.requestNumber({ familyId: input.familyId, memberId: input.memberId });
  const saved = await insertIdentity(admin, result.kind === 'provisioning'
    ? { ...base, address: result.number, provider: provider.id, provider_ref: result.providerRef, status: 'provisioning' }
    : { ...base, address: `pending:${input.memberId}`, provider: provider.id, status: 'failed', status_detail: result.reason.slice(0, 300) });
  if (saved === 'taken') throw new MemberBotError('unavailable', 'That number is already in use');
  return saved;
}

/** Gives up one identity. The family's parents, or the member themselves. */
export async function releaseMemberIdentity(admin: Admin, familyId: string, identityId: string) {
  const { data, error } = await db(admin).from('member_bot_identities').select('id,member_id,kind')
    .eq('id', identityId).eq('family_id', familyId).in('status', LIVE).maybeSingle();
  if (error) throw new MemberBotError('unavailable', 'Member bot addresses are unavailable');
  const row = data as { id: string; member_id: string; kind: IdentityKind } | null;
  if (!row) throw new MemberBotError('not_found', 'That address is not in use');
  await releaseSlot(admin, familyId, row.member_id, row.kind, row.kind === 'phone' ? livePhoneProvider() : null);
  return row;
}

/** Moves an identity on, refusing any step the lifecycle does not allow. */
async function move(admin: Admin, identity: { id: string; status: IdentityStatus }, to: IdentityStatus, extra: Record<string, unknown> = {}) {
  if (!canMove(identity.status, to)) return false;
  // Guarded on the status it was read in: true only when this call moved it.
  const { data, error } = await db(admin).from('member_bot_identities').update({ status: to, ...extra })
    .eq('id', identity.id).eq('status', identity.status).select('id');
  return !error && (data ?? []).length > 0;
}

export type MemberRouting =
  | { kind: 'none' }
  | { kind: 'filed'; memberId: string; familyId: string; inserted: boolean }
  | { kind: 'dropped'; reason: 'unknown_member_address' | 'demo' }
  | { kind: 'error' };

/**
 * Files an inbound message for a member's bot. `none` means the recipient is not
 * a member address or number, and the family's own routing takes over. A member
 * email address that matches no live member bot is dropped, never handed to the
 * family's shared inbox. The first authenticated message through a
 * `provisioning` identity is the provider's confirmation that it works.
 */
export async function routeMemberBotMessage(admin: Admin, message: {
  channel: 'email' | 'sms'; to: string; from: string | null; subject?: string | null; body: string; providerRef: string | null;
}): Promise<MemberRouting> {
  let address: string;
  if (message.channel === 'email') {
    const recipient = parseMemberRecipient(message.to);
    if (!recipient) return { kind: 'none' };
    address = recipient.address;
  } else {
    // A member number can only exist through a live phone provider. Without one
    // there is nothing to look up, and the family's routing runs as before.
    if (!livePhoneProvider()) return { kind: 'none' };
    const number = toE164(message.to);
    if (!number) return { kind: 'none' };
    address = number;
  }
  const kind: IdentityKind = message.channel === 'email' ? 'email' : 'phone';
  const { data, error } = await db(admin).from('member_bot_identities')
    .select('id,family_id,member_id,status,provider_ref').eq('kind', kind).ilike('address', escapeLike(address))
    .in('status', ['demo', 'provisioning', 'active']).limit(2);
  if (error) return { kind: 'error' };
  const rows = (data ?? []) as { id: string; family_id: string; member_id: string; status: IdentityStatus; provider_ref: string | null }[];
  const live = rows.filter(row => row.status !== 'demo');
  if (live.length !== 1) {
    if (message.channel === 'sms' && rows.length === 0) return { kind: 'none' };
    return { kind: 'dropped', reason: rows.length && !live.length ? 'demo' : 'unknown_member_address' };
  }
  const identity = live[0];
  const providerRef = message.providerRef ? `${identity.id}:${message.providerRef}`.slice(0, 300) : null;
  const filed = await db(admin).from('member_bot_inbox').upsert({
    family_id: identity.family_id, member_id: identity.member_id, identity_id: identity.id, channel: message.channel,
    from_addr: message.from?.slice(0, 320) ?? null, to_addr: address,
    subject: message.subject?.slice(0, 500) ?? null, body: message.body.slice(0, 20000) || '(no content)',
    provider_ref: providerRef,
  }, { onConflict: 'channel,provider_ref', ignoreDuplicates: true }).select('id');
  if (filed.error) return { kind: 'error' };
  let inboxId = ((filed.data ?? []) as { id: string }[])[0]?.id;
  if (!inboxId && providerRef) {
    // A redelivery files nothing new; its report may still be missing.
    const earlier = await db(admin).from('member_bot_inbox').select('id')
      .eq('channel', message.channel).eq('provider_ref', providerRef).limit(1);
    if (earlier.error) return { kind: 'error' };
    inboxId = ((earlier.data ?? []) as { id: string }[])[0]?.id;
  }
  if (inboxId) {
    // Report up to the Chief of Staff: who wrote to which member's bot, never
    // what they said. If this write fails the webhook answers 503, and the
    // provider's redelivery files the report against the same inbox row.
    const reported = await db(admin).from('chief_of_staff_reports').upsert({
      family_id: identity.family_id, member_id: identity.member_id, inbox_id: inboxId,
      channel: message.channel, from_addr: message.from?.slice(0, 320) ?? null,
    }, { onConflict: 'inbox_id', ignoreDuplicates: true });
    if (reported.error) return { kind: 'error' };
  }
  if (identity.status === 'provisioning') {
    // A number keeps its provider's reference for release; an address records
    // the delivery that confirmed it.
    await move(admin, identity, 'active', {
      confirmed_at: new Date().toISOString(), status_detail: null,
      provider_ref: identity.provider_ref ?? `confirmed-by-delivery:${message.providerRef ?? 'inbound'}`.slice(0, 200),
    });
  }
  return { kind: 'filed', memberId: identity.member_id, familyId: identity.family_id, inserted: (filed.data ?? []).length > 0 };
}
