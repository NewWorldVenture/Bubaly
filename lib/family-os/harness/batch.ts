// A batch where one failure leaves one item open, not the whole run.
//
// From the Grok Bot playbook Daniel shared (December 18): a failed page load
// should leave one item unresolved, not restart the four that already
// finished. At most two attempts on the same failing step; the second only if
// something specific changed. Save finished work before retrying. If it still
// fails, record the exact error and the smallest next step, finish everything
// that does not depend on it, and stop.

export type BatchItem<I> = { id: string; input: I; dependsOn?: readonly string[] };

export type BatchFailure = { id: string; error: string; attempts: number; nextStep: string };

export type BatchResult<R> = {
  done: Record<string, R>;
  failed: BatchFailure[];
  /** Items not tried because something they depend on failed or is missing. */
  waiting: { id: string; blockedBy: string[] }[];
};

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Run each item once, in dependency order. Items already in `saved` are not
 * run again. `onDone` is called as each item finishes, so progress survives
 * a crash. A failed item gets a second attempt only when `whatChanged`
 * returns a reason; that reason is passed to the second attempt.
 */
export async function runBatch<I, R>(opts: {
  items: readonly BatchItem<I>[];
  work: (item: BatchItem<I>, attempt: number, changed: string | null) => Promise<R>;
  saved?: Readonly<Record<string, R>>;
  onDone?: (id: string, result: R) => Promise<void> | void;
  whatChanged?: (item: BatchItem<I>, error: string) => string | null;
  nextStep?: (item: BatchItem<I>, error: string) => string;
}): Promise<BatchResult<R>> {
  const done: Record<string, R> = { ...(opts.saved ?? {}) };
  const failed: BatchFailure[] = [];
  const waiting: { id: string; blockedBy: string[] }[] = [];
  const byId = new Map(opts.items.map((item) => [item.id, item]));
  const settled = new Set(Object.keys(done));
  const bad = new Set<string>();

  // Kahn's order; anything left over sits on a cycle.
  const order: BatchItem<I>[] = [];
  const indegree = new Map(opts.items.map((item) => [item.id, (item.dependsOn ?? []).filter((d) => byId.has(d)).length]));
  const queue = opts.items.filter((item) => indegree.get(item.id) === 0);
  while (queue.length) {
    const item = queue.shift() as BatchItem<I>;
    order.push(item);
    for (const other of opts.items) {
      if ((other.dependsOn ?? []).includes(item.id)) {
        indegree.set(other.id, (indegree.get(other.id) ?? 0) - 1);
        if (indegree.get(other.id) === 0) queue.push(other);
      }
    }
  }
  for (const item of opts.items) {
    if (!order.includes(item)) {
      failed.push({ id: item.id, error: 'Depends on itself through other items.', attempts: 0, nextStep: 'Remove the circular dependency.' });
      bad.add(item.id);
    }
  }

  for (const item of order) {
    if (settled.has(item.id)) continue;
    const blockedBy = (item.dependsOn ?? []).filter((d) => !settled.has(d) || bad.has(d));
    if (blockedBy.length) {
      waiting.push({ id: item.id, blockedBy });
      bad.add(item.id);
      continue;
    }
    let attempt = 1;
    let changed: string | null = null;
    for (;;) {
      try {
        const result = await opts.work(item, attempt, changed);
        done[item.id] = result;
        settled.add(item.id);
        await opts.onDone?.(item.id, result);
        break;
      } catch (err) {
        const error = message(err);
        changed = attempt === 1 ? opts.whatChanged?.(item, error) ?? null : null;
        if (changed) {
          attempt = 2;
          continue;
        }
        failed.push({ id: item.id, error, attempts: attempt, nextStep: opts.nextStep?.(item, error) ?? `Look at "${item.id}": ${error}` });
        bad.add(item.id);
        break;
      }
    }
  }
  return { done, failed, waiting };
}
