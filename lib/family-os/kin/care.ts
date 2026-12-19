// Care check-ins: "Did Dad take his medicine today?"
//
//   ASKING family (Maya)                          SUBJECT's family (Grandpa Erik)
//   ────────────────────                          ───────────────────────────────
//   1. Maya asks to be able to check.        ─►   Erik's Chief of Staff tells Erik
//      (care.access_request: a topic and          (and the family's other adults).
//       what she calls him, "Dad". Nothing        Nothing is shared yet.
//       about him is shared.)
//                                                 2. ERIK turns it on, for Maya only.
//                                                    (A parent decides for a child or
//                                              ◄─    teen.) Off unless someone does.
//   3. Maya asks: "Did Dad take it today?"   ─►   Erik's Chief of Staff checks his
//                                                 own medicine log and answers one of
//                                              ◄─ taken / not yet / unknown, or
//                                                 not_shared when there's no grant.
//                                                 Every ask is logged where Erik and
//                                                 his family's adults can see it.
//
// What never crosses: the medicine's name, the dose, the condition, the time
// it was taken, or anything else in Erik's records. A grant covers one topic,
// one linked family and the named people in it, and Erik can turn it off at
// any time. Ending the link between the families ends it too.

import { dayKeyInTz } from '@/lib/services/scope';
import type { Family, FamilyMember } from '../types';
import { activeLinkBetween, isManager, managerIds, type KinDeps, type Result } from './links';
import { cleanText } from './protocol';
import type { KinContext } from './events';
import type { CareAnswer, CareCheckinRecord, CareGrant, CareSource, CareTopic, KinMessage } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_CARE_ASKS_PER_DAY = 12;
export const CARE_REQUEST_TTL_MS = 14 * DAY_MS;
const TOPIC: CareTopic = 'medication_taken_today';

export type CareContext = KinContext & { care?: CareSource };

/** When no medicine log is connected, the honest answer is "unknown". */
export const noCareSource: CareSource = { medicationTakenToday: async () => 'unknown' };

const isMinor = (m: FamilyMember) => m.role === 'child' || m.role === 'teen';

/** The subject decides for themselves. A parent or adult decides for a child or teen. */
function mayDecideFor(family: Family, deciderId: string, subject: FamilyMember): boolean {
  const decider = family.members.find((m) => m.id === deciderId);
  if (!decider) return false;
  if (isMinor(subject)) return isManager(decider);
  return decider.id === subject.id;
}

async function notice(ctx: CareContext, familyId: string, to: string[], body: string, about: string) {
  for (const toMemberId of [...new Set(to)]) {
    await ctx.kin.insertNotice({ id: ctx.id(), familyId, toMemberId, body, at: ctx.now().toISOString(), about });
  }
}

function answerWords(answer: CareAnswer, subjectRef: string): string {
  switch (answer) {
    case 'taken': return `${subjectRef} has taken today's medicine.`;
    case 'not_yet': return `${subjectRef} hasn't logged today's medicine yet.`;
    case 'unknown': return `${subjectRef}'s Bubaly doesn't know yet whether today's medicine was taken.`;
    default: return `${subjectRef} hasn't turned on medicine check-ins for you.`;
  }
}

// ── asking side ──────────────────────────────────────────────────────────────

/** Step 1: ask the other family for permission. Shares only who is asking and what they call the person. */
export async function requestCareAccess(ctx: CareContext, input: {
  familyId: string; byMemberId: string; subjectFamilyId: string; subjectRef: string;
}): Promise<Result<{ message: string }>> {
  const family = await ctx.os.getFamily(input.familyId);
  const asker = family?.members.find((m) => m.id === input.byMemberId);
  if (!family || !asker) return { ok: false, reason: 'Unknown family member.' };
  if (isMinor(asker)) return { ok: false, reason: 'An adult in the family asks for this.' };
  const subjectRef = cleanText(input.subjectRef, 40);
  if (!subjectRef) return { ok: false, reason: 'Say who you want to check on, like "Dad".' };
  const sent = await ctx.send({
    fromFamilyId: family.id, toFamilyId: input.subjectFamilyId, idempotencyKey: `care-request:${asker.id}:${subjectRef}:${ctx.now().toISOString().slice(0, 10)}`,
    payload: { kind: 'care.access_request', topic: TOPIC, subjectRef, askerRef: asker.id, askerName: asker.name },
  });
  if (!sent.ok) return sent;
  await ctx.os.audit({ familyId: family.id, at: ctx.now().toISOString(), actor: asker.id, action: 'kin.care_access_requested', target: input.subjectFamilyId, detail: subjectRef });
  return { ok: true, message: `I asked ${subjectRef} to turn on medicine check-ins for you. Nothing is shared until ${subjectRef} says yes, and only "taken today" or "not yet" ever is.` };
}

