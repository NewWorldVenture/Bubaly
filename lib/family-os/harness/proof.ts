// No proof, no done.
//
// From the Grok Bot playbook Daniel shared (December 18): before a bot reports
// a job as done, it lists what must be true for the result to be usable, marks
// each line pass, fail or unknown against a named source, makes one correction
// pass on the failed lines only, and if anything still fails or is unknown it
// returns "needs review" with the exact issue. A bot saying "verified" is not
// evidence; a checklist with a source next to each line is.

import type { Defect } from './defects';

export type Verdict = 'pass' | 'fail' | 'unknown';

export type ProofLine = {
  /** Stable id for the line, e.g. "names-the-thread", "price-from-source". */
  id: string;
  /** What must be true, in plain words. */
  claim: string;
  verdict: Verdict;
  /** Where the evidence is: a record id, a message id, a link. Required for pass. */
  source?: string | null;
  /** Why it failed or what is missing. */
  note?: string;
};

export type ProofResult =
  | { status: 'complete'; lines: ProofLine[] }
  | { status: 'needs_review'; lines: ProofLine[]; issues: Defect[] };

// A bot's own word for its work is not a source.
const NOT_A_SOURCE = /^(?:verified|checked|confirmed|done|ok|yes|self|me|bot|n\/?a|none|-+)$/i;

/** Is this a source a person could open, rather than the bot vouching for itself? */
export function isRealSource(source: string | null | undefined): boolean {
  const text = source?.trim() ?? '';
  return text.length > 0 && !NOT_A_SOURCE.test(text);
}

/**
 * Judge a checklist. Complete only when every required line is present and
 * every line passed with a real source. An empty checklist is never complete.
 */
export function judgeProof(lines: readonly ProofLine[], opts: { required?: readonly string[] } = {}): ProofResult {
  const issues: Defect[] = [];
  const out = lines.map((line) => ({ ...line }));
  if (out.length === 0) {
    issues.push({ code: 'NO_CHECKLIST', target: 'proof', action: 'List what must be true for this result to be usable, then check each line.' });
  }
  const seen = new Set<string>();
  for (const line of out) {
    if (seen.has(line.id)) {
      issues.push({ code: 'DUPLICATE_CHECK', target: line.id, action: 'Give each check its own id.' });
      continue;
    }
    seen.add(line.id);
    if (line.verdict === 'pass' && !isRealSource(line.source)) {
      issues.push({ code: 'NO_SOURCE', target: line.id, action: `Name where the evidence for "${line.claim}" is, or mark it unknown.` });
    } else if (line.verdict === 'fail') {
      issues.push({ code: 'FAILED_CHECK', target: line.id, action: line.note?.trim() || `Fix the result so "${line.claim}" holds.` });
    } else if (line.verdict === 'unknown') {
      issues.push({ code: 'UNVERIFIED', target: line.id, action: line.note?.trim() || `Find evidence for "${line.claim}" or say it is missing.` });
    }
  }
  for (const id of opts.required ?? []) {
    if (!seen.has(id)) issues.push({ code: 'MISSING_CHECK', target: id, action: `Check "${id}" before reporting.` });
  }
  return issues.length ? { status: 'needs_review', lines: out, issues } : { status: 'complete', lines: out };
}

export type ProvenResult<T> =
  | { status: 'complete'; artifact: T; lines: ProofLine[]; corrected: boolean }
  | { status: 'needs_review'; artifact: T; lines: ProofLine[]; issues: Defect[]; corrected: boolean };

/**
 * Draft, check, make one correction pass on the failed lines only, check
 * again, and report. Lines that were unknown are not "corrected" by guessing:
 * the correction pass is only told about the lines that failed. Whatever is
 * still open after that comes back as needs_review with the exact issues.
 */
export async function proveThenReport<T>(opts: {
  draft: () => Promise<T>;
  check: (artifact: T) => Promise<ProofLine[]> | ProofLine[];
  correct: (artifact: T, failed: Defect[]) => Promise<T>;
  required?: readonly string[];
}): Promise<ProvenResult<T>> {
  const artifact = await opts.draft();
  const first = judgeProof(await opts.check(artifact), { required: opts.required });
  if (first.status === 'complete') return { status: 'complete', artifact, lines: first.lines, corrected: false };

  const failed = first.issues.filter((d) => d.code === 'FAILED_CHECK');
  if (failed.length === 0) return { ...first, artifact, corrected: false };

  const fixed = await opts.correct(artifact, failed);
  const second = judgeProof(await opts.check(fixed), { required: opts.required });
  if (second.status === 'complete') return { status: 'complete', artifact: fixed, lines: second.lines, corrected: true };
  return { ...second, artifact: fixed, corrected: true };
}
