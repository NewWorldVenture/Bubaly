// Where the Chief of Staff sends work that is not a family event (spec §4:
// Bubaly hands work to the right specialists; Daniel's diagram, December 18:
// specialists work for the Chief of Staff, never for a member's bot directly).
//
// The desk is a seam. The specialist agents live in lib/family-os/specialists
// (routing, hard limits, the runner and its engine); `fromSpecialistReport`
// below is the whole contract between the two, so wiring the real desk is
// one function: route the request, run the lead agent at the asker's bot
// level, and map its report.
//
// What the desk returns is a summary for the asker. Only a write the family's
// own trust settings held (an approval a parent can answer in Approvals) is
// counted as waiting for a yes. A write the specialist only proposed is not
// saved anywhere yet, so it is passed on as a suggestion, never as something
// waiting (spec §13: never say a thing is queued unless it is).

import type { FamilyMember, PermissionLevel } from './types';

export type SpecialistDeskInput = {
  familyId: string;
  workflowId: string;
  memberId: string;
  role: FamilyMember['role'];
  text: string;
  /** The asker's bot level. A child's bot observes, so its specialists may only look things up. */
  level: PermissionLevel;
  timezone: string;
};

export type SpecialistDeskAnswer = {
  agentName: string;
  engine: 'mock' | 'bubaly_bot_runtime';
  /** True when the agent said no outright and nothing was looked up or proposed. */
  refused: boolean;
  message: string;
  /** Changes that really happened and were re-read. */
  done: string[];
  /** Changes the family's trust settings held for a person's yes, each saved as an approval. */
  waitingForYes: number;
  /** Changes a specialist would make, not saved and not done. */
  suggested: string[];
};

export interface SpecialistDesk {
  handle(input: SpecialistDeskInput): Promise<SpecialistDeskAnswer>;
}

/** The parts of a specialist report the desk needs (lib/family-os/specialists/runner AgentReport). */
export type SpecialistReportLike = {
  agentName: string;
  engine: 'mock' | 'bubaly_bot_runtime';
  refusal: string | null;
  message: string;
  done: string[];
  results: Array<{ status: string; why?: string }>;
};

export function fromSpecialistReport(report: SpecialistReportLike): SpecialistDeskAnswer {
  const waiting = report.results.filter((r) => r.status === 'held_by_family_settings').length;
  const suggested = report.results
    .filter((r) => r.status === 'needs_your_ok' || r.status === 'suggestion')
    .map((r) => (r.why ?? '').trim())
    .filter(Boolean)
    .slice(0, 3);
  return {
    agentName: report.agentName,
    engine: report.engine,
    refused: report.refusal !== null,
    message: (report.refusal ?? report.message).slice(0, 600),
    done: report.done.slice(0, 5),
    waitingForYes: waiting,
    suggested: report.refusal !== null ? [] : suggested,
  };
}

/**
 * What the asker's bot tells them, in plain words. `approvers` names who says
 * yes to held changes when it is not the asker (a child's or teen's ask).
 */
export function deskReply(answer: SpecialistDeskAnswer, approvers: string | null): string {
  const lines = [answer.message.trim()];
  if (answer.done.length) lines.push(`Done: ${answer.done.join('; ')}.`);
  if (answer.suggested.length) lines.push(`Not done, only suggested: ${answer.suggested.join('; ')}.`);
  const count = answer.waitingForYes;
  if (count > 0) {
    const what = count === 1 ? 'One change is' : `${count} changes are`;
    lines.push(approvers ? `${what} waiting for ${approvers} to say yes.` : `${what} waiting for your yes.`);
  }
  return lines.filter(Boolean).join('\n\n');
}
