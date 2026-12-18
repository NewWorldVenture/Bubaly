/**
 * The linked-families server actions (lib/family-os/kin/actions.ts), driven
 * the way the screens drive them: the signed-in member comes from the session,
 * the family OS switch is read through kinSession, and the engine runs on the
 * in-memory stores of the demo's three made-up families.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dayKeyInTz } from '@/lib/services/scope';
import { LINDQVIST, OKAFOR, P, partyWeekend, RIVERA, setUpKinDemo } from '@/lib/family-os/kin/demo';
import type { KinSession } from '@/lib/family-os/kin/server';

// Friday 18 Dec 2026, 9:00 AM in New York.
const NOW = new Date('2026-12-18T14:00:00Z');

const h = vi.hoisted(() => ({
  signedIn: { familyId: '', memberId: '' },
  switchOn: true,
  world: null as null | Awaited<ReturnType<typeof import('@/lib/family-os/kin/demo').setUpKinDemo>>,
  kinSession: vi.fn(),
}));

vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => ({
    user: { id: 'user-1', email: null },
    memberships: [],
    active: { familyId: h.signedIn.familyId, role: 'parent', member: { id: h.signedIn.memberId }, family: {} },
  }),
}));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => ({}) }));
vi.mock('@/lib/family-os/kin/server', () => ({ kinSession: h.kinSession }));

const actions = await import('@/lib/family-os/kin/actions');

function signIn(familyId: string, memberId: string) {
  h.signedIn = { familyId, memberId };
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  h.switchOn = true;
  h.world = await setUpKinDemo(NOW, { medicineTaken: new Set([`${P.erik}:${dayKeyInTz(NOW, 'America/New_York')}`]) });
  h.kinSession.mockReset();
  h.kinSession.mockImplementation(async (_db: unknown, caller: { familyId: string; memberId: string }): Promise<KinSession> => (
    h.switchOn ? { ok: true, ctx: h.world!.ctx, caller } : { ok: false, reason: 'switch_off' }
  ));
  signIn(RIVERA, P.maya);
});
afterEach(() => vi.useRealTimers());

async function linkIdTo(label: string) {
  const r = await actions.getLinkedEventsAction();
  if (!r.ok) throw new Error(r.reason);
  const link = r.linked.find((l) => l.label === label);
  if (!link) throw new Error(`no link labelled ${label}`);
  return link.linkId;
}

function planInput(linkIds: string[]) {
  const { saturday, sunday } = partyWeekend(NOW);
  return {
    title: "Nina's 7th birthday party", dayKeys: [saturday, sunday], startHour: 10, endHour: 17, durationMin: 120,
    audience: 'everyone' as const, linkIds, potluck: ['Fruit platter'], gifts: ['Dinosaur puzzle'],
  };
}

describe('linked families actions', () => {
  it('refuses with switch_off while the family OS is off, and writes nothing', async () => {
    const before = {
      links: (await h.world!.kin.listLinks(RIVERA)).length,
      events: (await h.world!.kin.listSharedEvents(RIVERA)).length,
      messages: (await h.world!.kin.listMessages(RIVERA)).length,
    };
    h.switchOn = false;
    const linkId = (await h.world!.kin.listLinks(RIVERA))[0].id;
    expect(await actions.createLinkCodeAction('The Garcias')).toEqual({ ok: false, reason: 'switch_off' });
    expect(await actions.planSharedEventAction(planInput([linkId]))).toEqual({ ok: false, reason: 'switch_off' });
    expect(await actions.requestCareAccessAction(linkId, 'Dad')).toEqual({ ok: false, reason: 'switch_off' });
    expect(await actions.endLinkAction(linkId)).toEqual({ ok: false, reason: 'switch_off' });
    expect(await actions.getLinkedFamiliesAction()).toEqual({ ok: false, reason: 'switch_off' });
    expect(await h.world!.kin.listLinks(RIVERA)).toHaveLength(before.links);
    expect((await h.world!.kin.listLinks(RIVERA)).every((l) => l.status === 'active')).toBe(true);
    expect(await h.world!.kin.listSharedEvents(RIVERA)).toHaveLength(before.events);
    expect(await h.world!.kin.listMessages(RIVERA)).toHaveLength(before.messages);
  });

  it('acts as the signed-in member, whatever the input says', async () => {
    const code = await actions.createLinkCodeAction('The Garcias');
    expect(code.ok).toBe(true);
    expect(h.kinSession).toHaveBeenLastCalledWith(expect.anything(), { familyId: RIVERA, memberId: P.maya });
    const made = (await h.world!.kin.listLinks(RIVERA)).find((l) => l.status === 'pending');
    expect(made).toMatchObject({ inviterFamilyId: RIVERA, createdByMemberId: P.maya });

    // A plan that names another host family and planner still plans for the session's family, by the session's member.
    const okafors = await linkIdTo('The Okafors');
    const forged = { ...planInput([okafors]), hostFamilyId: OKAFOR, requestedBy: P.ben } as Parameters<typeof actions.planSharedEventAction>[0];
    const planned = await actions.planSharedEventAction(forged);
    expect(planned.ok).toBe(true);
    expect(await h.world!.kin.listSharedEvents(OKAFOR)).toHaveLength(0);
    expect((await h.world!.kin.listSharedEvents(RIVERA))[0]).toMatchObject({ hostFamilyId: RIVERA, createdByMemberId: P.maya });

    // A child signed in gets the engine's no, not a parent's yes.
    signIn(RIVERA, P.nina);
    const child = await actions.createLinkCodeAction('The Parks');
    expect(child).toMatchObject({ ok: false, reason: 'refused' });

    // A family cannot end a link it is not part of: the Okafors and the Lindqvists are not linked.
    const parentsLink = await (async () => { signIn(RIVERA, P.maya); return linkIdTo('Grandma and Grandpa'); })();
    signIn(OKAFOR, P.ben);
    expect(await actions.endLinkAction(parentsLink)).toMatchObject({ ok: false, reason: 'refused' });
    expect((await h.world!.kin.getLink(RIVERA, parentsLink))?.status).toBe('active');
  });

  it('refuses bad input before opening a session', async () => {
    const okafors = (await h.world!.kin.listLinks(RIVERA))[0].id;
    h.kinSession.mockClear();
    expect(await actions.createLinkCodeAction('')).toEqual({ ok: false, reason: 'invalid' });
    expect(await actions.createLinkCodeAction('x'.repeat(61))).toEqual({ ok: false, reason: 'invalid' });
    expect(await actions.redeemLinkCodeAction('BUB-<script>', 'Them')).toEqual({ ok: false, reason: 'invalid' });
    expect(await actions.planSharedEventAction({ ...planInput([okafors]), dayKeys: ['2026-02-30'] })).toEqual({ ok: false, reason: 'invalid' });
    expect(await actions.planSharedEventAction({ ...planInput([okafors]), dayKeys: ['2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30'] })).toEqual({ ok: false, reason: 'invalid' });
    expect(await actions.planSharedEventAction({ ...planInput([okafors]), audience: 'all' as never })).toEqual({ ok: false, reason: 'invalid' });
    expect(await actions.planSharedEventAction({ ...planInput([okafors]), durationMin: 10 })).toEqual({ ok: false, reason: 'invalid' });
    expect(await actions.planSharedEventAction({ ...planInput([]) })).toEqual({ ok: false, reason: 'invalid' });
    expect(await actions.updateLinkSharingAction(okafors, { scopes: ['medical_records'] })).toEqual({ ok: false, reason: 'invalid' });
    expect(await actions.answerPollAction('invite-1', ['maybe' as never])).toEqual({ ok: false, reason: 'invalid' });
    expect(await actions.rsvpAction('invite-1', { answer: 'yes', attendeeMemberIds: [], carpool: { offerSeats: 9, needSeats: 0, area: '' } })).toEqual({ ok: false, reason: 'invalid' });
    expect(await actions.lockTimeAction('evt-1', 1.5)).toEqual({ ok: false, reason: 'invalid' });
    expect(await actions.requestCareAccessAction('../etc', 'Dad')).toEqual({ ok: false, reason: 'invalid' });
    expect(h.kinSession).not.toHaveBeenCalled();
  });

  it('makes a code and links two families', async () => {
    const code = await actions.createLinkCodeAction('The Garcias');
    if (!code.ok) throw new Error(code.reason);
    expect(code.code).toMatch(/^BUB-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(Date.parse(code.expiresAt)).toBeGreaterThan(NOW.getTime());
    const page = await actions.getLinkedFamiliesAction();
    if (!page.ok) throw new Error(page.reason);
    expect(page.links.find((l) => l.label === 'The Garcias')).toMatchObject({ status: 'pending', madeHere: true });
    expect(JSON.stringify(page)).not.toContain('codeHash');

    signIn(LINDQVIST, P.ingrid);
    // The Lindqvists are already linked with the Riveras; a fresh code from them is refused by the engine, not here.
    expect(await actions.redeemLinkCodeAction(code.code, "Maya's family")).toMatchObject({ ok: false, reason: 'refused' });

    // The Okafors and the Lindqvists are not linked yet: Ingrid makes a code and Ben enters it.
    const fresh = await actions.createLinkCodeAction('The Okafors');
    if (!fresh.ok) throw new Error(fresh.reason);
    signIn(OKAFOR, P.ben);
    const linked = await actions.redeemLinkCodeAction(fresh.code.toLowerCase(), 'The Lindqvists');
    expect(linked.ok).toBe(true);
    const okafor = await actions.getLinkedFamiliesAction();
    if (!okafor.ok) throw new Error(okafor.reason);
    expect(okafor.links.find((l) => l.label === 'The Lindqvists')).toMatchObject({ status: 'active', madeHere: false });
  });

  it('plans a shared event and shows the host only what the host may see', async () => {
    const okafors = await linkIdTo('The Okafors');
    const parents = await linkIdTo('Grandma and Grandpa');
    const planned = await actions.planSharedEventAction(planInput([okafors, parents]));
    if (!planned.ok) throw new Error(planned.reason);
    expect(await actions.hostEventStepAction(planned.eventId, 'send_poll')).toEqual({ ok: true });

    const view = await actions.getLinkedEventAction(planned.eventId);
    if (!view.ok || view.kind !== 'host') throw new Error('expected the host view');
    expect(view.event.state).toBe('polling');
    expect(view.event.candidates.length).toBeGreaterThan(0);
    expect(view.event.guests.map((g) => g.label).sort()).toEqual(['Grandma and Grandpa', 'The Okafors']);
    // No other family's id reaches the browser.
    const text = JSON.stringify(view);
    for (const id of [OKAFOR, LINDQVIST]) expect(text).not.toContain(id);

    // The Okafors see the poll in their inbox and answer it as their own family.
    signIn(OKAFOR, P.ben);
    const inbox = await actions.getLinkedEventsAction();
    if (!inbox.ok) throw new Error(inbox.reason);
    expect(inbox.invites).toHaveLength(1);
    expect(JSON.stringify(inbox)).not.toContain(RIVERA);
  });

  it('lets the person checked on grant a medicine check-in, and then the asker sees "taken"', async () => {
    const parents = await linkIdTo('Grandma and Grandpa');
    expect(await actions.requestCareAccessAction(parents, 'Dad')).toEqual({ ok: true });

    signIn(LINDQVIST, P.erik);
    const care = await actions.getCareAction();
    if (!care.ok) throw new Error(care.reason);
    expect(care.requests).toHaveLength(1);
    expect(care.requests[0]).toMatchObject({ askerName: 'Maya', subjectRef: 'Dad' });
    expect(care.decideFor.map((m) => m.id)).toEqual([P.erik]);

    // Ingrid cannot turn it on for Erik.
    signIn(LINDQVIST, P.ingrid);
    expect(await actions.grantCareCheckinAction(care.requests[0].id, P.erik)).toMatchObject({ ok: false, reason: 'refused' });

    signIn(LINDQVIST, P.erik);
    expect(await actions.grantCareCheckinAction(care.requests[0].id, P.erik)).toEqual({ ok: true });
    const after = await actions.getCareAction();
    if (!after.ok) throw new Error(after.reason);
    expect(after.requests).toHaveLength(0);
    expect(after.given).toHaveLength(1);
    expect(after.given[0]).toMatchObject({ subjectName: 'Erik', askerNames: ['Maya'], canRevoke: true, revokedAt: null });

    signIn(RIVERA, P.maya);
    expect(await actions.askCareCheckinAction(parents, 'Dad')).toEqual({ ok: true, answer: 'taken' });
    const asker = await actions.getCareAction();
    if (!asker.ok) throw new Error(asker.reason);
    expect(asker.asking).toEqual([expect.objectContaining({ subjectRef: 'Dad', last: expect.objectContaining({ answer: 'taken' }) })]);

    signIn(LINDQVIST, P.erik);
    expect(await actions.revokeCareCheckinAction(after.given[0].id)).toEqual({ ok: true });
    signIn(RIVERA, P.maya);
    expect(await actions.askCareCheckinAction(parents, 'Dad')).toEqual({ ok: true, answer: 'not_shared' });
  });
});
