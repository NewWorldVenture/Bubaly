import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askCareCheckin, grantCareCheckin, listCareCheckins, MAX_CARE_ASKS_PER_DAY, requestCareAccess, revokeCareCheckin } from '@/lib/family-os/kin/care';
import { LINDQVIST, OKAFOR, P, RIVERA, runMedicineCheckinDemo, setUpKinDemo } from '@/lib/family-os/kin/demo';
import { endLink } from '@/lib/family-os/kin/links';

// Friday 18 Dec 2026, 9:00 AM in New York.
const NOW = new Date('2026-12-18T14:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

async function grantedWorld(taken = true) {
  const r = await runMedicineCheckinDemo(NOW, taken);
  if (!r.grant.ok) throw new Error(r.grant.reason);
  return { ...r, grant: r.grant.grant };
}

describe('medicine check-in with a linked family', () => {
  it('shares nothing until Dad turns it on, then answers "taken" to Maya', async () => {
    const r = await runMedicineCheckinDemo(NOW, true);
    expect(r.before).toMatchObject({ ok: true, answer: 'not_shared' });
    expect(r.request.ok).toBe(true);
    expect(r.grant.ok).toBe(true);
    expect(r.after).toMatchObject({ ok: true, answer: 'taken' });
    const maya = (await r.world.kin.listNotices(RIVERA, P.maya)).map((n) => n.body);
    expect(maya).toContain('Dad has taken today\'s medicine.');
  });

  it('answers "not yet" when the log has nothing for today', async () => {
    const r = await grantedWorld(false);
    expect(r.after).toMatchObject({ ok: true, answer: 'not_yet' });
  });

  it('never sends the medicine, the condition, the time or Erik\'s records', async () => {
    const r = await grantedWorld();
    const text = JSON.stringify(r.world.wire);
    for (const word of ['Golf', 'dose', 'mg', 'pill', 'diagnos', P.erik]) expect(text).not.toContain(word);
    const answers = r.world.wire.filter((m) => m.payload.kind === 'care.answer').map((m) => m.payload);
    for (const a of answers) expect(Object.keys(a).sort()).toEqual(['answer', 'asOf', 'kind', 'subjectRef', 'topic']);
  });

  it('only Erik can turn it on for himself, not Ingrid and not the asker', async () => {
    const { ctx, kin } = await setUpKinDemo(NOW);
    await requestCareAccess(ctx, { familyId: RIVERA, byMemberId: P.maya, subjectFamilyId: LINDQVIST, subjectRef: 'Dad' });
    const request = (await kin.listMessages(LINDQVIST)).find((m) => m.payload.kind === 'care.access_request')!;
    expect((await grantCareCheckin(ctx, { familyId: LINDQVIST, byMemberId: P.ingrid, subjectMemberId: P.erik, requestMessageId: request.id })).ok).toBe(false);
    expect((await grantCareCheckin(ctx, { familyId: RIVERA, byMemberId: P.maya, subjectMemberId: P.erik, requestMessageId: request.id })).ok).toBe(false);
    expect(await kin.listCareGrants(LINDQVIST)).toEqual([]);
    // Erik and Ingrid were both told about the request, and nothing was shared.
    expect((await kin.listNotices(LINDQVIST, P.erik)).some((n) => n.body.includes('Maya'))).toBe(true);
    expect(r(await kin.listMessages(RIVERA)).filter((k) => k === 'care.answer')).toEqual([]);
  });

  it('a parent decides for a child', async () => {
    const { ctx, kin } = await setUpKinDemo(NOW);
    // Grandma Ingrid asks to check on Nina (say, an inhaler on a sleepover).
    await requestCareAccess(ctx, { familyId: LINDQVIST, byMemberId: P.ingrid, subjectFamilyId: RIVERA, subjectRef: 'Nina' });
    const request = (await kin.listMessages(RIVERA)).find((m) => m.payload.kind === 'care.access_request')!;
    expect((await grantCareCheckin(ctx, { familyId: RIVERA, byMemberId: P.nina, subjectMemberId: P.nina, requestMessageId: request.id })).ok).toBe(false);
    expect((await grantCareCheckin(ctx, { familyId: RIVERA, byMemberId: P.leo, subjectMemberId: P.nina, requestMessageId: request.id })).ok).toBe(true);
  });

  it('covers only the person who asked, not others in that family', async () => {
    const r = await grantedWorld();
    const leo = await askCareCheckin(r.world.ctx, { familyId: RIVERA, byMemberId: P.leo, subjectFamilyId: LINDQVIST, subjectRef: 'Dad' });
    expect(leo).toMatchObject({ ok: true, answer: 'not_shared' });
    // Nor a different name for him, nor a family that isn't linked.
    const other = await askCareCheckin(r.world.ctx, { familyId: RIVERA, byMemberId: P.maya, subjectFamilyId: LINDQVIST, subjectRef: 'Erik' });
    expect(other).toMatchObject({ ok: true, answer: 'not_shared' });
    const stranger = await askCareCheckin(r.world.ctx, { familyId: OKAFOR, byMemberId: P.ben, subjectFamilyId: LINDQVIST, subjectRef: 'Dad' });
    expect(stranger.ok).toBe(false);
  });

  it('logs every check where Erik can see it', async () => {
    const r = await grantedWorld();
    await askCareCheckin(r.world.ctx, { familyId: RIVERA, byMemberId: P.maya, subjectFamilyId: LINDQVIST, subjectRef: 'Dad' });
    const log = await listCareCheckins(r.world.ctx, { familyId: LINDQVIST, byMemberId: P.erik });
    expect(log.ok && log.records.map((x) => [x.askerMemberId, x.answer])).toEqual([[P.maya, 'taken'], [P.maya, 'taken'], [P.maya, 'taken']]);
  });

  it('Erik can turn it off, and then nothing is shared', async () => {
    const r = await grantedWorld();
    expect((await revokeCareCheckin(r.world.ctx, { familyId: LINDQVIST, byMemberId: P.ingrid, grantId: r.grant.id })).ok).toBe(false);
    expect((await revokeCareCheckin(r.world.ctx, { familyId: LINDQVIST, byMemberId: P.erik, grantId: r.grant.id })).ok).toBe(true);
    const ask = await askCareCheckin(r.world.ctx, { familyId: RIVERA, byMemberId: P.maya, subjectFamilyId: LINDQVIST, subjectRef: 'Dad' });
    expect(ask).toMatchObject({ ok: true, answer: 'not_shared' });
  });

  it('ending the link ends the permission too', async () => {
    const r = await grantedWorld();
    await endLink(r.world.ctx, { familyId: RIVERA, byMemberId: P.leo, linkId: r.world.links.parents.id });
    const [grant] = await r.world.kin.listCareGrants(LINDQVIST);
    expect(grant.revokedAt).toBeTruthy();
    const ask = await askCareCheckin(r.world.ctx, { familyId: RIVERA, byMemberId: P.maya, subjectFamilyId: LINDQVIST, subjectRef: 'Dad' });
    expect(ask.ok).toBe(false);
  });

  it('limits how often one person can ask in a day', async () => {
    const r = await grantedWorld();
    // The demo already asked twice: once before the grant, once after.
    for (let i = 0; i < MAX_CARE_ASKS_PER_DAY - 2; i += 1) {
      expect((await askCareCheckin(r.world.ctx, { familyId: RIVERA, byMemberId: P.maya, subjectFamilyId: LINDQVIST, subjectRef: 'Dad' })).ok).toBe(true);
    }
    expect((await askCareCheckin(r.world.ctx, { familyId: RIVERA, byMemberId: P.maya, subjectFamilyId: LINDQVIST, subjectRef: 'Dad' })).ok).toBe(false);
  });

  it('an answer nobody asked for is dropped', async () => {
    const { ctx, kin } = await setUpKinDemo(NOW);
    const sent = await ctx.send({
      fromFamilyId: LINDQVIST, toFamilyId: RIVERA, idempotencyKey: 'stray',
      payload: { kind: 'care.answer', topic: 'medication_taken_today', subjectRef: 'Dad', answer: 'taken', asOf: NOW.toISOString() },
    });
    expect(sent.ok).toBe(true);
    expect((await kin.listNotices(RIVERA)).filter((n) => n.body.includes('medicine'))).toEqual([]);
  });
});

function r(messages: { payload: { kind: string } }[]) {
  return messages.map((m) => m.payload.kind);
}
