// Bubaly, the family Chief of Staff — first workflow: schedule a family event.
//
//   member asks their own bot → the bot passes it up → requester checked →
//   engine interprets → the Chief of Staff asks each member's bot for busy time
//   and each bot reports back (with consent) → common free slots → proposal +
//   approval for the parents → approval decided → slot re-checked → event
//   created → each member's bot tells its owner → workflow recorded
//
// The family is a hub (owner's diagram, December 18): people talk to their own
// bot, bots talk only to the Chief of Staff, and every hop is a BotMessage.
//
// Honesty rules from the spec, enforced here rather than left to copy:
//   - Nothing is reported done until the store confirms the write.
//   - The demo calendar and the in-app notifications are labelled as such; no
//     message says an outside calendar changed or an email or text was sent.
//   - Private events never leave a member's bot; only their busy time does.

import { randomUUID } from 'node:crypto';
import { findFreeSlots, type BusyEvent } from '@/lib/calendar/scheduling';
import { zonedTimeMs } from '@/lib/services/scope';
import { defaultFamilyBotEngine, parseFamilyIntent, type BotEngine } from './engine';
import { approversFor, asksAsSuggestion, authorizeRequester, chiefOfStaffDecision, defaultBotLevel, mayShareFreeBusy } from './policy';
import { deskReply, type SpecialistDesk } from './specialist-desk';
import type { FamilyOsStore } from './store';
import type {
  Approval, BusyBlock, CalendarEvent, Family, FamilyMember, MessageEdge, PermissionLevel, ProposedSlot, Workflow, WorkflowStepKind,
} from './types';

export const APPROVAL_TTL_MS = 48 * 60 * 60 * 1000;
const MAX_OPTIONS = 3;
const MIN_GAP_BETWEEN_OPTIONS_MS = 60 * 60 * 1000;

export type ChiefOfStaffDeps = {
  store: FamilyOsStore;
  engine?: BotEngine;
  /**
   * Where requests that are not a family event go. Without one, the Chief of
   * Staff says it can only plan family events for now.
   */
  specialists?: SpecialistDesk;
  now?: () => Date;
  id?: () => string;
};

export type RequestResult =
  | { status: 'awaiting_approval'; workflow: Workflow; approval: Approval; message: string }
  | { status: 'answered'; workflow: Workflow; message: string }
  | { status: 'refused' | 'no_slots' | 'needs_details'; workflow: Workflow; message: string };

/** Said when nothing but a family event can be handled yet. */
export const ONLY_FAMILY_EVENTS_FOR_NOW = 'For now I can plan family events, like a family dinner on Friday. What would you like to plan?';

export type DecideResult =
  | { status: 'completed'; workflow: Workflow; event: CalendarEvent; message: string }
  | { status: 'rejected' | 'expired' | 'slot_taken'; workflow: Workflow; message: string }
  | { status: 'error'; message: string };

/** The member bot side of the conversation: answers the Chief of Staff with busy time only. */
export async function memberBotFreeBusy(
  store: FamilyOsStore, family: Family, member: FamilyMember, range: { from: string; to: string },
): Promise<BusyBlock[] | null> {
  const bot = family.memberBots.find((b) => b.memberId === member.id);
  if (!mayShareFreeBusy(member, bot)) return null;
  const events = await store.listEvents(family.id, range, member.id);
  return events.map((e) => ({ startsAt: e.startsAt, endsAt: e.endsAt }));
}

function formatSlot(startMs: number, endMs: number, tz: string): string {
  const day = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: tz }).format(startMs);
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
  return `${day}, ${time.format(startMs)} to ${time.format(endMs)}`;
}