/** Step 3: ask. The answer arrives as a notice to the asker. */
export async function askCareCheckin(ctx: CareContext, input: {
  familyId: string; byMemberId: string; subjectFamilyId: string; subjectRef: string;
}): Promise<Result<{ answer: CareAnswer | null; message: string }>> {
  const family = await ctx.os.getFamily(input.familyId);
  const asker = family?.members.find((m) => m.id === input.byMemberId);
  if (!family || !asker) return { ok: false, reason: 'Unknown family member.' };
  const subjectRef = cleanText(input.subjectRef, 40);
  if (!subjectRef) return { ok: false, reason: 'Say who you want to check on.' };
  const link = await activeLinkBetween(ctx, family.id, input.subjectFamilyId);
  if (!link) return { ok: false, reason: 'Your families are not linked right now.' };
  const since = new Date(ctx.now().getTime() - DAY_MS).toISOString();
  const asked = (await ctx.kin.listMessages(family.id, { since, linkId: link.id }))
    .filter((m) => m.fromFamilyId === family.id && m.payload.kind === 'care.ask' && m.payload.askerRef === asker.id);
  if (asked.length >= MAX_CARE_ASKS_PER_DAY) return { ok: false, reason: 'That is a lot of check-ins for one day. Try again tomorrow, or call.' };
  const sent = await ctx.send({
    fromFamilyId: family.id, toFamilyId: input.subjectFamilyId, idempotencyKey: `care-ask:${asker.id}:${ctx.id()}`,
    payload: { kind: 'care.ask', topic: TOPIC, subjectRef, askerRef: asker.id },
  });
  if (!sent.ok) return sent;
  // With in-process delivery the answer is already stored, right after the ask.
  // Over a real network it comes later, as a notice to the asker.
  const onLink = await ctx.kin.listMessages(family.id, { linkId: link.id });
  const reply = onLink.slice(onLink.findIndex((m) => m.id === sent.message.id) + 1)
    .find((m) => m.toFamilyId === family.id && m.payload.kind === 'care.answer' && m.payload.subjectRef === subjectRef);
  const answer = reply ? (reply.payload as { answer: CareAnswer }).answer : null;
  return { ok: true, answer, message: answer ? answerWords(answer, subjectRef) : `I asked. I'll tell you as soon as ${subjectRef}'s Bubaly answers.` };
}

/** What the asking family does with an answer: tell the person who asked. Answers nobody asked for are dropped. */
async function askerReceives(ctx: CareContext, message: KinMessage) {
  const p = message.payload;
  if (p.kind !== 'care.answer') return;
  const since = new Date(Date.parse(message.sentAt) - CARE_REQUEST_TTL_MS).toISOString();
  const ours = (await ctx.kin.listMessages(message.toFamilyId, { since, linkId: message.linkId }))
    .filter((m) => m.fromFamilyId === message.toFamilyId && (m.payload.kind === 'care.ask' || m.payload.kind === 'care.access_request')
      && m.payload.subjectRef === p.subjectRef);
  const last = ours.at(-1);
  if (!last || (last.payload.kind !== 'care.ask' && last.payload.kind !== 'care.access_request')) return;
  await notice(ctx, message.toFamilyId, [last.payload.askerRef], answerWords(p.answer, p.subjectRef), message.id);
}

// ── subject's side ───────────────────────────────────────────────────────────

