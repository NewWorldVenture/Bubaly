// The repair loop: attempt, check, repair, stop.
//
// Three rules, from the "harness, loops and graphs" guide Daniel shared
// (December 18), applied to Bubaly's bots:
//
//   1. The producer never decides on its own that it is finished. A separate
//      check does, and only a passing check makes a result `accepted`.
//   2. A failed attempt feeds the next one: its draft and its exact defects go
//      back in, so the next try repairs rather than starts over.
//   3. Every run ends in one of three named states, and running out of tries
//      never turns the last draft into an accepted result:
//        - accepted:  the check passed.
//        - blocked:   the next useful step needs a person, access or
//                     information the bot does not have. Not a failure: it is
//                     the bot correctly refusing to guess.
//        - exhausted: no progress (the same defects came back on an unchanged
//                     draft), or the attempt or tool-call budget ran out.
//
// The loop is pure: the producer, checker and checkpoint are passed in, so it
// runs the same against the mock engine in tests and Bubaly_Bot's runtime.

import { defectSetKey, type Defect } from './defects';

export type CheckResult =
  | { verdict: 'pass' }
  | { verdict: 'repair'; defects: Defect[] }
  | { verdict: 'blocked'; defects: Defect[] };

export type Attempt<T> = { draft: T; toolCalls?: number };

export type LoopTerminal<T> =
  | { status: 'accepted'; artifact: T; attempts: number; toolCalls: number }
  | { status: 'blocked'; defects: Defect[]; lastDraft: T | null; attempts: number; toolCalls: number }
  | {
      status: 'exhausted';
      reason: 'attempts' | 'stalled' | 'tool_budget';
      defects: Defect[];
      lastDraft: T | null;
      attempts: number;
      toolCalls: number;
    };

export type LoopCheckpoint<T> = { attempt: number; draft: T; check: CheckResult };

export type LoopOptions<T> = {
  /** Make a draft. `previous` and `defects` are null on the first attempt. */
  produce: (previous: T | null, defects: Defect[] | null, attempt: number) => Promise<Attempt<T>>;
  /** Decide whether a draft is done. Never the producer's own say-so. */
  check: (draft: T) => Promise<CheckResult> | CheckResult;
  /** Persist each attempt outside the conversation, so a run can be inspected or resumed. */
  checkpoint?: (entry: LoopCheckpoint<T>) => Promise<void> | void;
  /** How two drafts compare; defaults to JSON equality. Used to spot a stalled loop. */
  sameDraft?: (a: T, b: T) => boolean;
  maxAttempts: number;
  /** Optional cap on tool calls across all attempts. */
  maxToolCalls?: number;
};

const jsonEqual = <T>(a: T, b: T) => JSON.stringify(a) === JSON.stringify(b);

export const MAX_LOOP_ATTEMPTS = 5;

export async function runRepairLoop<T>(options: LoopOptions<T>): Promise<LoopTerminal<T>> {
  const { produce, check, checkpoint, maxAttempts, maxToolCalls } = options;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > MAX_LOOP_ATTEMPTS) {
    throw new RangeError(`maxAttempts must be a whole number from 1 to ${MAX_LOOP_ATTEMPTS}`);
  }
  if (maxToolCalls !== undefined && (!Number.isInteger(maxToolCalls) || maxToolCalls < 0)) {
    throw new RangeError('maxToolCalls must be a whole number, 0 or more');
  }
  const sameDraft = options.sameDraft ?? jsonEqual;

  let previous: T | null = null;
  let defects: Defect[] | null = null;
  let toolCalls = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const { draft, toolCalls: used = 0 } = await produce(previous, defects, attempt);
    toolCalls += Math.max(0, used);
    const result = await check(draft);
    await checkpoint?.({ attempt, draft, check: result });

    if (result.verdict === 'pass') return { status: 'accepted', artifact: draft, attempts: attempt, toolCalls };
    if (result.verdict === 'blocked') {
      return { status: 'blocked', defects: result.defects, lastDraft: draft, attempts: attempt, toolCalls };
    }
    // Same problems on an unchanged draft: another identical try is not worth paying for.
    const stalled = previous !== null && defects !== null
      && sameDraft(previous, draft) && defectSetKey(defects) === defectSetKey(result.defects);
    if (stalled) {
      return { status: 'exhausted', reason: 'stalled', defects: result.defects, lastDraft: draft, attempts: attempt, toolCalls };
    }
    if (maxToolCalls !== undefined && toolCalls >= maxToolCalls && attempt < maxAttempts) {
      return { status: 'exhausted', reason: 'tool_budget', defects: result.defects, lastDraft: draft, attempts: attempt, toolCalls };
    }
    previous = draft;
    defects = result.defects;
  }
  return { status: 'exhausted', reason: 'attempts', defects: defects ?? [], lastDraft: previous, attempts: maxAttempts, toolCalls };
}
