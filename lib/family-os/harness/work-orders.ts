// Work orders and reports: the handoff between the Chief of Staff and a
// member's bot.
//
// The family diagram (December 18) says the Chief of Staff sends work down to
// member bots and each bot reports back up, never bot to bot. The agent-team
// guide Daniel shared the same day adds what a good handoff carries:
//
//   - the task, and one owner for it,
//   - the actual inputs (never "[insert the research here]"),
//   - what is done so far and what is still open,
//   - what to return and when it counts as done,
//   - where to stop and ask a person.
//
// A work order always travels chief -> bot and a report bot -> chief, so a
// handoff cannot be expressed between two bots. The report check below is the
// rule "do not call work complete unless the responsible bot returned it".

import type { Defect } from './defects';

export type WorkStatus = 'not_started' | 'in_progress' | 'blocked' | 'ready' | 'done' | 'cancelled';

/** Actions a bot may prepare but only a person may approve. Mirrors the family's approval rules. */
export const ACTIONS_NEEDING_A_PERSON = [
  'spend_money', 'send_outside_family', 'publish', 'create_account', 'share_private_info', 'change_calendar_for_others',
] as const;
export type ActionNeedingAPerson = (typeof ACTIONS_NEEDING_A_PERSON)[number];

export type WorkInput = { label: string; /** A record id, artifact id or the text itself. */ value: string };

export type WorkOrder = {
  id: string;
  familyId: string;
  workflowId: string;
  /** Always the Chief of Staff. Bots do not hand work to each other. */
  from: 'chief_of_staff';
  /** The member whose bot owns this task. One owner per task. */
  ownerMemberId: string;
  task: string;
  inputs: WorkInput[];
  completedSoFar: string[];
  openQuestions: string[];
  /** What the bot returns, e.g. "busy blocks for Friday 5-9pm, no titles". */
  expectedOutput: string;
  /** The definition of done: checks the result must pass. */
  doneWhen: string[];
  /** What the bot must not do while working on this. */
  forbidden: string[];
  /** Steps the bot stops at and hands back for a person's yes. */
  stopAndAskFor: ActionNeedingAPerson[];
  limits: { attempts: number; toolCalls: number };
  /** Version of the order; a changed order gets a new version so a stale report can be refused. */
  version: number;
};

export type WorkReport = {
  workOrderId: string;
  workOrderVersion: number;
  familyId: string;
  /** Always the owner's bot reporting up to the Chief of Staff. */
  fromMemberId: string;
  status: Exclude<WorkStatus, 'not_started' | 'done' | 'cancelled'>;
  completed: string[];
  /** Where the result is: an artifact or record id. Required when `ready`. */
  resultRef: string | null;
  openQuestions: string[];
  /** Decisions only a person can make, with the action each would unlock. */
  needsAPerson: { action: ActionNeedingAPerson; question: string }[];
  defects: Defect[];
};

const PLACEHOLDER = /\[(?:insert|paste|add|todo|tbd|status|action)[^\]]*\]|\bTODO\b|\bTBD\b/i;
const hasPlaceholder = (text: string) => PLACEHOLDER.test(text);

export type Validation = { ok: true } | { ok: false; defects: Defect[] };

const validation = (defects: Defect[]): Validation => (defects.length ? { ok: false, defects } : { ok: true });

/** Checks a work order before it is sent. A weak handoff ("research done, start planning") is refused. */
export function validateWorkOrder(order: WorkOrder): Validation {
  const defects: Defect[] = [];
  const need = (field: string, action: string) => defects.push({ code: 'MISSING_FIELD', target: field, action });

  if (!order.task.trim()) need('task', 'Say what the bot should do.');
  if (!order.ownerMemberId.trim()) need('ownerMemberId', 'Name the one member whose bot owns this task.');
  if (!order.expectedOutput.trim()) need('expectedOutput', 'Say what the bot should return.');
  if (order.doneWhen.length === 0) need('doneWhen', 'Give at least one check that makes the result done.');
  order.inputs.forEach((input, i) => {
    if (!input.value.trim()) need(`inputs[${i}]`, `Attach the actual ${input.label || 'input'}, not a description of it.`);
  });

  const texts: [string, string][] = [
    ['task', order.task], ['expectedOutput', order.expectedOutput],
    ...order.inputs.map((input, i): [string, string] => [`inputs[${i}]`, input.value]),
    ...order.doneWhen.map((d, i): [string, string] => [`doneWhen[${i}]`, d]),
    ...order.openQuestions.map((q, i): [string, string] => [`openQuestions[${i}]`, q]),
  ];
  for (const [target, text] of texts) {
    if (hasPlaceholder(text)) {
      defects.push({ code: 'UNFILLED_PLACEHOLDER', target, action: 'Replace the bracketed placeholder with the real information.' });
    }
  }
  const { attempts, toolCalls } = order.limits;
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 5) {
    defects.push({ code: 'BAD_LIMIT', target: 'limits.attempts', action: 'Allow 1 to 5 attempts.' });
  }
  if (!Number.isInteger(toolCalls) || toolCalls < 0 || toolCalls > 100) {
    defects.push({ code: 'BAD_LIMIT', target: 'limits.toolCalls', action: 'Allow 0 to 100 tool calls.' });
  }
  if (!Number.isInteger(order.version) || order.version < 1) {
    defects.push({ code: 'BAD_VERSION', target: 'version', action: 'Start versions at 1.' });
  }
  return validation(defects);
}