/** Step 2: the subject (or a parent, for a child) turns check-ins on for the person who asked. */
export async function grantCareCheckin(ctx: CareContext, input: {
  familyId: string; byMemberId: string; subjectMemberId: string; requestMessageId: string;
}): Promise<Result<{ grant: CareGrant; message: string }>> {
  const family = await ctx.os.getFamily(input.familyId);
  const subject = family?.members.find((m) => m.id === input.subjectMemberId);
  if (!family || !subject) return { ok: false, reason: 'Unknown family member.' };
  if (!mayDecideFor(family, input.byMemberId, subject)) {
    return { ok: false, reason: isMinor(subject) ? 'A parent decides this for a child.' : `Only ${subject.name} can turn this on.` };
  }
  const since = new Date(ctx.now().getTime() - CARE_REQUEST_TTL_MS).toISOString();
  const request = (await ctx.kin.listMessages(family.id, { since }))
    .find((m) => m.id === input.requestMessageId && m.toFamilyId === family.id && m.payload.kind === 'care.access_request');
  if (!request || request.payload.kind !== 'care.access_request') return { ok: false, reason: 'That request has expired. They can ask again.' };
  const link = await activeLinkBetween(ctx, family.id, request.fromFamilyId);
  if (!link || link.id !== request.linkId) return { ok: false, reason: 'Your families are not linked right now.' };
  const p = request.payload;
  // One live grant per person, asking family and topic: a second asker from that family joins it.
  const live = (await ctx.kin.listCareGrants(family.id)).find((g) => !g.revokedAt && g.subjectMemberId === subject.id
    && g.askerFamilyId === request.fromFamilyId && g.topic === p.topic);
  if (live?.askerMemberIds.includes(p.askerRef)) return { ok: true, grant: live, message: `${p.askerName} can already check.` };
  if (live) {
    live.askerMemberIds = [...live.askerMemberIds, p.askerRef].slice(0, 10);
    await ctx.kin.saveCareGrant(live);
    await ctx.os.audit({ familyId: family.id, at: ctx.now().toISOString(), actor: input.byMemberId, action: 'kin.care_granted', target: live.id, detail: `${p.askerName}: ${p.topic}` });
    await answerAsk(ctx, family, live.askerFamilyId, { topic: p.topic, subjectRef: live.subjectRef, askerRef: p.askerRef }, link.id);
    return { ok: true, grant: live, message: `Done. ${p.askerName} can check too, asking about "${live.subjectRef}".` };
  }
  const grant: CareGrant = {
    id: ctx.id(), familyId: family.id, subjectMemberId: subject.id, grantedByMemberId: input.byMemberId, linkId: link.id,
    askerFamilyId: request.fromFamilyId, askerMemberIds: [p.askerRef], topic: p.topic, subjectRef: p.subjectRef, createdAt: ctx.now().toISOString(),
  };
  await ctx.kin.insertCareGrant(grant);
  await ctx.os.audit({ familyId: family.id, at: grant.createdAt, actor: input.byMemberId, action: 'kin.care_granted', target: grant.id, detail: `${p.askerName}: ${p.topic}` });
  await notice(ctx, family.id, [...managerIds(family), subject.id],
    `${p.askerName} can now check whether ${subject.name} took today's medicine. They see only "taken" or "not yet". Turn it off any time.`, grant.id);
  // Let the asker know it's on, with today's answer, now that it's allowed.
  await answerAsk(ctx, family, grant.askerFamilyId, { topic: p.topic, subjectRef: p.subjectRef, askerRef: p.askerRef }, link.id);
  return { ok: true, grant, message: `Done. ${p.askerName} can check whether you took today's medicine, and nothing else. You can see every check and turn it off any time.` };
}

export async function revokeCareCheckin(ctx: KinDeps, input: { familyId: string; byMemberId: string; grantId: string }): Promise<Result<{ message: string }>> {
  const family = await ctx.os.getFamily(input.familyId);
  if (!family) return { ok: false, reason: 'Unknown family.' };
  const grant = (await ctx.kin.listCareGrants(family.id)).find((g) => g.id === input.grantId);
  const subject = family.members.find((m) => m.id === grant?.subjectMemberId);
  if (!grant || !subject) return { ok: false, reason: 'That permission was not found.' };
  // The subject can always turn it off; so can a parent for a child or teen.
  if (input.byMemberId !== subject.id && !mayDecideFor(family, input.byMemberId, subject)) return { ok: false, reason: `Only ${subject.name} can turn this off.` };
  if (grant.revokedAt) return { ok: true, message: 'It was already off.' };
  grant.revokedAt = ctx.now().toISOString();
  await ctx.kin.saveCareGrant(grant);
  await ctx.os.audit({ familyId: family.id, at: grant.revokedAt, actor: input.byMemberId, action: 'kin.care_revoked', target: grant.id, detail: '' });
  return { ok: true, message: 'Medicine check-ins are off. Nobody outside your family can ask anymore.' };
}