function names(family: Family, ids: string[]): string {
  const list = ids.map((id) => family.members.find((m) => m.id === id)?.name ?? 'someone');
  return list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

export function createChiefOfStaff(deps: ChiefOfStaffDeps) {
  const store = deps.store;
  const engine = deps.engine ?? defaultFamilyBotEngine();
  const now = deps.now ?? (() => new Date());
  const newId = deps.id ?? (() => randomUUID());
  const isDemo = store.provider === 'demo';

  function step(workflow: Workflow, kind: WorkflowStepKind, actor: string, detail: string) {
    workflow.steps.push({ kind, at: now().toISOString(), actor, detail });
  }

  async function audit(familyId: string, actor: string, action: string, target: string, detail: string) {
    await store.audit({ familyId, at: now().toISOString(), actor, action, target, detail });
  }

  /** One hop on the hub. `memberId` is whose bot it is; there is no way to address one bot from another. */
  async function hop(workflow: Workflow, memberId: string, edge: MessageEdge, body: string) {
    await store.insertMessage({
      id: newId(), familyId: workflow.familyId, memberId, edge, workflowId: workflow.id, body: body.slice(0, 4000), at: now().toISOString(),
    });
  }

  /** The Chief of Staff's answer travels back down to the requester's bot, which tells them. */
  async function answer(workflow: Workflow, message: string) {
    await hop(workflow, workflow.requestedBy, 'chief_to_bot', message);
    await hop(workflow, workflow.requestedBy, 'bot_to_member', message);
  }

  /**
   * `from`: who says no. `chief` once the request reached the Chief of Staff;
   * `bot` when the asker's own bot stops it before passing it up; `nobody`
   * when the asker is not a member of this family and has no bot here.
   */
  async function refuse(
    workflow: Workflow, status: 'refused' | 'no_slots' | 'needs_details', message: string, from: 'chief' | 'bot' | 'nobody' = 'chief',
  ): Promise<RequestResult> {
    const actor = from === 'bot' ? `bot:${workflow.requestedBy}` : 'bubaly';
    workflow.state = 'refused';
    step(workflow, 'workflow_refused', actor, message);
    await store.saveWorkflow(workflow);
    await audit(workflow.familyId, actor, 'workflow.refused', workflow.id, message);
    if (from === 'chief') await answer(workflow, message);
    if (from === 'bot') await hop(workflow, workflow.requestedBy, 'bot_to_member', message);
    return { status, workflow, message };
  }

  /**
   * Anything that is not a family event goes to the specialists (spec §4).
   * They work for the Chief of Staff and answer to it; the answer then goes
   * down to the asker's bot, the same way every other answer does.
   */
  async function handOff(workflow: Workflow, family: Family, member: FamilyMember, level: PermissionLevel): Promise<RequestResult> {
    workflow.kind = 'specialist_request';
    if (!deps.specialists) return refuse(workflow, 'needs_details', ONLY_FAMILY_EVENTS_FOR_NOW);
    step(workflow, 'handed_to_specialist', 'bubaly', 'Bubaly passed the request to the specialists.');
    let reply;
    try {
      reply = await deps.specialists.handle({
        familyId: family.id, workflowId: workflow.id, memberId: member.id, role: member.role,
        text: workflow.requestText, level, timezone: family.timezone,
      });
    } catch {
      return refuse(workflow, 'refused', "I couldn't reach the specialists just now, so nothing was looked up or changed. Try again in a little while.");
    }
    if (reply.refused) return refuse(workflow, 'refused', reply.message);
    const approvers = asksAsSuggestion(member) ? names(family, approversFor(family)) : null;
    const message = deskReply(reply, approvers);
    workflow.state = 'answered';
    step(workflow, 'specialist_answered', `specialist:${reply.agentName}`,
      `${reply.agentName} answered (${reply.engine}); ${reply.done.length} done, ${reply.waitingForYes} waiting for a yes.`);
    await store.saveWorkflow(workflow);
    await audit(family.id, 'bubaly', 'workflow.answered', workflow.id, reply.agentName);
    await answer(workflow, message);
    return { status: 'answered', workflow, message };
  }

  /** Spec §18 steps 1–5: receive, check calendars, suggest times, propose, ask for confirmation. */
  async function handleRequest(input: { familyId: string; requestedBy: string; text: string }): Promise<RequestResult> {
    const family = await store.getFamily(input.familyId);
    if (!family) throw new Error('Unknown family');
    const at = now();
    const workflow: Workflow = {
      id: newId(), familyId: family.id, kind: 'schedule_family_event', requestText: input.text.slice(0, 2000),
      requestedBy: input.requestedBy, state: 'received', steps: [],
    };
    step(workflow, 'request_received', 'bubaly', 'Request received by Bubaly.');
    await store.insertWorkflow(workflow);
    await audit(family.id, input.requestedBy, 'workflow.requested', workflow.id, 'family_request');

    // Every request reaches the Chief of Staff through the asker's own bot.
    const asker = family.members.find((m) => m.id === input.requestedBy);
    let askerLevel: PermissionLevel = 'observe';
    if (asker) {
      const askerBot = await store.ensureMemberBot(family.id, asker.id, defaultBotLevel(asker));
      askerLevel = askerBot.permissionLevel;
      await hop(workflow, asker.id, 'member_to_bot', workflow.requestText);
      if (askerBot.paused) {
        return refuse(workflow, 'refused', 'Your Bubaly is paused, so it did not pass this on. Turn it back on to ask the family Chief of Staff.', 'bot');
      }
    }
    const requester = authorizeRequester(family, input.requestedBy, at.getTime());
    if (!requester.ok) return refuse(workflow, 'refused', requester.reason, asker ? 'bot' : 'nobody');
    await hop(workflow, requester.member.id, 'bot_to_chief', `${requester.member.name} asks: ${workflow.requestText}`);
    step(workflow, 'forwarded_by_member_bot', `bot:${requester.member.id}`, `${requester.member.name}'s bot passed the request to Bubaly.`);
    step(workflow, 'requester_authorized', 'policy', requester.decision.reason);

    const intent = parseFamilyIntent(await engine.interpret({ text: input.text, now: at, timezone: family.timezone }));
    if (intent.kind === 'other') return handOff(workflow, family, requester.member, askerLevel);
    if (intent.kind !== 'schedule_family_event') return refuse(workflow, 'needs_details', intent.reason);
    step(workflow, 'request_interpreted', engine.kind,
      `${intent.title} on ${intent.dayKey}, ${intent.window.startHour}:00 to ${intent.window.endHour}:00, ${intent.durationMin} minutes.`);

    const cosDecision = chiefOfStaffDecision(requester.member, family, at.getTime());
    if (cosDecision.effect === 'deny') return refuse(workflow, 'refused', cosDecision.reason);

    const attendees = family.members.filter((m) => intent.participants === 'everyone' || m.role === 'parent' || m.role === 'adult');
    const windowStart = zonedTimeMs(intent.dayKey, intent.window.startHour, 0, family.timezone);
    const windowEnd = zonedTimeMs(intent.dayKey, intent.window.endHour, 0, family.timezone);
    const range = { from: new Date(windowStart).toISOString(), to: new Date(windowEnd).toISOString() };

    step(workflow, 'availability_requested', 'bubaly', `Asked ${names(family, attendees.map((m) => m.id))}'s bots when they are busy.`);
    const busy: BusyEvent[] = [];
    const unshared: string[] = [];
    for (const member of attendees) {
      // Every member has a bot; the Chief of Staff asks it, and it answers with busy time or a no.
      const bot = await store.ensureMemberBot(family.id, member.id, defaultBotLevel(member));
      if (!family.memberBots.some((b) => b.memberId === member.id)) family.memberBots.push(bot);
      await hop(workflow, member.id, 'chief_to_bot', `When is ${member.name} busy between ${range.from} and ${range.to}? Start and end times only.`);
      const blocks = await memberBotFreeBusy(store, family, member, range);
      if (blocks === null) {
        unshared.push(member.id);
        await hop(workflow, member.id, 'bot_to_chief', `${member.name} hasn't agreed to share busy times.`);
        continue;
      }
      busy.push(...blocks.map((b) => ({ starts_at: b.startsAt, ends_at: b.endsAt })));
      await hop(workflow, member.id, 'bot_to_chief', `${blocks.length} busy block(s), no details.`);
      step(workflow, 'availability_received', `bot:${member.id}`, `${member.name}'s bot shared ${blocks.length} busy block(s), no details.`);
    }
    // Shared family events (no owner) block everyone.
    const shared = (await store.listEvents(family.id, range)).filter((e) => e.visibility === 'shared' && e.ownerMemberId === null);
    busy.push(...shared.map((e) => ({ starts_at: e.startsAt, ends_at: e.endsAt })));

    const candidates = findFreeSlots(busy, {
      windowStart, windowEnd, durationMin: intent.durationMin, tz: family.timezone, granularityMin: 30, maxSuggestions: 20,
    });
    const options: ProposedSlot[] = [];
    for (const slot of candidates) {
      if (options.some((o) => Math.abs(Date.parse(o.startsAt) - slot.start) < MIN_GAP_BETWEEN_OPTIONS_MS)) continue;
      options.push({ startsAt: new Date(slot.start).toISOString(), endsAt: new Date(slot.end).toISOString(), label: formatSlot(slot.start, slot.end, family.timezone) });
      if (options.length === MAX_OPTIONS) break;
    }
    if (options.length === 0) {
      return refuse(workflow, 'no_slots', `Nobody has a free ${intent.durationMin}-minute stretch for ${intent.title.toLowerCase()} on that day. Want me to look at another day?`);
    }
    step(workflow, 'slots_suggested', 'bubaly', options.map((o) => o.label).join(' | '));

    const approval: Approval = {
      id: newId(), familyId: family.id, workflowId: workflow.id, title: intent.title,
      summary: `${intent.title} with ${names(family, attendees.map((m) => m.id))}.`
        + (unshared.length ? ` ${names(family, unshared)} hasn't shared when they're busy, so check with them.` : ''),
      requestedBy: requester.member.id, attendeeMemberIds: attendees.map((m) => m.id), approverMemberIds: approversFor(family), options, status: 'pending',
      expiresAt: new Date(at.getTime() + APPROVAL_TTL_MS).toISOString(),
    };
    await store.insertApproval(approval);
    workflow.state = 'awaiting_approval';
    workflow.approvalId = approval.id;
    step(workflow, 'approval_requested', 'bubaly', cosDecision.reason);
    await store.saveWorkflow(workflow);
    await audit(family.id, 'bubaly', 'approval.requested', approval.id, `${options.length} option(s)`);

    const lines = options.map((o, i) => `${i + 1}. ${o.label}`).join('\n');
    const caveat = unshared.length ? `\n\n${names(family, unshared)} hasn't shared when they're busy, so I couldn't check their evening.` : '';
    const message = asksAsSuggestion(requester.member)
      ? `${intent.title}: everyone is free at these times.\n\n${lines}${caveat}\n\nI've asked ${names(family, approval.approverMemberIds)} to pick one.`
      : `${intent.title}: everyone is free at these times.\n\n${lines}${caveat}\n\nWhich one should I put on the family calendar?`;
    await answer(workflow, message);
    return { status: 'awaiting_approval', workflow, approval, message };
  }

  /** Spec §18 steps 6–8: create the event once approved, notify, record. Safe to call twice. */
  async function decide(input: {
    familyId: string; approvalId: string; decidedBy: string; decision: 'approve' | 'reject'; option?: number;
  }): Promise<DecideResult> {
    const family = await store.getFamily(input.familyId);
    if (!family) return { status: 'error', message: 'Unknown family.' };
    let approval: Approval | null;
    try {
      approval = await store.getApproval(family.id, input.approvalId);
    } catch {
      return { status: 'error', message: 'That approval was not found.' };
    }
    if (!approval) return { status: 'error', message: 'That approval was not found.' };
    const workflow = await store.getWorkflow(family.id, approval.workflowId);
    if (!workflow) return { status: 'error', message: 'That plan was not found.' };

    // Idempotent replay: the same approval decided again returns what happened the first time.
    if (approval.status === 'approved' && workflow.eventId) {
      const event = await store.getEvent(family.id, workflow.eventId);
      if (event) return { status: 'completed', workflow, event, message: 'That was already approved and is on the family calendar.' };
    }
    if (approval.status === 'rejected') return { status: 'rejected', workflow, message: 'That plan was already declined.' };
    if (approval.status === 'expired') return { status: 'expired', workflow, message: 'That plan expired before anyone approved it.' };

    if (!approval.approverMemberIds.includes(input.decidedBy)) {
      return { status: 'error', message: 'Only a parent or adult in this family can approve this.' };
    }
    const at = now();
    if (Date.parse(approval.expiresAt) <= at.getTime()) {
      await store.decideApproval(family.id, approval.id, 'pending', { status: 'expired' });
      workflow.state = 'expired';
      step(workflow, 'approval_decided', 'bubaly', 'Expired before anyone decided.');
      await store.saveWorkflow(workflow);
      return { status: 'expired', workflow, message: 'That plan expired before anyone approved it. Want me to look again?' };
    }

    if (input.decision === 'reject') {
      const decided = await store.decideApproval(family.id, approval.id, 'pending', {
        status: 'rejected', decidedBy: input.decidedBy, decidedAt: at.toISOString(),
      });
      if (!decided) return { status: 'error', message: 'Someone else decided this first.' };
      workflow.state = 'rejected';
      step(workflow, 'approval_decided', input.decidedBy, 'Declined. Nothing was added.');
      await store.saveWorkflow(workflow);
      await audit(family.id, input.decidedBy, 'approval.rejected', approval.id, '');
      if (workflow.requestedBy !== input.decidedBy && family.members.some((m) => m.id === workflow.requestedBy)) {
        await answer(workflow, `${names(family, [input.decidedBy])} decided not to add ${approval.title.toLowerCase()} this time.`);
      }
      return { status: 'rejected', workflow, message: 'Okay, I left the calendar as it was.' };
    }

    const optionIndex = input.option ?? 0;
    const slot = approval.options[optionIndex];
    if (!Number.isInteger(optionIndex) || !slot) return { status: 'error', message: 'That time is not one of the options.' };

    // Calendars move while a proposal waits: check the slot again before writing.
    const attendeeIds = approval.attendeeMemberIds;
    for (const memberId of attendeeIds) {
      const member = family.members.find((m) => m.id === memberId);
      if (!member) continue;
      const blocks = await memberBotFreeBusy(store, family, member, { from: slot.startsAt, to: slot.endsAt });
      if (blocks && blocks.length > 0) {
        step(workflow, 'slot_rechecked', `bot:${member.id}`, `${member.name} is now busy then.`);
        await store.saveWorkflow(workflow);
        return { status: 'slot_taken', workflow, message: `${member.name} has something at ${slot.label} now. Pick another option, or I can look again.` };
      }
    }
    step(workflow, 'slot_rechecked', 'bubaly', 'Still free for everyone.');

    const decided = await store.decideApproval(family.id, approval.id, 'pending', {
      status: 'approved', decidedBy: input.decidedBy, decidedAt: at.toISOString(), chosenOption: optionIndex,
    });
    if (!decided) return { status: 'error', message: 'Someone else decided this first.' };
    step(workflow, 'approval_decided', input.decidedBy, `Approved ${slot.label}.`);
    await audit(family.id, input.decidedBy, 'approval.approved', approval.id, slot.label);

    const event: CalendarEvent = {
      id: newId(), familyId: family.id, title: approval.title, startsAt: slot.startsAt, endsAt: slot.endsAt,
      ownerMemberId: null, attendeeMemberIds: attendeeIds, visibility: 'shared', provider: store.provider, createdByWorkflowId: workflow.id,
    };
    await store.insertEvent(event);
    const stored = await store.getEvent(family.id, event.id);
    if (!stored) {
      workflow.state = 'failed';
      await store.saveWorkflow(workflow);
      return { status: 'error', message: 'The calendar did not save the event, so nothing was added.' };
    }
    workflow.eventId = stored.id;
    step(workflow, 'event_created', 'bubaly', `Added to the ${isDemo ? 'demo ' : ''}family calendar: ${slot.label}.`);
    await audit(family.id, 'bubaly', 'event.created', stored.id, slot.label);

    // Each member hears it from their own bot, which the Chief of Staff tells.
    const notice = `${approval.title} is on the family calendar: ${slot.label}.`;
    for (const memberId of attendeeIds) {
      if (!family.members.some((m) => m.id === memberId)) continue;
      await hop(workflow, memberId, 'chief_to_bot', notice);
      await hop(workflow, memberId, 'bot_to_member', notice);
      await store.insertNotification({
        id: newId(), familyId: family.id, workflowId: workflow.id, toMemberId: memberId, channel: 'in_app',
        body: notice, delivery: isDemo ? 'demo_recorded' : 'recorded',
      });
    }
    step(workflow, 'members_notified', 'bubaly', `Each bot told its owner in the app: ${names(family, attendeeIds)}. No email or text was sent.`);
    workflow.state = 'completed';
    step(workflow, 'workflow_completed', 'bubaly', 'Done.');
    await store.saveWorkflow(workflow);
    await audit(family.id, 'bubaly', 'workflow.completed', workflow.id, '');

    return {
      status: 'completed', workflow, event: stored,
      message: `${approval.title} is on the family calendar for ${slot.label}. I let ${names(family, attendeeIds)} know in the app. ${isDemo
        ? 'This is the demo calendar, so no outside calendar changed and no email or text went out.'
        : 'No email or text went out.'}`,
    };
  }

  return { handleRequest, decide };
}
