// Reading a family request with the repair loop.
//
// Today `parseFamilyIntent` turns any malformed engine answer into
// `unsupported`, and the request stops there. That is the right default for
// safety, but it treats two different things the same way:
//
//   - The engine said it cannot do this, or the request lacks a detail (no
//     day). That is `blocked`: ask the person, do not guess.
//   - The engine's answer was malformed (bad date, missing window). That is a
//     repairable defect: send the exact problem back and let it try again,
//     within a small budget.
//
// The repaired answer still goes through `parseFamilyIntent`, so a second try
// can never produce anything the first could not.

import { parseFamilyIntent, type BotEngine, type FamilyIntent, type InterpretInput } from '../engine';
import type { Defect } from './defects';
import { runRepairLoop, type LoopTerminal } from './loop';

/** The engine input plus the previous attempt's defects. Engines that ignore `feedback` still work. */
export type InterpretWithFeedback = InterpretInput & { feedback?: Defect[] };

export type InterpretOutcome =
  | { status: 'understood'; intent: Extract<FamilyIntent, { kind: 'schedule_family_event' }>; attempts: number }
  | { status: 'needs_person'; reason: string; attempts: number }
  | { status: 'not_understood'; reason: string; attempts: number };

type Draft = { raw: unknown; intent: FamilyIntent };

export async function interpretWithRepair(
  engine: BotEngine,
  input: InterpretInput,
  options: { maxAttempts?: number } = {},
): Promise<InterpretOutcome> {
  const result: LoopTerminal<Draft> = await runRepairLoop<Draft>({
    maxAttempts: options.maxAttempts ?? 2,
    produce: async (_previous, defects) => {
      const request: InterpretWithFeedback = defects ? { ...input, feedback: defects } : input;
      const raw = await engine.interpret(request);
      return { draft: { raw, intent: parseFamilyIntent(raw) } };
    },
    check: ({ raw, intent }) => {
      if (intent.kind === 'schedule_family_event') return { verdict: 'pass' };
      const saidUnsupported = !!raw && typeof raw === 'object' && (raw as { kind?: unknown }).kind === 'unsupported';
      const defects: Defect[] = [{
        code: saidUnsupported ? 'NEEDS_PERSON' : 'MALFORMED_ANSWER',
        target: 'intent',
        action: intent.reason,
      }];
      return saidUnsupported ? { verdict: 'blocked', defects } : { verdict: 'repair', defects };
    },
    // Compare what was parsed, not the raw object, so an answer that only reorders keys still counts as unchanged.
    sameDraft: (a, b) => JSON.stringify(a.intent) === JSON.stringify(b.intent) && JSON.stringify(a.raw) === JSON.stringify(b.raw),
  });

  if (result.status === 'accepted' && result.artifact.intent.kind === 'schedule_family_event') {
    return { status: 'understood', intent: result.artifact.intent, attempts: result.attempts };
  }
  const reason = result.status === 'accepted' ? 'Not something I can do yet.' : result.defects[0]?.action ?? 'Not something I can do yet.';
  return result.status === 'blocked'
    ? { status: 'needs_person', reason, attempts: result.attempts }
    : { status: 'not_understood', reason, attempts: result.attempts };
}
