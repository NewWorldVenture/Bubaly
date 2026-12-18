// Defects: what a checker found wrong, written as a work order for the next
// attempt ("claim 4 has no source: find one or remove it"), never as a vague
// "try harder". A defect's `code` and `target` identify it across attempts, so
// the loop can tell an attempt that fixed something from one that only moved.

export type Defect = {
  /** Machine-readable kind, e.g. MALFORMED_ANSWER, MISSING_FIELD, SLOT_TAKEN. */
  code: string;
  /** What the defect is about: a field, a claim id, an event id. */
  target: string;
  /** What the next attempt should do about it, in plain words. */
  action: string;
};

/** A stable key for one defect, so the same problem is recognised on the next attempt. */
export function defectKey(defect: Defect): string {
  return `${defect.code}:${defect.target}`;
}

/** A stable key for a set of defects, independent of order and duplicates. */
export function defectSetKey(defects: readonly Defect[]): string {
  return [...new Set(defects.map(defectKey))].sort().join('|');
}
