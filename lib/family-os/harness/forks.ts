// Typed decisions at the forks between bots.
//
// From the Grok Bot playbook Daniel shared (December 18): most of what happens
// between bots is not writing but small decisions. Who takes this next? Is
// this research good enough? Is it done? May this action run? Each fork gets
// a fixed menu, the model picks from it, and Bubaly acts on the pick. Two
// rules make the menu work: only list options that exist right now, and pair
// every "which one" with a yes or no on whether any of them is worth doing.
//
// The model's pick is untrusted like any other model output: an answer that
// is not on the menu is sent back once with the exact defect, then the fork
// falls back to its safe default rather than guessing.

import type { Defect } from './defects';
import type { Gate } from './reversibility';

export type ForkKind = 'route' | 'check' | 'done' | 'guard';

/** The options each fork can ever offer. `route` adds the agents and bots available now. */
export const FORK_OPTIONS = {
  route: ['human_review'],
  check: ['accept', 'verify_more', 'reject'],
  done: ['complete', 'verify_more', 'incomplete'],
  guard: ['allow', 'confirm', 'human_review', 'deny'],
} as const satisfies Record<ForkKind, readonly string[]>;

/** What a fork does when the model cannot give a usable answer: the careful choice. */
export const SAFE_DEFAULT: Record<ForkKind, string> = {
  route: 'human_review',
  check: 'verify_more',
  done: 'incomplete',
  guard: 'human_review',
};

export type Menu = { kind: ForkKind; question: string; options: string[] };

/**
 * Build the menu for one fork from what exists right now.
 *
 * - route: the agents or bots that are available, plus human_review.
 * - guard: the gate from the reversibility ladder caps the menu, so an
 *   action that must ask first can never be answered "allow".
 * - check and done: the fixed options.
 */
export function buildMenu(kind: ForkKind, question: string, opts: { available?: readonly string[]; gate?: Gate } = {}): Menu {
  let options: string[];
  if (kind === 'route') {
    options = [...new Set([...(opts.available ?? []).filter((o) => o.trim()), 'human_review'])];
  } else if (kind === 'guard') {
    const gate = opts.gate ?? 'ask_first';
    options = gate === 'refuse' ? ['deny'] : gate === 'run' || gate === 'run_logged' ? [...FORK_OPTIONS.guard] : ['confirm', 'human_review', 'deny'];
  } else {
    options = [...FORK_OPTIONS[kind]];
  }
  return { kind, question, options };
}

export type ForkAnswer = { choice: string; probability: number | null };

/** Read one answer: a bare option, or JSON like {"choice":"accept","probability":0.8}. */
export function readForkAnswer(raw: string, menu: Menu): { ok: true; answer: ForkAnswer } | { ok: false; defect: Defect } {
  const text = raw.trim();
  let choice: unknown = text;
  let probability: unknown = null;
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      choice = parsed.choice;
      probability = parsed.probability ?? null;
    } catch {
      choice = undefined;
    }
  }
  const pick = typeof choice === 'string' ? choice.trim().toLowerCase() : '';
  if (!menu.options.includes(pick)) {
    return { ok: false, defect: { code: 'NOT_ON_MENU', target: menu.kind, action: `Answer with exactly one of: ${menu.options.join(', ')}.` } };
  }
  const p = typeof probability === 'number' && probability >= 0 && probability <= 1 ? probability : null;
  return { ok: true, answer: { choice: pick, probability: p } };
}

export type ForkDecision = ForkAnswer & { fallback: boolean; attempts: number; defects: Defect[] };

export type Ask = (menu: Menu, feedback: Defect[]) => Promise<string>;

/**
 * Ask one typed question. A pick below `minProbability` counts as no answer.
 * On no usable answer after `maxAttempts` (1 to 3), the fork takes its safe
 * default and says so.
 */
export async function decideFork(menu: Menu, ask: Ask, opts: { maxAttempts?: number; minProbability?: number } = {}): Promise<ForkDecision> {
  const maxAttempts = Math.min(Math.max(opts.maxAttempts ?? 2, 1), 3);
  const defects: Defect[] = [];
  const fallback = (attempts: number): ForkDecision => ({
    choice: menu.options.includes(SAFE_DEFAULT[menu.kind]) ? SAFE_DEFAULT[menu.kind] : menu.options[menu.options.length - 1],
    probability: null, fallback: true, attempts, defects,
  });
  if (menu.options.length === 1) return { choice: menu.options[0], probability: null, fallback: false, attempts: 0, defects };

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let raw: string;
    try {
      raw = await ask(menu, defects.slice(-1));
    } catch {
      return fallback(attempt);
    }
    const read = readForkAnswer(raw, menu);
    if (!read.ok) {
      defects.push(read.defect);
      continue;
    }
    if (opts.minProbability !== undefined && read.answer.probability !== null && read.answer.probability < opts.minProbability) {
      defects.push({ code: 'NOT_SURE_ENOUGH', target: menu.kind, action: 'Too unsure to act on; a person should look.' });
      return fallback(attempt);
    }
    return { ...read.answer, fallback: false, attempts: attempt, defects };
  }
  return fallback(maxAttempts);
}

/**
 * "Which one" always picks something, even when every option is bad. So ask
 * first whether any of them is worth doing at all, and only then which.
 */
export async function decideWhich(
  question: string,
  options: readonly string[],
  ask: Ask,
  opts: { maxAttempts?: number } = {},
): Promise<{ worthIt: false; decision: ForkDecision } | { worthIt: true; decision: ForkDecision }> {
  const gate: Menu = { kind: 'check', question: `Is any of these worth doing at all? ${options.join(', ')}`, options: ['yes', 'no'] };
  const gateDecision = await decideFork(gate, ask, opts);
  // An unusable answer to the gate means no: doing nothing is the careful choice.
  if (gateDecision.fallback || gateDecision.choice !== 'yes') return { worthIt: false, decision: gateDecision };
  const menu: Menu = { kind: 'route', question, options: [...new Set(options)] };
  const decision = await decideFork(menu, ask, opts);
  if (decision.fallback) return { worthIt: false, decision };
  return { worthIt: true, decision };
}