/** Every check-in, for the subject (their own) or the family's adults (everyone's). */
export async function listCareCheckins(ctx: KinDeps, input: { familyId: string; byMemberId: string }): Promise<Result<{ records: CareCheckinRecord[] }>> {
  const family = await ctx.os.getFamily(input.familyId);
  const viewer = family?.members.find((m) => m.id === input.byMemberId);
  if (!family || !viewer) return { ok: false, reason: 'Unknown family member.' };
  const all = await ctx.kin.listCareRecords(family.id);
  return { ok: true, records: isManager(viewer) ? all : all.filter((r) => r.subjectMemberId === input.byMemberId) };
}

async function answerAsk(ctx: CareContext, family: Family, askerFamilyId: string, ask: { topic: CareTopic; subjectRef: string; askerRef: string }, linkId: string) {
  const link = await activeLinkBetween(ctx, family.id, askerFamilyId);
  const grant = link && link.id === linkId
    ? (await ctx.kin.listCareGrants(family.id)).find((g) => !g.revokedAt && g.linkId === link.id && g.askerFamilyId === askerFamilyId
      && g.topic === ask.topic && g.subjectRef === ask.subjectRef && g.askerMemberIds.includes(ask.askerRef))
    : undefined;
  let answer: CareAnswer = 'not_shared';
  if (grant && family.members.some((m) => m.id === grant.subjectMemberId)) {
    const source = ctx.care ?? noCareSource;
    try {
      answer = await source.medicationTakenToday({ familyId: family.id, memberId: grant.subjectMemberId, dayKey: dayKeyInTz(ctx.now(), family.timezone) });
    } catch {
      answer = 'unknown';
    }
    if (!['taken', 'not_yet', 'unknown'].includes(answer)) answer = 'unknown';
  }
  const at = ctx.now().toISOString();
  const record: CareCheckinRecord = {
    id: ctx.id(), familyId: family.id, subjectMemberId: grant?.subjectMemberId ?? '', askerFamilyId, askerMemberId: ask.askerRef,
    topic: ask.topic, answer, at,
  };
  if (grant) await ctx.kin.insertCareRecord(record);
  else await ctx.os.audit({ familyId: family.id, at, actor: 'kin', action: 'kin.care_ask_refused', target: askerFamilyId, detail: ask.subjectRef });
  await ctx.send({
    fromFamilyId: family.id, toFamilyId: askerFamilyId, idempotencyKey: `care-answer:${ctx.id()}`,
    payload: { kind: 'care.answer', topic: ask.topic, subjectRef: ask.subjectRef, answer, asOf: at },
  });
  return answer;
}

/** The subject family's Chief of Staff handles a request or an ask. */
async function subjectReceives(ctx: CareContext, message: KinMessage) {
  const p = message.payload;
  const family = await ctx.os.getFamily(message.toFamilyId);
  if (!family) return;
  if (p.kind === 'care.access_request') {
    const adults = family.members.filter((m) => !isMinor(m)).map((m) => m.id);
    await notice(ctx, family.id, adults,
      `${p.askerName}, from a linked family, would like to check whether ${p.subjectRef} took today's medicine. Only that person can turn it on, and they'd see "taken" or "not yet", never the medicine or the reason for it.`,
      message.id);
    await ctx.os.audit({ familyId: family.id, at: ctx.now().toISOString(), actor: 'kin', action: 'kin.care_access_received', target: message.id, detail: p.askerName });
    return;
  }
  if (p.kind === 'care.ask') {
    await answerAsk(ctx, family, message.fromFamilyId, p, message.linkId);
  }
}

export async function careReceives(ctx: CareContext, message: KinMessage) {
  if (message.payload.kind === 'care.answer') return askerReceives(ctx, message);
  return subjectReceives(ctx, message);
}
