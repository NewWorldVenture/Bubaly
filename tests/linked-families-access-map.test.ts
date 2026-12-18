import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccessContext } from '@/lib/access-map/types';
import { CARE_SCOPE_LABEL, createKinAccessProvider } from '@/lib/family-os/kin/access';
import { askCareCheckin } from '@/lib/family-os/kin/care';
import { LINDQVIST, P, RIVERA, runMedicineCheckinDemo } from '@/lib/family-os/kin/demo';
import type { MemberRole } from '@/lib/constants/roles';

const NOW = new Date('2026-12-18T14:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const as = (familyId: string, memberId: string, role: MemberRole): AccessContext => ({ familyId, viewerMemberId: memberId, viewerRole: role, viewerUserId: `user-${memberId}` });

async function setUp() {
  const r = await runMedicineCheckinDemo(NOW, true);
  if (!r.grant.ok) throw new Error(r.grant.reason);
  const provider = createKinAccessProvider(async () => r.world.ctx);
  return { ...r, provider, grantId: r.grant.grant.id };
}

describe('linked families on the access map', () => {
  it('shows a parent each linked family with what it shares, and lets them change or end it', async () => {
    const { provider } = await setUp();
    const nodes = await provider.list(as(RIVERA, P.maya, 'parent'));
    const links = nodes.filter((n) => n.kind === 'family_link');
    expect(links.map((n) => n.label).sort()).toEqual(['Grandma and Grandpa', 'The Okafors']);
    expect(links.every((n) => n.ring === 'extended' && n.status === 'active')).toBe(true);
    expect(links[0].actions.map((a) => a.type).sort()).toEqual(['change_scope', 'revoke_grant']);
  });

  it("shows Erik the permission he gave, and only Erik can end it", async () => {
    const { provider, grantId } = await setUp();
    const erik = await provider.list(as(LINDQVIST, P.erik, 'adult'));
    const care = erik.find((n) => n.id === `care:${grantId}`)!;
    expect(care).toMatchObject({ kind: 'consent_grant', label: 'Maya can check on you', scope: [CARE_SCOPE_LABEL] });
    expect(care.actions).toEqual([{ type: 'revoke_grant', providerId: 'linked-families', nodeId: `care:${grantId}` }]);
    // Ingrid sees it but can't end it.
    const ingrid = await provider.list(as(LINDQVIST, P.ingrid, 'adult'));
    expect(ingrid.find((n) => n.id === `care:${grantId}`)?.actions).toEqual([]);
    expect(await provider.revoke!(as(LINDQVIST, P.ingrid, 'adult'), `care:${grantId}`)).toEqual({ ok: false, reason: 'not_allowed' });
    expect(await provider.isOwner!(as(LINDQVIST, P.erik, 'adult'), `care:${grantId}`)).toBe(true);
    expect(await provider.revoke!(as(LINDQVIST, P.erik, 'adult'), `care:${grantId}`)).toEqual({ ok: true });
  });

  it('shows Maya what her dad shares with her, read-only, and not to Leo', async () => {
    const { provider, world } = await setUp();
    const maya = (await provider.list(as(RIVERA, P.maya, 'parent'))).filter((n) => n.kind === 'consent_grant');
    expect(maya).toHaveLength(1);
    expect(maya[0]).toMatchObject({ label: 'Dad shares with you', actions: [] });
    const leo = (await provider.list(as(RIVERA, P.leo, 'parent'))).filter((n) => n.kind === 'consent_grant');
    expect(leo).toEqual([]);
    // A Rivera parent can't end Erik's permission from Rivera's map.
    expect((await provider.revoke!(as(RIVERA, P.maya, 'parent'), maya[0].id))).toMatchObject({ ok: false });
    expect(await askCareCheckin(world.ctx, { familyId: RIVERA, byMemberId: P.maya, subjectFamilyId: LINDQVIST, subjectRef: 'Dad' })).toMatchObject({ answer: 'taken' });
  });

  it('gives kids nothing, and only a parent changes what a link shares', async () => {
    const { provider, world } = await setUp();
    expect(await provider.list(as(RIVERA, P.nina, 'child'))).toEqual([]);
    const link = world.links.okafor.id;
    expect(await provider.changeScope!(as(LINDQVIST, P.erik, 'adult'), `link:${world.links.parents.id}`, ['invites'])).toEqual({ ok: false, reason: 'not_allowed' });
    expect(await provider.changeScope!(as(RIVERA, P.maya, 'parent'), `link:${link}`, ['bogus'])).toEqual({ ok: false, reason: 'invalid' });
    expect(await provider.changeScope!(as(RIVERA, P.maya, 'parent'), `link:${link}`, ['invites'])).toEqual({ ok: true });
    expect((await world.kin.getGrant(RIVERA, link))?.scopes).toEqual(['invites']);
    expect(await provider.revoke!(as(RIVERA, P.leo, 'parent'), `link:${link}`)).toEqual({ ok: true });
    expect((await provider.list(as(RIVERA, P.leo, 'parent'))).some((n) => n.id === `link:${link}`)).toBe(false);
  });
});
