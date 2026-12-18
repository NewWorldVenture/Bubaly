import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { channelAddress } from '@/lib/contact-center/address';
import {
  listMemberIdentities, MemberBotError, releaseMemberIdentity, requestMemberIdentity,
} from '@/lib/contact-center/member-bots';
import { FAMILY_EMAIL_MIN_PLAN_LEVEL } from '@/lib/constants/plans';
import type { MemberRole } from '@/lib/constants/roles';
import { readBoundedRequestJson, MAX_SMALL_JSON_BYTES } from '@/lib/server/bounded-request-body';
import { resolveFamilyPlanLevel } from '@/lib/server/plan';
import { getUserContext } from '@/lib/supabase/auth';
import { createServiceClient } from '@/lib/supabase/server';
import { settleAll } from '@/lib/supabase/settle';

export const runtime = 'nodejs';

const noStore = { 'cache-control': 'no-store' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Caller = { userId: string; familyId: string; memberId: string; role: MemberRole };

async function caller(): Promise<Caller | null> {
  const context = await getUserContext();
  if (!context || 'needsFamily' in context) return null;
  return { userId: context.user.id, familyId: context.active.familyId, memberId: context.active.member.id, role: context.active.role };
}

/** A parent manages every member's bot. An adult manages their own. Teens and
 * children ask a parent, so nothing reaches a minor's bot without one. */
function mayManage(who: Caller, memberId: string) {
  return who.role === 'parent' || (who.role === 'adult' && who.memberId === memberId);
}

function failure(error: unknown) {
  if (error instanceof MemberBotError) {
    const status = error.code === 'unavailable' ? 503 : error.code === 'not_found' ? 404 : 409;
    return NextResponse.json({ ok: false, code: error.code }, { status, headers: noStore });
  }
  return NextResponse.json({ ok: false, code: 'unavailable' }, { status: 503, headers: noStore });
}

/** The family's Chief of Staff address and number, and each member bot's own. */
export async function GET() {
  const who = await caller();
  if (!who) return NextResponse.json({ ok: false, code: 'unauthenticated' }, { status: 401, headers: noStore });
  try {
    const admin = createServiceClient();
    const [channel, members] = await settleAll([
      admin.from('family_contact_channels').select('email_local,phone_number,provisioning_status').eq('family_id', who.familyId).maybeSingle(),
      admin.from('family_members').select('id,display_name,role').eq('family_id', who.familyId).eq('is_active', true).order('created_at'),
    ]);
    if (channel.error || members.error) throw new Error('Family context unavailable');
    const identities = await listMemberIdentities(admin, who.familyId);
    // The family's adults see every member's address, as they see the family's.
    // Teens and children see their own.
    const seesAll = who.role === 'parent' || who.role === 'adult';
    const visible = (members.data ?? []).filter(member => seesAll || member.id === who.memberId);
    return NextResponse.json({
      ok: true,
      chiefOfStaff: {
        email: channelAddress(channel.data?.email_local),
        phone: channel.data?.phone_number ?? null,
        phoneStatus: channel.data?.provisioning_status ?? 'unprovisioned',
      },
      members: visible.map(member => ({
        id: member.id, name: member.display_name, role: member.role, canChange: mayManage(who, member.id),
        identities: identities.filter(identity => identity.member_id === member.id).map(identity => ({
          id: identity.id, kind: identity.kind, status: identity.status, detail: identity.status_detail,
          // A placeholder for a number not yet assigned is not an address to show.
          address: identity.address.startsWith('pending:') ? null : identity.address,
        })),
      })),
    }, { headers: noStore });
  } catch (error) {
    return failure(error);
  }
}

/** `{ action: 'request', memberId, kind, mode }` or `{ action: 'release', identityId }`. */
export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return NextResponse.json({ ok: false, code: 'cross_site' }, { status: 403, headers: noStore });
  const who = await caller();
  if (!who) return NextResponse.json({ ok: false, code: 'unauthenticated' }, { status: 401, headers: noStore });
  const parsed = await readBoundedRequestJson(request, MAX_SMALL_JSON_BYTES);
  const value = parsed.ok ? parsed.value : null;
  const body = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const unreadable = NextResponse.json({ ok: false, code: 'unreadable' }, { status: 400, headers: noStore });
  if (!body) return unreadable;
  const admin = createServiceClient();
  try {
    if (body.action === 'request') {
      const { memberId, kind, mode } = body;
      if (typeof memberId !== 'string' || !UUID.test(memberId) || (kind !== 'email' && kind !== 'phone') || (mode !== 'demo' && mode !== 'live')) return unreadable;
      if (!mayManage(who, memberId)) return NextResponse.json({ ok: false, code: 'not_allowed' }, { status: 403, headers: noStore });
      if (mode === 'live' && await resolveFamilyPlanLevel(admin, who.familyId) < FAMILY_EMAIL_MIN_PLAN_LEVEL) {
        return NextResponse.json({ ok: false, code: 'plan' }, { status: 402, headers: noStore });
      }
      const identity = await requestMemberIdentity(admin, { familyId: who.familyId, memberId, kind, mode, requestedBy: who.userId });
      return NextResponse.json({ ok: true, identity: { id: identity.id, kind: identity.kind, status: identity.status, detail: identity.status_detail,
        address: identity.address.startsWith('pending:') ? null : identity.address } }, { headers: noStore });
    }
    if (body.action === 'release') {
      const { identityId } = body;
      if (typeof identityId !== 'string' || !UUID.test(identityId)) return unreadable;
      const owner = await (admin as unknown as SupabaseClient).from('member_bot_identities').select('member_id').eq('id', identityId).eq('family_id', who.familyId).maybeSingle();
      if (owner.error) throw owner.error;
      const memberId = (owner.data as { member_id?: string } | null)?.member_id;
      if (!memberId) return NextResponse.json({ ok: false, code: 'not_found' }, { status: 404, headers: noStore });
      if (!mayManage(who, memberId)) return NextResponse.json({ ok: false, code: 'not_allowed' }, { status: 403, headers: noStore });
      await releaseMemberIdentity(admin, who.familyId, identityId);
      return NextResponse.json({ ok: true }, { headers: noStore });
    }
    return unreadable;
  } catch (error) {
    return failure(error);
  }
}
