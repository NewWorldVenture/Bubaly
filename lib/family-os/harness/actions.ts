// Safe retries for anything that leaves Bubaly: an email, a text, a booking,
// an outside calendar change.
//
// A crash can land after the outside system did the thing but before Bubaly
// wrote that down. Retrying a lookup is harmless; sending the same text to a
// grandparent twice is not. So:
//
//   - Preparing an action and committing it are separate steps.
//   - Every action has an id derived from what it is (workflow, kind, target,
//     content), so the same action prepared twice is the same action, and the
//     id can go to the provider as its idempotency key where it takes one.
//   - An action whose outcome is unknown is reconciled (asked of the provider)
//     before anyone tries it again. It is never simply re-sent.
//   - An action on the family's "a person decides" list does not commit without
//     a recorded approval.
//
// The ledger here is in memory; a Supabase-backed one keeps the same contract.

import type { ActionNeedingAPerson } from './work-orders';

export type ActionState = 'prepared' | 'committing' | 'committed' | 'failed' | 'unknown';

export type PreparedAction = {
  id: string;
  familyId: string;
  workflowId: string;
  kind: string;
  target: string;
  /** A fingerprint of the content, so a changed message is a new action. */
  contentHash: string;
  needsApproval: ActionNeedingAPerson | null;
  approvedBy: string | null;
  state: ActionState;
  receipt: string | null;
  error: string | null;
};

/** FNV-1a, 32-bit, hex. Stable across runs and runtimes; not a security hash. */
export function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function actionId(input: { familyId: string; workflowId: string; kind: string; target: string; content: string }): string {
  const key = [input.familyId, input.workflowId, input.kind, input.target, fingerprint(input.content)].join('\u0000');
  return `act_${fingerprint(key)}${fingerprint(`${key}\u0001`)}`;
}

export type CommitOutcome =
  | { status: 'committed'; receipt: string; alreadyDone: boolean }
  | { status: 'needs_approval'; action: ActionNeedingAPerson }
  | { status: 'needs_reconcile'; message: string }
  | { status: 'in_flight' }
  | { status: 'failed'; error: string };

/** What the outside system says about one action id. `unknown` means it could not tell. */
export type ProviderLookup = (action: PreparedAction) => Promise<{ done: true; receipt: string } | { done: false } | { unknown: true }>;
export type ProviderSend = (action: PreparedAction) => Promise<{ ok: true; receipt: string } | { ok: false; error: string; maybeDone?: boolean }>;

export class ActionLedger {
  private readonly actions = new Map<string, PreparedAction>();

  prepare(input: {
    familyId: string; workflowId: string; kind: string; target: string; content: string;
    needsApproval?: ActionNeedingAPerson | null;
  }): PreparedAction {
    const id = actionId(input);
    const existing = this.actions.get(id);
    if (existing) return { ...existing };
    const action: PreparedAction = {
      id, familyId: input.familyId, workflowId: input.workflowId, kind: input.kind, target: input.target,
      contentHash: fingerprint(input.content), needsApproval: input.needsApproval ?? null,
      approvedBy: null, state: 'prepared', receipt: null, error: null,
    };
    this.actions.set(id, action);
    return { ...action };
  }

  get(familyId: string, id: string): PreparedAction | null {
    const action = this.actions.get(id);
    return action && action.familyId === familyId ? { ...action } : null;
  }

  /** Record a person's yes. The caller has already checked that this person may approve. */
  approve(familyId: string, id: string, approvedBy: string): boolean {
    const action = this.actions.get(id);
    if (!action || action.familyId !== familyId || action.state !== 'prepared') return false;
    action.approvedBy = approvedBy;
    return true;
  }

  /** Send once. Safe to call again after a crash, a timeout or a double click. */
  async commit(familyId: string, id: string, send: ProviderSend): Promise<CommitOutcome> {
    const action = this.actions.get(id);
    if (!action || action.familyId !== familyId) return { status: 'failed', error: 'No such action for this family.' };
    if (action.state === 'committed') return { status: 'committed', receipt: action.receipt ?? '', alreadyDone: true };
    if (action.state === 'committing') return { status: 'in_flight' };
    if (action.state === 'unknown') {
      return { status: 'needs_reconcile', message: 'It is not known whether this already went out. Check with the provider before trying again.' };
    }
    if (action.needsApproval && !action.approvedBy) return { status: 'needs_approval', action: action.needsApproval };

    action.state = 'committing';
    let result: Awaited<ReturnType<ProviderSend>>;
    try {
      result = await send({ ...action });
    } catch (error) {
      action.state = 'unknown';
      action.error = error instanceof Error ? error.message : String(error);
      return { status: 'needs_reconcile', message: 'The send did not report back, so it may or may not have gone out.' };
    }
    if (result.ok) {
      action.state = 'committed';
      action.receipt = result.receipt;
      action.error = null;
      return { status: 'committed', receipt: result.receipt, alreadyDone: false };
    }
    action.state = result.maybeDone ? 'unknown' : 'failed';
    action.error = result.error;
    return result.maybeDone
      ? { status: 'needs_reconcile', message: result.error }
      : { status: 'failed', error: result.error };
  }

  /** Ask the provider what happened to an `unknown` action, and settle it. Never sends. */
  async reconcile(familyId: string, id: string, lookup: ProviderLookup): Promise<PreparedAction | null> {
    const action = this.actions.get(id);
    if (!action || action.familyId !== familyId) return null;
    if (action.state !== 'unknown') return { ...action };
    const found = await lookup({ ...action });
    if ('unknown' in found) return { ...action };
    if (found.done) {
      action.state = 'committed';
      action.receipt = found.receipt;
    } else {
      // Not sent after all: back to prepared. Any approval still stands for this exact content.
      action.state = 'prepared';
    }
    action.error = null;
    return { ...action };
  }

  /** A failed send that definitely did not go out may be tried again. */
  retryable(familyId: string, id: string): boolean {
    const action = this.actions.get(id);
    if (!action || action.familyId !== familyId || action.state !== 'failed') return false;
    action.state = 'prepared';
    return true;
  }
}
