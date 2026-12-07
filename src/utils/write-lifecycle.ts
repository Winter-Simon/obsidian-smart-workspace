export type WriteOutcome =
  | { readonly path: string; readonly status: "fulfilled" }
  | { readonly path: string; readonly status: "rejected"; readonly error: unknown };

const active = new WeakMap<object, Set<Promise<WriteOutcome>>>();

/** Track the whole operation, including queue waits and write-back verification.
 * Registration precedes task invocation; rejection still reaches the caller. */
export async function trackWriteOperation<T>(scope: object, path: string, task: () => Promise<T>): Promise<T> {
  const writes = active.get(scope) ?? new Set<Promise<WriteOutcome>>();
  active.set(scope, writes);
  let finish!: (outcome: WriteOutcome) => void;
  const settled = new Promise<WriteOutcome>(resolve => { finish = resolve; });
  writes.add(settled);
  try {
    const result = await task();
    finish({ path, status: "fulfilled" });
    return result;
  } catch (error) {
    finish({ path, status: "rejected", error });
    throw error;
  } finally {
    writes.delete(settled);
    if (!writes.size) active.delete(scope);
  }
}

/** Snapshot synchronously after the caller seals old-write admission.
 * Later legal non-Todo saves must not prolong this boundary indefinitely.
 * Outcomes prove termination of registered work, not successful cutover. */
export function drainTrackedWrites(scope: object): Promise<WriteOutcome[]> {
  return Promise.all([...(active.get(scope) ?? [])]);
}
