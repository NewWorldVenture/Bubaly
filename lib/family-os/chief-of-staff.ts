// Bubaly, the family Chief of Staff — first workflow: schedule a family event.
//
//   request → requester checked → engine interprets → each member's bot shares
//   busy time (with consent) → common free slots → proposal + approval →
//   approval decided → slot re-checked → event created → members notified →
//   workflow recorded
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
import { approversFor, authorizeRequester, chiefOfStaffDecision, mayShareFreeBusy } from './policy';
import type { FamilyOsStore } from './store';
import type {
  Approval, BusyBlock, CalendarEvent, Family, FamilyMember, ProposedSlot, Workflow, WorkflowStepKind,
} from './types';

export const APPROVAL_TTL_MS = 48 * 60 * 60 * 1000;
const MAX_OPTIONS = 3;
const MIN_GAP_BETWEEN_OPTIONS_MS = 60 * 60 * 1000;

export type ChiefOfStaffDeps = {
  store: FamilyOsStore;
  engine?: BotEngine;
  now?: () => Date;
  id?: () => string;
};

export type RequestResult =
  | { status: 'awaiting_approval'; workflow: Workflow; approval: Approval; message: string }
  | { status: 'refused' | 'no_slots' | 'needs_details'; workflow: Workflow; message: string };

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

  async function refuse(workflow: Workflow, status: 'refused' | 'no_slots' | 'needs_details', message: string): Promise<RequestResult> {
    workflow.state = 'refused';
    step(workflow, 'workflow_refused', 'bubaly', message);
    await store.saveWorkflow(workflow);
    await audit(workflow.familyId, 'bubaly', 'workflow.refused', workflow.id, message);
    return { status, workflow, message };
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
    await audit(family.id, input.requestedBy, 'workflow.requested', workflow.id, 'schedule_family_event');

    const requester = authorizeRequester(family, input.requestedBy, at.getTime());
    if (!requester.ok) return refuse(workflow, 'refused', requester.reason);
    step(workflow, 'requester_authorized', 'policy', requester.decision.reason);

    const intent = parseFamilyIntent(await engine.interpret({ text: input.text, now: at, timezone: family.timezone }));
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
      const blocks = await memberBotFreeBusy(store, family, member, range);
      if (blocks === null) {
        unshared.push(member.id);
        continue;
      }
      busy.push(...blocks.map((b) => ({ starts_at: b.startsAt, ends_at: b.endsAt })));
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
    return {
      status: 'awaiting_approval', workflow, approval,
      message: `${intent.title}: everyone is free at these times.\n\n${lines}${caveat}\n\nWhich one should I put on the family calendar?`,
    };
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

    for (const memberId of attendeeIds) {
      await store.insertNotification({
        id: newId(), familyId: family.id, workflowId: workflow.id, toMemberId: memberId, channel: 'in_app',
        body: `${approval.title} is on the family calendar: ${slot.label}.`, delivery: isDemo ? 'demo_recorded' : 'recorded',
      });
    }
    step(workflow, 'members_notified', 'bubaly', `In-app notice recorded for ${names(family, attendeeIds)}. No email or text was sent.`);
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
