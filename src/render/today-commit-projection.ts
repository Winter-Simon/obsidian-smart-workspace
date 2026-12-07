/**
 * Hold already-verified quick-add results through overlapping external refreshes.
 * This is an ephemeral presentation overlay, NOT a second task owner.
 * An authoritative snapshot acknowledges (and retires) an overlay by stable ID;
 * unacknowledged overlays expire so external deletions are not masked indefinitely.
 */
export interface ConfirmedTodayTask<T> {
  task: T;
  confirmedAt: number;
}

/** Forget a confirmed row only after its original Owner reports successful deletion/move. */
export function retireConfirmedTodayTask<T extends { stableId?: string; file: { path: string } }>(
  existing: readonly T[], confirmed: Map<string, ConfirmedTodayTask<T>>,
  target: { stableId: string; file: { path: string } }
): { tasks: T[]; changed: boolean } {
  const matching = (task: T) => task.stableId === target.stableId && task.file.path === target.file.path;
  const held = confirmed.get(target.stableId);
  const hadOverlay = Boolean(held && matching(held.task));
  if (hadOverlay) confirmed.delete(target.stableId);
  const tasks = existing.filter(task => !matching(task));
  return { tasks, changed: hadOverlay || tasks.length !== existing.length };
}

export function reconcileConfirmedTodayTasks<T extends { stableId?: string }>(
  authoritative: readonly T[],
  confirmed: Map<string, ConfirmedTodayTask<T>>,
  now: number,
  maxAgeMs = 8000
): T[] {
  const result = [...authoritative];
  const present = new Set(authoritative.map(task => task.stableId).filter((id): id is string => Boolean(id)));
  for (const [id, entry] of confirmed) {
    if (present.has(id) || now - entry.confirmedAt > maxAgeMs) {
      confirmed.delete(id);
      continue;
    }
    if (now >= entry.confirmedAt && entry.task.stableId === id) {
      result.push(entry.task);
      present.add(id);
    }
  }
  return result;
}