/**
 * Checks a report against the order it answers before the Chief of Staff
 * believes it. A report is refused when it comes from a bot that does not own
 * the task, answers an older version of the order, says `ready` without a
 * result, or says `blocked` without saying what would unblock it.
 */
export function checkReport(order: WorkOrder, report: WorkReport): Validation {
  const defects: Defect[] = [];
  if (report.familyId !== order.familyId || report.workOrderId !== order.id) {
    defects.push({ code: 'WRONG_ORDER', target: 'workOrderId', action: 'Report on the order you were given.' });
    return validation(defects);
  }
  if (report.fromMemberId !== order.ownerMemberId) {
    defects.push({ code: 'NOT_THE_OWNER', target: 'fromMemberId', action: 'Only the owner\'s bot reports on this task.' });
  }
  if (report.workOrderVersion !== order.version) {
    defects.push({ code: 'STALE_ORDER', target: 'workOrderVersion', action: `Redo the work against version ${order.version} of the order.` });
  }
  if (report.status === 'ready' && !report.resultRef?.trim()) {
    defects.push({ code: 'NO_RESULT', target: 'resultRef', action: 'Attach the result, or report in_progress or blocked.' });
  }
  if (report.status === 'ready' && report.defects.length > 0) {
    defects.push({ code: 'READY_WITH_DEFECTS', target: 'status', action: 'Fix the open defects or report blocked.' });
  }
  if (report.status === 'blocked' && report.needsAPerson.length === 0 && report.openQuestions.length === 0 && report.defects.length === 0) {
    defects.push({ code: 'BLOCKED_WITHOUT_REASON', target: 'status', action: 'Say what is missing or who has to decide.' });
  }
  report.needsAPerson.forEach((ask, i) => {
    if (!order.stopAndAskFor.includes(ask.action) && !ACTIONS_NEEDING_A_PERSON.includes(ask.action)) {
      defects.push({ code: 'UNKNOWN_ACTION', target: `needsAPerson[${i}]`, action: 'Name an action from the family\'s approval list.' });
    }
    if (!ask.question.trim()) {
      defects.push({ code: 'MISSING_FIELD', target: `needsAPerson[${i}].question`, action: 'Ask the person a question they can answer.' });
    }
  });
  return validation(defects);
}

export type StatusRow = {
  workOrderId: string;
  task: string;
  ownerMemberId: string;
  status: WorkStatus;
  nextAction: string;
  needsAPerson: boolean;
};

/**
 * One line per task: who owns it, where it stands, what happens next, and
 * whether a person is needed. Only a report that passes `checkReport` moves a
 * task; anything else leaves it where it was, so the board never says done on
 * a bot's word alone. Tasks waiting on a person come first.
 */
export function statusBoard(orders: readonly WorkOrder[], reports: readonly WorkReport[]): StatusRow[] {
  const rows = orders.map((order): StatusRow => {
    const accepted = reports
      .filter((r) => r.workOrderId === order.id && checkReport(order, r).ok)
      .at(-1);
    if (!accepted) {
      return { workOrderId: order.id, task: order.task, ownerMemberId: order.ownerMemberId, status: 'not_started', nextAction: 'Waiting for the bot to start.', needsAPerson: false };
    }
    const needsAPerson = accepted.needsAPerson.length > 0;
    const nextAction = needsAPerson
      ? accepted.needsAPerson[0].question
      : accepted.status === 'ready'
        ? 'Bubaly checks the result.'
        : accepted.status === 'blocked'
          ? accepted.openQuestions[0] ?? accepted.defects[0]?.action ?? 'Blocked.'
          : 'The bot is working on it.';
    return { workOrderId: order.id, task: order.task, ownerMemberId: order.ownerMemberId, status: accepted.status, nextAction, needsAPerson };
  });
  return rows.sort((a, b) => Number(b.needsAPerson) - Number(a.needsAPerson));
}
