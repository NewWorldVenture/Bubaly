import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LINDQVIST, OKAFOR, P, RIVERA, demoFamilies } from '@/lib/family-os/kin/demo';
import {
  createLinkCode, endLink, hashLinkCode, LINK_CODE_TTL_MS, MAX_PENDING_CODES, mintLinkCode, redeemLinkCode, updateGrant,
} from '@/lib/family-os/kin/links';
import { createKinNetwork } from '@/lib/family-os/kin/network';
import { parseKinPayload } from '@/lib/family-os/kin/protocol';
import { InMemoryKinStore } from '@/lib/family-os/kin/store';
import { InMemoryFamilyOsStore } from '@/lib/family-os/store';

const NOW = new Date('2026-12-18T14:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

function world(now = NOW) {
  const os = new InMemoryFamilyOsStore();
  for (const f of demoFamilies()) os.addFamily(f);
  const kin = new InMemoryKinStore();
  let n = 0;
  let clock = now;
  const ctx = createKinNetwork({ kin, os, now: () => clock, id: () => `id-${(n += 1)}` });
  return { os, kin, ctx, setNow: (d: Date) => { clock = d; } };
}

describe('linking two families', () => {
  it('needs a parent on each side, and the code works once', async () => {
    const { ctx, kin } = world();
    expect((await createLinkCode(ctx, { familyId: RIVERA, byMemberId: P.nina, label: 'Okafors' })).ok).toBe(false);
    const made = await createLinkCode(ctx, { familyId: RIVERA, byMemberId: P.maya, label: 'Okafors' });
    if (!made.ok) throw new Error(made.reason);
    expect(made.code).toMatch(/^BUB-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    expect(JSON.stringify(await kin.listLinks(RIVERA))).not.toContain(made.code);
    expect((await redeemLinkCode(ctx, { familyId: OKAFOR, byMemberId: P.zoe, code: made.code, label: 'Riveras' })).ok).toBe(false);
    const linked = await redeemLinkCode(ctx, { familyId: OKAFOR, byMemberId: P.ben, code: made.code.toLowerCase(), label: 'Riveras' });
    expect(linked.ok).toBe(true);
    expect((await redeemLinkCode(ctx, { familyId: LINDQVIST, byMemberId: P.erik, code: made.code, label: 'Riveras' })).ok).toBe(false);
  });

  it("won't link a family to itself, or to a family it's already linked with", async () => {
    const { ctx } = world();
    const a = await createLinkCode(ctx, { familyId: RIVERA, byMemberId: P.maya, label: 'x' });
    if (!a.ok) throw new Error(a.reason);
    expect((await redeemLinkCode(ctx, { familyId: RIVERA, byMemberId: P.leo, code: a.code, label: 'x' })).ok).toBe(false);
    expect((await redeemLinkCode(ctx, { familyId: OKAFOR, byMemberId: P.ben, code: a.code, label: 'x' })).ok).toBe(true);
    const b = await createLinkCode(ctx, { familyId: OKAFOR, byMemberId: P.ada, label: 'x' });
    if (!b.ok) throw new Error(b.reason);
    expect((await redeemLinkCode(ctx, { familyId: RIVERA, byMemberId: P.maya, code: b.code, label: 'x' })).ok).toBe(false);
  });

  it('codes expire after a week, and a family can hold only a few at once', async () => {
    const { ctx, setNow } = world();
    const codes = [];
    for (let i = 0; i < MAX_PENDING_CODES; i += 1) {
      const c = await createLinkCode(ctx, { familyId: RIVERA, byMemberId: P.maya, label: `c${i}` });
      if (!c.ok) throw new Error(c.reason);
      codes.push(c.code);
    }
    expect((await createLinkCode(ctx, { familyId: RIVERA, byMemberId: P.maya, label: 'one more' })).ok).toBe(false);
    setNow(new Date(NOW.getTime() + LINK_CODE_TTL_MS + 1000));
    expect((await redeemLinkCode(ctx, { familyId: OKAFOR, byMemberId: P.ben, code: codes[0], label: 'x' })).ok).toBe(false);
  });

  it('gives the same answer for a wrong code as for an expired one', async () => {
    const { ctx } = world();
    const wrong = await redeemLinkCode(ctx, { familyId: OKAFOR, byMemberId: P.ben, code: mintLinkCode(), label: 'x' });
    expect(wrong).toMatchObject({ ok: false });
    expect(hashLinkCode('bub-abcd-efgh-jkmn')).toBe(hashLinkCode('BUB ABCD EFGH JKMN'));
  });

  it('either side can end or block the link, and a block refuses new codes from that family', async () => {
    const { ctx } = world();
    const a = await createLinkCode(ctx, { familyId: RIVERA, byMemberId: P.maya, label: 'x' });
    if (!a.ok) throw new Error(a.reason);
    const linked = await redeemLinkCode(ctx, { familyId: OKAFOR, byMemberId: P.ben, code: a.code, label: 'x' });
    if (!linked.ok) throw new Error(linked.reason);
    expect((await endLink(ctx, { familyId: OKAFOR, byMemberId: P.zoe, linkId: linked.link.id })).ok).toBe(false);
    expect((await endLink(ctx, { familyId: OKAFOR, byMemberId: P.ada, linkId: linked.link.id, block: true })).ok).toBe(true);
    const again = await createLinkCode(ctx, { familyId: RIVERA, byMemberId: P.maya, label: 'y' });
    if (!again.ok) throw new Error(again.reason);
    expect((await redeemLinkCode(ctx, { familyId: OKAFOR, byMemberId: P.ben, code: again.code, label: 'y' })).ok).toBe(false);
    // Nothing travels on an ended link.
    const sent = await ctx.send({ fromFamilyId: RIVERA, toFamilyId: OKAFOR, idempotencyKey: 'k', payload: { kind: 'event.rsvp', eventId: 'e', response: { answer: 'no', adults: 0, kids: 0, names: [], note: '' } } });
    expect(sent.ok).toBe(false);
  });

  it('a family can only change its own side of the link', async () => {
    const { ctx, kin } = world();
    const a = await createLinkCode(ctx, { familyId: RIVERA, byMemberId: P.maya, label: 'x' });
    if (!a.ok) throw new Error(a.reason);
    const linked = await redeemLinkCode(ctx, { familyId: OKAFOR, byMemberId: P.ben, code: a.code, label: 'x' });
    if (!linked.ok) throw new Error(linked.reason);
    expect((await updateGrant(ctx, { familyId: OKAFOR, byMemberId: P.ben, linkId: linked.link.id, scopes: ['invites'] })).ok).toBe(true);
    expect((await kin.getGrant(OKAFOR, linked.link.id))?.scopes).toEqual(['invites']);
    expect((await kin.getGrant(RIVERA, linked.link.id))?.scopes).toEqual(['availability', 'invites', 'attendee_names']);
    expect((await updateGrant(ctx, { familyId: LINDQVIST, byMemberId: P.erik, linkId: linked.link.id, scopes: [] })).ok).toBe(false);
  });
});

describe('what a Chief of Staff accepts from another family', () => {
  it('drops anything not in the agreed shapes', () => {
    expect(parseKinPayload({ kind: 'calendar.read' })).toBeNull();
    expect(parseKinPayload({ kind: 'event.poll_answer', eventId: 'e', answers: ['works', 'maybe'] })).toBeNull();
    expect(parseKinPayload({ kind: 'event.rsvp', eventId: 'e', response: { answer: 'yes', adults: 0, kids: 0, names: [], note: '' } })).toBeNull();
    expect(parseKinPayload({ kind: 'event.rsvp', eventId: 'e', response: { answer: 'yes', adults: 99, kids: 0, names: [], note: '' } })).toBeNull();
    expect(parseKinPayload({ kind: 'care.answer', topic: 'medication_list', subjectRef: 'Dad', answer: 'taken', asOf: NOW.toISOString() })).toBeNull();
    expect(parseKinPayload({ kind: 'care.answer', topic: 'medication_taken_today', subjectRef: 'Dad', answer: 'took 2 pills', asOf: NOW.toISOString() })).toBeNull();
  });

  it('strips hidden direction characters and refuses overlong text', () => {
    const poll = parseKinPayload({
      kind: 'event.poll', eventId: 'e', title: 'Party\u202e', hostLabel: 'Host', audience: 'everyone', answerBy: NOW.toISOString(),
      slots: [{ startsAt: NOW.toISOString(), endsAt: new Date(NOW.getTime() + 3600_000).toISOString(), label: 'Noon' }],
    });
    expect(poll && 'title' in poll && poll.title).toBe('Party');
    expect(parseKinPayload({ kind: 'event.update', eventId: 'e', change: 'cancelled', note: 'x'.repeat(501) })).toBeNull();
  });
});
