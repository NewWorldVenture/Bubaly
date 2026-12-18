// Draw the approval line at what cannot be undone.
//
// From the Grok Bot playbook Daniel shared (December 18): sort every action by
// whether a person could take it back in under a minute, not by how big the
// task is. Reading and preparing run alone; editing family-internal notes
// runs alone and is logged; anything that reaches people outside or cannot
// be undone asks first, always. And when a bot does ask, it brings a real
// proposal: exactly what will happen, to whom, and why, with the source, the
// cost and the consequence. "Approve?" is only useful when the person can see
// exactly what comes next.
//
// This sits under the family's trust settings and the specialists' own
// guardrails; it can only make a bot more careful, never less.

import type { PermissionLevel } from '../types';
import type { Defect } from './defects';
import type { ActionNeedingAPerson } from './work-orders';

/** Lowest first. The index is the playbook's level 0 to 4. */
export const REVERSIBILITY = ['read', 'prepare', 'edit', 'external', 'irreversible'] as const;
export type Reversibility = (typeof REVERSIBILITY)[number];

export type Gate = 'run' | 'run_logged' | 'ask_first' | 'refuse';

const LEVEL_ORDER: readonly PermissionLevel[] = ['observe', 'recommend', 'draft', 'execute_with_approval', 'preauthorized'];
const atLeast = (have: PermissionLevel, need: PermissionLevel) => LEVEL_ORDER.indexOf(have) >= LEVEL_ORDER.indexOf(need);

/** Where each action that always needs a person sits on the ladder. */
export const PERSON_ACTION_LEVEL: Record<ActionNeedingAPerson, Reversibility> = {
  spend_money: 'irreversible',
  create_account: 'irreversible',
  send_outside_family: 'external',
  publish: 'external',
  share_private_info: 'external',
  change_calendar_for_others: 'external',
};

/**
 * What a member bot at `permission` may do with an action at `level`.
 *
 * - read: always runs.
 * - prepare (drafts, summaries): runs from `recommend` up.
 * - edit (family-internal, reversible): runs and is logged only when the
 *   member preauthorized it; from `draft` up it asks first.
 * - external and irreversible: never run alone, even preauthorized. External
 *   asks from `draft` up; irreversible asks only from `execute_with_approval`
 *   up, because a bot that only drafts should not even propose it.
 */
export function gateFor(level: Reversibility, permission: PermissionLevel): Gate {
  switch (level) {
    case 'read':
      return 'run';
    case 'prepare':
      return atLeast(permission, 'recommend') ? 'run' : 'refuse';
    case 'edit':
      if (atLeast(permission, 'preauthorized')) return 'run_logged';
      return atLeast(permission, 'draft') ? 'ask_first' : 'refuse';
    case 'external':
      return atLeast(permission, 'draft') ? 'ask_first' : 'refuse';
    case 'irreversible':
      return atLeast(permission, 'execute_with_approval') ? 'ask_first' : 'refuse';
  }
}

/** What a bot brings to a person when it asks. Every field is required. */
export type Proposal = {
  /** Exactly what will happen: "Send this reply to the soccer coach". */
  action: string;
  /** The person, account or file affected. */
  target: string;
  /** Why, in a sentence. */
  reason: string;
  /** Where the reason comes from: a message, record or link. */
  source: string;
  /** What it costs; write "No cost" when there is none, rather than leaving it out. */
  cost: string;
  /** What happens after the yes, and whether it can be taken back. */
  consequence: string;
  level: Reversibility;
};

const PLACEHOLDER = /\[[^\]]*\]|\bTODO\b|\bTBD\b|^\?+$/i;
const VAGUE_ACTION = /^(?:approve|continue|proceed|go ahead|do it|ok)\??$/i;

/** Checks a proposal before it reaches a person. A bare "Approve?" is refused. */
export function validateProposal(p: Proposal): { ok: true } | { ok: false; defects: Defect[] } {
  const defects: Defect[] = [];
  for (const field of ['action', 'target', 'reason', 'source', 'cost', 'consequence'] as const) {
    const text = p[field]?.trim() ?? '';
    if (!text) defects.push({ code: 'MISSING_FIELD', target: field, action: `Say the ${field} plainly.` });
    else if (PLACEHOLDER.test(text)) defects.push({ code: 'UNFILLED_PLACEHOLDER', target: field, action: `Replace the placeholder in ${field}.` });
  }
  if (VAGUE_ACTION.test(p.action?.trim() ?? '')) {
    defects.push({ code: 'VAGUE_ACTION', target: 'action', action: 'Say exactly what will happen, not just "approve".' });
  }
  if (!(REVERSIBILITY as readonly string[]).includes(p.level)) {
    defects.push({ code: 'BAD_LEVEL', target: 'level', action: 'Pick read, prepare, edit, external or irreversible.' });
  } else if (p.level === 'read' || p.level === 'prepare') {
    defects.push({ code: 'NO_APPROVAL_NEEDED', target: 'level', action: 'Reading and preparing run without asking; do it and report.' });
  }
  return defects.length ? { ok: false, defects } : { ok: true };
}

/** The three lines a person reads on the approval card. */
export function proposalLines(p: Proposal): string[] {
  const undo = p.level === 'irreversible' ? 'This cannot be undone.' : p.level === 'external' ? 'Other people will see this.' : 'This can be changed later.';
  return [
    `What happens: ${p.action.trim()}`,
    `Who or what: ${p.target.trim()}`,
    `Why: ${p.reason.trim()} (${p.source.trim()}). Cost: ${p.cost.trim()}. ${p.consequence.trim()} ${undo}`,
  ];
}
